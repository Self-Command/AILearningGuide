mod cloud_providers;
mod local_ai;
mod mcp;
mod search_index;
mod speech;
mod user_courses;

use local_ai::LocalAiManager;
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path, sync::Mutex};
use tauri::{path::BaseDirectory, AppHandle, Manager, State};

const INITIAL_MIGRATION: &str = include_str!("../migrations/001_initial.sql");
const CHAT_PARTS_MIGRATION: &str = include_str!("../migrations/002_chat_parts.sql");
const KEYRING_SERVICE: &str = "com.theaiguide.desktop";

struct AppState {
    db: Mutex<Connection>,
    search: Mutex<Connection>,
    local_ai: LocalAiManager,
    speech: speech::SpeechEngine,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProgressRecord {
    module_id: String,
    current_step: i64,
    checkpoint_score: f64,
    completed: bool,
    updated_at: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotInput {
    id: String,
    module_id: String,
    name: String,
    state_json: String,
    state_version: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotRecord {
    id: String,
    module_id: String,
    name: String,
    state_json: String,
    state_version: i64,
    created_at: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChatSessionRecord {
    id: String,
    module_id: String,
    backend: String,
    title: String,
    created_at: Option<String>,
    updated_at: Option<String>,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    provider: Option<String>,
    #[serde(default)]
    parent_session_id: Option<String>,
    #[serde(default)]
    branch_point_message_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChatMessageRecord {
    id: String,
    session_id: String,
    role: String,
    content: String,
    created_at: Option<String>,
    /// Structured message parts as JSON (text / reasoning / tool-call / source); null for legacy rows.
    #[serde(default)]
    parts_json: Option<String>,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    provider: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LocalModelRecord {
    id: String,
    display_name: String,
    file_path: String,
    bytes: i64,
    sha256: String,
    context_length: i64,
    status: String,
    updated_at: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProviderConfigRecord {
    provider: String,
    base_url: Option<String>,
    model: Option<String>,
    enabled: bool,
    updated_at: Option<String>,
}

fn initialize_database(connection: &Connection) -> rusqlite::Result<()> {
    connection.execute_batch(INITIAL_MIGRATION)?;
    apply_chat_parts_migration(connection)
}

/// `ALTER TABLE … ADD COLUMN` has no `IF NOT EXISTS` in SQLite, so each statement runs only
/// when `pragma_table_info` reports the column absent. Comment lines are stripped BEFORE the
/// text is split on `;`, so a `;` inside a comment can never produce a bogus fragment (a
/// first version split first and a `;` in a comment made the app fail to start). Each
/// remaining statement is matched as `ALTER TABLE <t> ADD COLUMN <c>`; anything that does not
/// match is applied as-is (there is nothing else in the file today, and failing loudly beats
/// skipping silently).
fn apply_chat_parts_migration(connection: &Connection) -> rusqlite::Result<()> {
    let without_comments = strip_sql_comment_lines(CHAT_PARTS_MIGRATION);
    for statement in without_comments.split(';').map(str::trim).filter(|s| !s.is_empty()) {
        let Some((table, column)) = alter_target(statement) else {
            connection.execute_batch(statement)?;
            continue;
        };
        if !column_exists(connection, table, column)? {
            connection.execute_batch(statement)?;
        }
    }
    Ok(())
}

/// Drops every line whose trimmed form starts with `--` (the only comment style these
/// migrations use), then rejoins the rest. Must run before any `;`-splitting.
fn strip_sql_comment_lines(sql: &str) -> String {
    sql.lines()
        .filter(|line| !line.trim_start().starts_with("--"))
        .collect::<Vec<_>>()
        .join("\n")
}

/// Splits `ALTER TABLE chat_messages ADD COLUMN parts_json TEXT` into `("chat_messages", "parts_json")`.
fn alter_target(statement: &str) -> Option<(&str, &str)> {
    let mut words = statement.split_whitespace();
    if words.next()? != "ALTER" || words.next()? != "TABLE" {
        return None;
    }
    let table = words.next()?;
    if words.next()? != "ADD" || words.next()? != "COLUMN" {
        return None;
    }
    Some((table, words.next()?))
}

fn column_exists(connection: &Connection, table: &str, column: &str) -> rusqlite::Result<bool> {
    let mut statement = connection.prepare(&format!(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('{table}') WHERE name = ?1)"
    ))?;
    statement.query_row(params![column], |row| row.get(0))
}

fn open_database(path: &Path) -> rusqlite::Result<Connection> {
    let connection = Connection::open(path)?;
    connection.pragma_update(None, "journal_mode", "WAL")?;
    connection.pragma_update(None, "foreign_keys", true)?;
    connection.busy_timeout(std::time::Duration::from_secs(3))?;
    initialize_database(&connection)?;
    Ok(connection)
}

const PACKAGED_SEARCH_INDEX: &str = include_str!("../../src/search/content-index.json");

fn open_search_database(resource_root: Option<&Path>) -> Result<Connection, String> {
    let candidates = resource_root
        .map(|root| {
            vec![
                root.join("content-index.sqlite"),
                root.join("resources/content-index.sqlite"),
            ]
        })
        .unwrap_or_default();

    for path in candidates {
        if path.exists() {
            return Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
                .map_err(|error| error.to_string());
        }
    }

    let connection = Connection::open_in_memory().map_err(|error| error.to_string())?;
    search_index::populate_from_json(&connection, PACKAGED_SEARCH_INDEX)?;
    Ok(connection)
}

#[tauri::command]
fn search_content(
    state: State<'_, AppState>,
    query: String,
    limit: Option<i64>,
) -> Result<Vec<search_index::SearchHit>, String> {
    let db = state
        .search
        .lock()
        .map_err(|_| "Search index lock poisoned".to_string())?;
    search_index::search_documents(&db, &query, limit.unwrap_or(32).clamp(1, 80))
}

#[tauri::command]
fn get_setting(state: State<'_, AppState>, key: String) -> Result<Option<String>, String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "Database lock poisoned".to_string())?;
    db.query_row(
        "SELECT value FROM settings WHERE key = ?1",
        params![key],
        |row| row.get(0),
    )
    .optional()
    .map_err(|error| error.to_string())
}

#[tauri::command]
fn set_setting(state: State<'_, AppState>, key: String, value: String) -> Result<(), String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "Database lock poisoned".to_string())?;
    db.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET
           value = excluded.value,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        params![key, value],
    )
    .map(|_| ())
    .map_err(|error| error.to_string())
}

#[tauri::command]
fn list_module_progress(state: State<'_, AppState>) -> Result<Vec<ProgressRecord>, String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "Database lock poisoned".to_string())?;
    let mut statement = db
        .prepare(
            "SELECT module_id, current_step, checkpoint_score, completed, updated_at
             FROM module_progress ORDER BY module_id",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], |row| {
            Ok(ProgressRecord {
                module_id: row.get(0)?,
                current_step: row.get(1)?,
                checkpoint_score: row.get(2)?,
                completed: row.get(3)?,
                updated_at: row.get(4)?,
            })
        })
        .map_err(|error| error.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn upsert_module_progress(
    state: State<'_, AppState>,
    progress: ProgressRecord,
) -> Result<(), String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "Database lock poisoned".to_string())?;
    db.execute(
        "INSERT INTO module_progress (module_id, current_step, checkpoint_score, completed)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(module_id) DO UPDATE SET
           current_step = excluded.current_step,
           checkpoint_score = excluded.checkpoint_score,
           completed = excluded.completed,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        params![
            progress.module_id,
            progress.current_step,
            progress.checkpoint_score,
            progress.completed
        ],
    )
    .map(|_| ())
    .map_err(|error| error.to_string())
}

#[tauri::command]
fn create_snapshot(state: State<'_, AppState>, snapshot: SnapshotInput) -> Result<(), String> {
    serde_json::from_str::<serde_json::Value>(&snapshot.state_json)
        .map_err(|_| "Snapshot state must be valid JSON".to_string())?;
    let db = state
        .db
        .lock()
        .map_err(|_| "Database lock poisoned".to_string())?;
    db.execute(
        "INSERT INTO snapshots (id, module_id, name, state_json, state_version)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![
            snapshot.id,
            snapshot.module_id,
            snapshot.name,
            snapshot.state_json,
            snapshot.state_version
        ],
    )
    .map(|_| ())
    .map_err(|error| error.to_string())
}

#[tauri::command]
fn list_snapshots(
    state: State<'_, AppState>,
    module_id: Option<String>,
) -> Result<Vec<SnapshotRecord>, String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "Database lock poisoned".to_string())?;
    let sql = if module_id.is_some() {
        "SELECT id, module_id, name, state_json, state_version, created_at
         FROM snapshots WHERE module_id = ?1 ORDER BY created_at DESC"
    } else {
        "SELECT id, module_id, name, state_json, state_version, created_at
         FROM snapshots ORDER BY created_at DESC"
    };
    let mut statement = db.prepare(sql).map_err(|error| error.to_string())?;
    let map_row = |row: &rusqlite::Row<'_>| {
        Ok(SnapshotRecord {
            id: row.get(0)?,
            module_id: row.get(1)?,
            name: row.get(2)?,
            state_json: row.get(3)?,
            state_version: row.get(4)?,
            created_at: row.get(5)?,
        })
    };
    let records = match module_id {
        Some(id) => statement
            .query_map(params![id], map_row)
            .map_err(|error| error.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>(),
        None => statement
            .query_map([], map_row)
            .map_err(|error| error.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>(),
    };
    records.map_err(|error| error.to_string())
}

#[tauri::command]
fn delete_snapshot(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "Database lock poisoned".to_string())?;
    db.execute("DELETE FROM snapshots WHERE id = ?1", params![id])
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn upsert_chat_session(
    state: State<'_, AppState>,
    session: ChatSessionRecord,
) -> Result<(), String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "Database lock poisoned".to_string())?;
    upsert_chat_session_in(&db, &session)
}

