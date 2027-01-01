//! User-generated courses on disk.
//!
//! A course is ONE JSON file — `course.json` — under `<app_data_dir>/courses/<id>/`. The
//! `CoursePackage` inside it is pure data (the lab is a source string, not an executable file),
//! so there is no migration, no SQLite table and nothing to run: the WebView reads the JSON,
//! validates it with the same `validateCourse` gate the built-ins pass, and merges it into the
//! module registry. These four commands are ADDITIVE — no existing command changes shape.
//!
//! Every command takes the course id, never a path, and the id is checked against
//! `^user-[a-z0-9-]+$` BEFORE it is joined onto the courses directory: a crafted id such as
//! `../../guide.sqlite3` can never escape the courses folder.

use std::fs;
use std::path::{Path, PathBuf};
use rusqlite::{Connection, OpenFlags};
use tauri::{AppHandle, Manager};

use crate::search_index::{self, IndexedDocument, SearchHit};

/// A course id is `user-` followed by the kebab-case slug. Anything else is refused before it
/// touches the filesystem.
pub(crate) fn valid_course_id(id: &str) -> bool {
    id.strip_prefix("user-").is_some_and(|slug| {
        !slug.is_empty()
            && slug
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
    })
}

/// `<root>/courses/<id>/course.json`, or `None` when the id is not a course id.
fn course_file(root: &Path, id: &str) -> Option<PathBuf> {
    if !valid_course_id(id) {
        return None;
    }
    Some(root.join("courses").join(id).join("course.json"))
}

/// Every `course.json` under `<root>/courses/*/`, read in full. A directory without the file
/// (a half-written or deleted course) is skipped rather than failing the whole listing.
pub(crate) fn list_in(root: &Path) -> Result<Vec<(String, String)>, String> {
    let courses = root.join("courses");
    let entries = match fs::read_dir(&courses) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.to_string()),
    };
    let mut found = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|error| error.to_string())?;
        let id = entry.file_name().to_string_lossy().to_string();
        if !valid_course_id(&id) {
            continue;
        }
        let Some(file) = course_file(root, &id) else { continue };
        if let Ok(json) = fs::read_to_string(&file) {
            found.push((id, json));
        }
    }
    // Oldest first by id; the WebView re-sorts by `installedAt` for display.
    found.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(found)
}

pub(crate) fn read_in(root: &Path, id: &str) -> Result<String, String> {
    let file = course_file(root, id).ok_or_else(|| "Invalid course id".to_string())?;
    fs::read_to_string(&file).map_err(|error| error.to_string())
}

pub(crate) fn write_in(root: &Path, id: &str, json: &str) -> Result<(), String> {
    let file = course_file(root, id).ok_or_else(|| "Invalid course id".to_string())?;
    if let Some(parent) = file.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    // Write to a sibling and rename over the target so a crash mid-write never leaves a
    // truncated `course.json` that the next launch would read as a corrupt course.
    let pending = file.with_extension("json.pending");
    fs::write(&pending, json).map_err(|error| error.to_string())?;
    fs::rename(&pending, &file).map_err(|error| error.to_string())
}

pub(crate) fn delete_in(root: &Path, id: &str) -> Result<(), String> {
    let file = course_file(root, id).ok_or_else(|| "Invalid course id".to_string())?;
    let Some(folder) = file.parent() else {
        return Ok(());
    };
    match fs::remove_dir_all(folder) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

fn courses_root(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map_err(|error| error.to_string())
}

/// `<app_data_dir>/user-index.sqlite` — a SEPARATE, writable FTS index for installed courses.
/// The packaged `content-index.sqlite` stays read-only and untouched; this file is rebuilt from
/// scratch on every `user_index_rebuild` so an uninstall can never leave a stale row behind.
fn user_index_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("user-index.sqlite"))
        .map_err(|error| error.to_string())
}

/// Replaces the user index with `documents`. The file is removed first so a course that was
/// uninstalled since the last rebuild cannot survive in the old FTS table.
pub(crate) fn rebuild_user_index_in(path: &Path, documents: &[IndexedDocument]) -> Result<usize, String> {
    if path.exists() {
        fs::remove_file(path).map_err(|error| error.to_string())?;
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let connection = Connection::open(path).map_err(|error| error.to_string())?;
    search_index::populate_documents(&connection, documents)
}

/// Queries the user index read-only. A missing file simply means no course is installed yet.
pub(crate) fn search_user_index_in(path: &Path, query: &str, limit: i64) -> Result<Vec<SearchHit>, String> {
    if !path.exists() {
        return Ok(Vec::new());
    }
    let connection = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|error| error.to_string())?;
    search_index::search_documents(&connection, query, limit)
}

/// The ids of every installed course. The WebView reads each one's JSON with `user_course_read`.
#[tauri::command]
pub(crate) fn user_course_list(app: AppHandle) -> Result<Vec<String>, String> {
    let root = courses_root(&app)?;
    Ok(list_in(&root)?
        .into_iter()
        .map(|(id, _)| id)
        .collect())
}

#[tauri::command]
pub(crate) fn user_course_read(app: AppHandle, id: String) -> Result<String, String> {
    let root = courses_root(&app)?;
    read_in(&root, &id)
}

#[tauri::command]
pub(crate) fn user_course_write(app: AppHandle, id: String, json: String) -> Result<(), String> {
    serde_json::from_str::<serde_json::Value>(&json)
        .map_err(|_| "Course must be valid JSON".to_string())?;
    let root = courses_root(&app)?;
    write_in(&root, &id, &json)
}