fn upsert_chat_session_in(
    db: &Connection,
    session: &ChatSessionRecord,
) -> Result<(), String> {
    db.execute(
        "INSERT INTO chat_sessions (id, module_id, backend, title, model, provider,
                                   parent_session_id, branch_point_message_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(id) DO UPDATE SET
           backend = excluded.backend,
           title = excluded.title,
           model = excluded.model,
           provider = excluded.provider,
           parent_session_id = excluded.parent_session_id,
           branch_point_message_id = excluded.branch_point_message_id,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        params![
            session.id,
            session.module_id,
            session.backend,
            session.title,
            session.model,
            session.provider,
            session.parent_session_id,
            session.branch_point_message_id
        ],
    )
    .map(|_| ())
    .map_err(|error| error.to_string())
}

#[tauri::command]
fn append_chat_message(
    state: State<'_, AppState>,
    message: ChatMessageRecord,
) -> Result<(), String> {
    if !matches!(message.role.as_str(), "system" | "user" | "assistant") {
        return Err("Chat role must be system, user, or assistant".to_string());
    }
    let mut db = state
        .db
        .lock()
        .map_err(|_| "Database lock poisoned".to_string())?;
    append_chat_message_in(&mut db, &message)
}

/// Inserts the message, or when a row with the same id exists (a streaming reply being
/// persisted in place, or an edited message), updates it. Bumps the session's `updated_at`
/// in the same transaction either way. The update deliberately sets all six payload columns,
/// `session_id` included, so a message can be moved between threads by re-appending it with a
/// new session — the thread id is the caller's to choose, not frozen at first insert.
fn append_chat_message_in(
    db: &mut Connection,
    message: &ChatMessageRecord,
) -> Result<(), String> {
    let transaction = db.transaction().map_err(|error| error.to_string())?;
    transaction
        .execute(
            "INSERT INTO chat_messages (id, session_id, role, content, parts_json, model, provider)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET
               session_id = excluded.session_id,
               role = excluded.role,
               content = excluded.content,
               parts_json = excluded.parts_json,
               model = excluded.model,
               provider = excluded.provider",
            params![
                message.id,
                message.session_id,
                message.role,
                message.content,
                message.parts_json,
                message.model,
                message.provider
            ],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "UPDATE chat_sessions
             SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE id = ?1",
            params![message.session_id],
        )
        .map_err(|error| error.to_string())?;
    transaction.commit().map_err(|error| error.to_string())
}

#[tauri::command]
fn list_chat_messages(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<Vec<ChatMessageRecord>, String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "Database lock poisoned".to_string())?;
    list_chat_messages_in(&db, &session_id)
}

fn list_chat_messages_in(
    db: &Connection,
    session_id: &str,
) -> Result<Vec<ChatMessageRecord>, String> {
    let mut statement = db
        .prepare(
            "SELECT id, session_id, role, content, created_at, parts_json, model, provider
             FROM chat_messages WHERE session_id = ?1 ORDER BY created_at",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(params![session_id], |row| {
            Ok(ChatMessageRecord {
                id: row.get(0)?,
                session_id: row.get(1)?,
                role: row.get(2)?,
                content: row.get(3)?,
                created_at: row.get(4)?,
                parts_json: row.get(5)?,
                model: row.get(6)?,
                provider: row.get(7)?,
            })
        })
        .map_err(|error| error.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn list_chat_sessions(
    state: State<'_, AppState>,
    module_id: Option<String>,
) -> Result<Vec<ChatSessionRecord>, String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "Database lock poisoned".to_string())?;
    list_chat_sessions_in(&db, module_id.as_deref())
}

/// Sessions newest-first; with `module_id`, only that lab's sessions (the chat panel's scoped mode).
fn list_chat_sessions_in(
    db: &Connection,
    module_id: Option<&str>,
) -> Result<Vec<ChatSessionRecord>, String> {
    let sql = if module_id.is_some() {
        "SELECT id, module_id, backend, title, created_at, updated_at, model, provider,
                parent_session_id, branch_point_message_id
         FROM chat_sessions WHERE module_id = ?1 ORDER BY updated_at DESC, created_at DESC"
    } else {
        "SELECT id, module_id, backend, title, created_at, updated_at, model, provider,
                parent_session_id, branch_point_message_id
         FROM chat_sessions ORDER BY updated_at DESC, created_at DESC"
    };
    let mut statement = db.prepare(sql).map_err(|error| error.to_string())?;
    let map_row = |row: &rusqlite::Row<'_>| {
        Ok(ChatSessionRecord {
            id: row.get(0)?,
            module_id: row.get(1)?,
            backend: row.get(2)?,
            title: row.get(3)?,
            created_at: row.get(4)?,
            updated_at: row.get(5)?,
            model: row.get(6)?,
            provider: row.get(7)?,
            parent_session_id: row.get(8)?,
            branch_point_message_id: row.get(9)?,
        })
    };
    let rows = match module_id {
        Some(id) => statement
            .query_map(params![id], map_row)
            .map_err(|error| error.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>(),
        None => statement
            .query_map([], map_row)
            .map_err(|error| error.to_string())?
            .collect::<rusqlite::Result<Vec<_>>>(),
    };
    rows.map_err(|error| error.to_string())
}