#[tauri::command]
pub(crate) fn user_course_delete(app: AppHandle, id: String) -> Result<(), String> {
    let root = courses_root(&app)?;
    delete_in(&root, &id)
}

/// Replaces the writable user-course search index with the documents the WebView built.
/// `json_docs` is a bare array of indexed documents (the same shape the packaged index stores).
#[tauri::command]
pub(crate) fn user_index_rebuild(app: AppHandle, json_docs: String) -> Result<usize, String> {
    let documents: Vec<IndexedDocument> = serde_json::from_str(&json_docs)
        .map_err(|error| format!("User search documents are invalid: {error}"))?;
    let path = user_index_path(&app)?;
    rebuild_user_index_in(&path, &documents)
}

/// Searches the installed courses' index. Returns nothing when no index exists yet.
#[tauri::command]
pub(crate) fn search_user_content(
    app: AppHandle,
    query: String,
    limit: Option<i64>,
) -> Result<Vec<SearchHit>, String> {
    let path = user_index_path(&app)?;
    search_user_index_in(&path, &query, limit.unwrap_or(32).clamp(1, 80))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("discover-ai-user-courses-{name}"));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        root
    }

    #[test]
    fn accepts_only_course_ids() {
        assert!(valid_course_id("user-attention-basics"));
        assert!(valid_course_id("user-a"));
        assert!(!valid_course_id("attention"));
        assert!(!valid_course_id("user-"));
        assert!(!valid_course_id("user-Attention"));
        assert!(!valid_course_id("user-../guide"));
        assert!(!valid_course_id("../../guide.sqlite3"));
    }

    #[test]
    fn round_trips_a_course_and_deletes_its_folder() {
        let root = temp_root("round-trip");
        write_in(&root, "user-my-course", r#"{"package":{"id":"user-my-course"}}"#).unwrap();
        assert_eq!(
            list_in(&root).unwrap(),
            vec![("user-my-course".to_string(), r#"{"package":{"id":"user-my-course"}}"#.to_string())]
        );
        assert_eq!(
            read_in(&root, "user-my-course").unwrap(),
            r#"{"package":{"id":"user-my-course"}}"#
        );
        delete_in(&root, "user-my-course").unwrap();
        assert!(list_in(&root).unwrap().is_empty());
        // Deleting again is not an error.
        delete_in(&root, "user-my-course").unwrap();
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn refuses_ids_that_would_escape_the_courses_folder() {
        let root = temp_root("traversal");
        assert_eq!(
            write_in(&root, "../../guide.sqlite3", "{}").unwrap_err(),
            "Invalid course id"
        );
        assert_eq!(read_in(&root, "../../guide.sqlite3").unwrap_err(), "Invalid course id");
        assert_eq!(delete_in(&root, "../../guide.sqlite3").unwrap_err(), "Invalid course id");
        // Nothing was written outside the courses folder.
        assert!(!root.join("guide.sqlite3").exists());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn lists_nothing_when_the_courses_folder_does_not_exist() {
        let root = temp_root("empty");
        assert!(list_in(&root).unwrap().is_empty());
        fs::remove_dir_all(&root).unwrap();
    }

    /// `title` and `subtitle` are indexed alongside `body` (`search_fts MATCH` covers all three),
    /// so a document meant to NOT contain a term must keep it out of every field.
    fn one_document(id: &str, title: &str, body: &str) -> IndexedDocument {
        serde_json::from_value(serde_json::json!({
            "id": id,
            "kind": "learn",
            "title": title,
            "subtitle": format!("Standard · {title}"),
            "body": body,
            "moduleId": "user-zorbulon-basics",
            "moduleTitle": "Zorbulon Basics",
            "moduleSlug": "zorbulon-basics",
            "groupId": "mine",
            "mode": "standard",
            "section": "What it is",
            "stepIndex": null,
            "term": null,
            "cardLabel": null,
            "screen": null,
            "settingsTab": null,
            "rankBoost": 1.15
        }))
        .unwrap()
    }

    #[test]
    fn user_index_round_trips_and_replaces_stale_documents() {
        let root = temp_root("user-index");
        let path = root.join("user-index.sqlite");

        // No index yet: a search is empty rather than an error.
        assert!(search_user_index_in(&path, "zorbulon", 8).unwrap().is_empty());

        assert_eq!(
            rebuild_user_index_in(&path, &[one_document("user:zorbulon-basics:learn:standard:what-it-is", "Zorbulon", "a zorbulon unit")]).unwrap(),
            1
        );
        let hits = search_user_index_in(&path, "zorbulon", 8).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id, "user:zorbulon-basics:learn:standard:what-it-is");
        assert_eq!(hits[0].group_id.as_deref(), Some("mine"));

        // Rebuilding with a different document set drops the old row entirely.
        // The replacement must not carry the old term in ANY indexed field (title/subtitle/body),
        // otherwise the FTS match is a legitimate hit on the new document, not a stale row.
        rebuild_user_index_in(&path, &[one_document("user:other:learn:standard:what-it-is", "Other", "nothing about the old term")]).unwrap();
        assert!(search_user_index_in(&path, "zorbulon", 8).unwrap().is_empty());
        fs::remove_dir_all(&root).unwrap();
    }
}