#[tauri::command]
fn delete_chat_session(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "Database lock poisoned".to_string())?;
    db.execute("DELETE FROM chat_sessions WHERE id = ?1", params![id])
        .map(|_| ())
        .map_err(|error| error.to_string())
}

/// Remove one message. The chat repository calls this when the learner deletes a single
/// message from a thread; the thread and its other messages stay.
fn delete_chat_message_in(db: &Connection, id: &str) -> rusqlite::Result<usize> {
    db.execute("DELETE FROM chat_messages WHERE id = ?1", params![id])
}

#[tauri::command]
fn delete_chat_message(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "Database lock poisoned".to_string())?;
    delete_chat_message_in(&db, &id)
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn list_local_models(state: State<'_, AppState>) -> Result<Vec<LocalModelRecord>, String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "Database lock poisoned".to_string())?;
    let mut statement = db
        .prepare(
            "SELECT id, display_name, file_path, bytes, sha256, context_length, status, updated_at
             FROM local_models ORDER BY display_name",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], |row| {
            Ok(LocalModelRecord {
                id: row.get(0)?,
                display_name: row.get(1)?,
                file_path: row.get(2)?,
                bytes: row.get(3)?,
                sha256: row.get(4)?,
                context_length: row.get(5)?,
                status: row.get(6)?,
                updated_at: row.get(7)?,
            })
        })
        .map_err(|error| error.to_string())?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn upsert_local_model(state: State<'_, AppState>, model: LocalModelRecord) -> Result<(), String> {
    if !matches!(
        model.status.as_str(),
        "downloading" | "ready" | "invalid" | "missing"
    ) {
        return Err("Invalid local model status".to_string());
    }
    let db = state
        .db
        .lock()
        .map_err(|_| "Database lock poisoned".to_string())?;
    db.execute(
        "INSERT INTO local_models
           (id, display_name, file_path, bytes, sha256, context_length, status)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(id) DO UPDATE SET
           display_name = excluded.display_name,
           file_path = excluded.file_path,
           bytes = excluded.bytes,
           sha256 = excluded.sha256,
           context_length = excluded.context_length,
           status = excluded.status,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        params![
            model.id,
            model.display_name,
            model.file_path,
            model.bytes,
            model.sha256,
            model.context_length,
            model.status
        ],
    )
    .map(|_| ())
    .map_err(|error| error.to_string())
}

fn read_provider_secret(provider: &str) -> Result<String, String> {
    let entry =
        keyring::Entry::new(KEYRING_SERVICE, provider).map_err(|error| error.to_string())?;
    match entry.get_password() {
        Ok(secret) => Ok(secret),
        Err(keyring::Error::NoEntry) => Err("No key is stored for this provider.".to_string()),
        Err(error) => Err(error.to_string()),
    }
}

fn map_provider_config(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProviderConfigRecord> {
    Ok(ProviderConfigRecord {
        provider: row.get(0)?,
        base_url: row.get(1)?,
        model: row.get(2)?,
        enabled: row.get::<_, i64>(3)? != 0,
        updated_at: row.get(4)?,
    })
}

#[tauri::command]
fn get_provider_config(
    state: State<'_, AppState>,
    provider: String,
) -> Result<Option<ProviderConfigRecord>, String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "Database lock poisoned".to_string())?;
    db.query_row(
        "SELECT provider, base_url, model, enabled, updated_at
         FROM provider_config WHERE provider = ?1",
        params![provider],
        map_provider_config,
    )
    .optional()
    .map_err(|error| error.to_string())
}

#[tauri::command]
fn list_provider_configs(
    state: State<'_, AppState>,
) -> Result<Vec<ProviderConfigRecord>, String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "Database lock poisoned".to_string())?;
    let mut statement = db
        .prepare(
            "SELECT provider, base_url, model, enabled, updated_at
             FROM provider_config ORDER BY provider",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], map_provider_config)
        .map_err(|error| error.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn test_provider_connection(
    request: cloud_providers::ProviderTestRequest,
) -> Result<cloud_providers::ProviderTestResult, String> {
    let mut request = request;
    if request.secret.as_deref().unwrap_or("").trim().is_empty() {
        request.secret = Some(read_provider_secret(&request.provider)?);
    }
    cloud_providers::test_connection(request).await
}

#[tauri::command]
async fn cloud_chat(
    app: AppHandle,
    state: State<'_, AppState>,
    mut request: cloud_providers::CloudChatRequest,
) -> Result<String, String> {
    if request.message.trim().is_empty() {
        return Err("Message cannot be empty".to_string());
    }
    if request.message.chars().count() > 8_000 {
        return Err("Message is too long".to_string());
    }
    let secret = read_provider_secret(&request.provider)?;
    let stored = {
        let db = state
            .db
            .lock()
            .map_err(|_| "Database lock poisoned".to_string())?;
        db.query_row(
            "SELECT provider, base_url, model, enabled, updated_at
             FROM provider_config WHERE provider = ?1",
            params![request.provider],
            map_provider_config,
        )
        .optional()
        .map_err(|error| error.to_string())?
    };
    if request.model.as_deref().unwrap_or("").trim().is_empty() {
        request.model = stored.as_ref().and_then(|row| row.model.clone());
    }
    if request.base_url.as_deref().unwrap_or("").trim().is_empty() {
        request.base_url = stored.as_ref().and_then(|row| row.base_url.clone());
    }
    cloud_providers::chat(app, request, secret).await
}

#[tauri::command]
fn upsert_provider_config(
    state: State<'_, AppState>,
    config: ProviderConfigRecord,
) -> Result<(), String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "Database lock poisoned".to_string())?;
    db.execute(
        "INSERT INTO provider_config (provider, base_url, model, enabled)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(provider) DO UPDATE SET
           base_url = excluded.base_url,
           model = excluded.model,
           enabled = excluded.enabled,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        params![
            config.provider,
            config.base_url,
            config.model,
            config.enabled
        ],
    )
    .map(|_| ())
    .map_err(|error| error.to_string())
}

#[tauri::command]
fn set_provider_secret(provider: String, secret: String) -> Result<(), String> {
    if provider.trim().is_empty() || secret.trim().is_empty() {
        return Err("Provider and secret are required".to_string());
    }
    let entry =
        keyring::Entry::new(KEYRING_SERVICE, &provider).map_err(|error| error.to_string())?;
    entry
        .set_password(&secret)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn has_provider_secret(provider: String) -> Result<bool, String> {
    let entry =
        keyring::Entry::new(KEYRING_SERVICE, &provider).map_err(|error| error.to_string())?;
    match entry.get_password() {
        Ok(_) => Ok(true),
        Err(keyring::Error::NoEntry) => Ok(false),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
fn delete_provider_secret(provider: String) -> Result<(), String> {
    let entry =
        keyring::Entry::new(KEYRING_SERVICE, &provider).map_err(|error| error.to_string())?;
    match entry.delete_credential() {
        Ok(_) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
async fn speak_text(state: State<'_, AppState>, text: String) -> Result<(), String> {
    let engine = state.speech.clone();
    tokio::task::spawn_blocking(move || engine.speak(text))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
fn stop_speaking(state: State<'_, AppState>) -> Result<(), String> {
    state.speech.stop();
    Ok(())
}

// WebKitGTK's DMABUF renderer crashes on some Wayland setups with
// "Error 71 (Protocol error) dispatching to Wayland display". This must run
// before any threads start, and a value the user already set is respected.
#[cfg(target_os = "linux")]
fn disable_webkit_dmabuf_renderer() {
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "linux")]
    disable_webkit_dmabuf_renderer();

    tauri::Builder::default()
        // Sends `target="_blank"` web links to the default browser instead of the app window.
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            fs::create_dir_all(&data_dir)?;
            let database = open_database(&data_dir.join("guide.sqlite3"))?;
            let resource_dir = app.path().resolve("", BaseDirectory::Resource).ok();
            let search = open_search_database(resource_dir.as_deref())?;
            app.manage(AppState {
                db: Mutex::new(database),
                search: Mutex::new(search),
                local_ai: LocalAiManager::new(data_dir.join("local-ai")),
                speech: speech::SpeechEngine::new(),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_setting,
            set_setting,
            search_content,
            list_module_progress,
            upsert_module_progress,
            create_snapshot,
            list_snapshots,
            delete_snapshot,
            upsert_chat_session,
            append_chat_message,
            list_chat_messages,
            list_chat_sessions,
            delete_chat_session,
            delete_chat_message,
            list_local_models,
            upsert_local_model,
            upsert_provider_config,
            get_provider_config,
            list_provider_configs,
            test_provider_connection,
            cloud_chat,
            speak_text,
            stop_speaking,
            set_provider_secret,
            has_provider_secret,
            delete_provider_secret,
            local_ai::local_ai_status,
            local_ai::install_local_ai,
            local_ai::cancel_local_ai_install,
            local_ai::start_local_ai,
            local_ai::stop_local_ai,
            local_ai::remove_local_ai,
            local_ai::local_chat,
            mcp::mcp_list_tools,
            mcp::mcp_call_tool,
            user_courses::user_course_list,
            user_courses::user_course_read,
            user_courses::user_course_write,
            user_courses::user_course_delete,
            user_courses::user_index_rebuild,
            user_courses::search_user_content
        ])
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                let state = window.state::<AppState>();
                state.local_ai.stop();
                state.speech.stop();
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Discover AI");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migration_creates_every_domain_table() {
        let connection = Connection::open_in_memory().unwrap();
        initialize_database(&connection).unwrap();
        let expected = [
            "settings",
            "module_progress",
            "snapshots",
            "chat_sessions",
            "chat_messages",
            "local_models",
            "provider_config",
        ];

        for table in expected {
            let exists: bool = connection
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
                    params![table],
                    |row| row.get(0),
                )
                .unwrap();
            assert!(exists, "{table} should exist after migration");
        }
    }

    #[test]
    fn progress_upsert_keeps_module_ids_open_ended() {
        let connection = Connection::open_in_memory().unwrap();
        initialize_database(&connection).unwrap();
        connection
            .execute(
                "INSERT INTO module_progress (module_id, current_step, checkpoint_score, completed)
                 VALUES (?1, 2, 1, 1)",
                params!["third-party-module"],
            )
            .unwrap();

        let id: String = connection
            .query_row("SELECT module_id FROM module_progress", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(id, "third-party-module");
    }

    #[test]
    fn chat_parts_migration_is_idempotent_and_adds_every_column() {
        let connection = Connection::open_in_memory().unwrap();
        initialize_database(&connection).unwrap();
        initialize_database(&connection).unwrap();

        for (table, column) in [
            ("chat_messages", "parts_json"),
            ("chat_messages", "model"),
            ("chat_messages", "provider"),
            ("chat_sessions", "model"),
            ("chat_sessions", "provider"),
            ("chat_sessions", "parent_session_id"),
            ("chat_sessions", "branch_point_message_id"),
        ] {
            assert!(
                column_exists(&connection, table, column).unwrap(),
                "{table}.{column} should exist after migration"
            );
            // Table-valued functions take a literal, not a bound parameter, so format it in
            // (table/column come from the constant list above, never from user input).
            let count: i64 = connection
                .query_row(
                    &format!("SELECT COUNT(*) FROM pragma_table_info('{table}') WHERE name = ?1"),
                    params![column],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(count, 1, "{table}.{column} must be added exactly once");
        }
    }

    #[test]
    fn append_chat_message_updates_a_row_with_the_same_id() {
        let mut connection = Connection::open_in_memory().unwrap();
        initialize_database(&connection).unwrap();
        upsert_chat_session_in(
            &connection,
            &ChatSessionRecord {
                id: "s1".into(),
                module_id: "attention".into(),
                backend: "openai".into(),
                title: "T".into(),
                created_at: None,
                updated_at: None,
                model: None,
                provider: None,
                parent_session_id: None,
                branch_point_message_id: None,
            },
        )
        .unwrap();

        let message = |content: &str, parts: Option<&str>| ChatMessageRecord {
            id: "m1".into(),
            session_id: "s1".into(),
            role: "assistant".into(),
            content: content.into(),
            created_at: None,
            parts_json: parts.map(str::to_string),
            model: Some("gpt-5.6-terra".into()),
            provider: Some("openai".into()),
        };
        let read = |db: &Connection| -> (i64, String, Option<String>) {
            db.query_row(
                "SELECT COUNT(*), MAX(content), MAX(parts_json) FROM chat_messages WHERE id = 'm1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap()
        };

        // First append carries parts and must store them.
        append_chat_message_in(&mut connection, &message("partial", Some(r#"[{"type":"text"}]"#))).unwrap();
        let (count, content, parts) = read(&connection);
        assert_eq!(count, 1);
        assert_eq!(content, "partial");
        assert_eq!(parts.as_deref(), Some(r#"[{"type":"text"}]"#));

        // Second append with the same id updates in place AND, carrying no parts, clears
        // the stored parts_json — the direction Task 2's updateMessage relies on when a
        // streamed reply is replaced by plain text.
        append_chat_message_in(&mut connection, &message("complete", None)).unwrap();
        let (count, content, parts) = read(&connection);
        assert_eq!(count, 1, "a second append with the same id must update, not insert");
        assert_eq!(content, "complete");
        assert_eq!(parts, None, "a later append without parts must clear the stored parts_json");
    }

    #[test]
    fn list_chat_sessions_is_newest_first_and_filters_by_module() {
        let connection = Connection::open_in_memory().unwrap();
        initialize_database(&connection).unwrap();
        let session = |id: &str, module: &str, updated: &str| ChatSessionRecord {
            id: id.into(),
            module_id: module.into(),
            backend: "local".into(),
            title: id.into(),
            created_at: Some(updated.into()),
            updated_at: Some(updated.into()),
            model: None,
            provider: None,
            parent_session_id: None,
            branch_point_message_id: None,
        };
        for (id, module, updated) in [
            ("old", "attention", "2027-01-01T00:00:00.000Z"),
            ("new", "attention", "2027-01-02T00:00:00.000Z"),
            ("other", "optimizers", "2027-01-03T00:00:00.000Z"),
        ] {
            upsert_chat_session_in(&connection, &session(id, module, updated)).unwrap();
            // The upsert stamps updated_at with 'now'; pin it back so ordering is deterministic.
            connection
                .execute("UPDATE chat_sessions SET updated_at = ?1 WHERE id = ?2", params![updated, id])
                .unwrap();
        }

        let all = list_chat_sessions_in(&connection, None).unwrap();
        assert_eq!(
            all.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(),
            ["other", "new", "old"]
        );
        let scoped = list_chat_sessions_in(&connection, Some("attention")).unwrap();
        assert_eq!(
            scoped.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(),
            ["new", "old"]
        );
    }

    #[test]
    fn delete_chat_message_removes_only_the_named_message() {
        let mut connection = Connection::open_in_memory().unwrap();
        initialize_database(&connection).unwrap();
        upsert_chat_session_in(
            &connection,
            &ChatSessionRecord {
                id: "s1".into(),
                module_id: "attention".into(),
                backend: "openai".into(),
                title: "T".into(),
                created_at: None,
                updated_at: None,
                model: None,
                provider: None,
                parent_session_id: None,
                branch_point_message_id: None,
            },
        )
        .unwrap();
        for id in ["keep", "drop"] {
            append_chat_message_in(
                &mut connection,
                &ChatMessageRecord {
                    id: id.into(),
                    session_id: "s1".into(),
                    role: "user".into(),
                    content: id.into(),
                    created_at: None,
                    parts_json: None,
                    model: None,
                    provider: None,
                },
            )
            .unwrap();
        }

        assert_eq!(delete_chat_message_in(&connection, "drop").unwrap(), 1);
        assert_eq!(delete_chat_message_in(&connection, "missing").unwrap(), 0);

        let remaining: i64 = connection
            .query_row("SELECT COUNT(*) FROM chat_messages", [], |row| row.get(0))
            .unwrap();
        assert_eq!(remaining, 1);
        let left: String = connection
            .query_row("SELECT id FROM chat_messages", [], |row| row.get(0))
            .unwrap();
        assert_eq!(left, "keep");
    }

    #[test]
    fn packaged_search_index_finds_attention_and_settings() {
        let connection = Connection::open_in_memory().unwrap();
        let count = search_index::populate_from_json(&connection, PACKAGED_SEARCH_INDEX).unwrap();
        assert!(count >= 800, "expected a full packaged index, found {count}");

        let hits = search_index::search_documents(&connection, "attention softmax", 8).unwrap();
        assert!(
            hits.iter()
                .any(|hit| hit.module_slug.as_deref() == Some("attention")),
            "attention should rank for a core lesson query"
        );

        let settings = search_index::search_documents(&connection, "keychain", 8).unwrap();
        assert!(
            settings
                .iter()
                .any(|hit| hit.settings_tab.as_deref() == Some("connection")),
            "settings destinations should be searchable"
        );
    }
}
