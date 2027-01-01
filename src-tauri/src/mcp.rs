//! Desktop MCP (Model Context Protocol) client.
//!
//! The WebView never speaks MCP itself: it hands the server URL, the tool name and the JSON
//! arguments to these two commands, and `rmcp`'s Streamable HTTP client does the protocol work.
//! Both commands are ADDITIVE — no existing command changes shape — and each is wrapped in a
//! 15 s timeout so an unresponsive server cannot pin a Tauri command.
//!
//! rmcp facts verified against the 3.17.1 crate source (not from memory):
//! - the transport is `StreamableHttpClientTransport::from_uri(url)`;
//! - the connection is established through the `ServiceExt` trait's `serve` method (there is no
//!   `connect` on that trait), which waits for `initialize` and returns a `RunningService`;
//! - `RunningService` derefs to `Peer`, whose `list_all_tools_with_max_pages` walks the
//!   `nextCursor` chain with a page cap (an unbounded loop is impossible by construction);
//! - `Tool.input_schema` is `Arc<JsonObject>` and `Tool.description` is `Option<Cow<str>>`.

use std::time::Duration;

use rmcp::service::ServiceExt;
use rmcp::transport::StreamableHttpClientTransport;
use rmcp::RoleClient;
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, State};
use tokio::time::timeout;

const TIMEOUT: Duration = Duration::from_secs(15);
/// Upper bound on `tools/list` pages; a server that keeps returning a cursor stops here.
const MAX_LIST_PAGES: usize = 20;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpToolInfo {
    pub name: String,
    pub description: Option<String>,
    pub input_schema: Value,
}

type Client = rmcp::service::RunningService<RoleClient, ()>;

/// Connects to `server_url`, completes the MCP `initialize` handshake, and returns the running
/// service. Dropped at the end of the command — a per-call connection keeps the protocol simple
/// and lets the server's session expire naturally; a pooled client is a follow-up if servers
/// turn out to be slow to initialise.
async fn connect(server_url: &str) -> Result<Client, String> {
    let transport = StreamableHttpClientTransport::from_uri(server_url.to_owned());
    // `()` implements `ClientHandler` (the crate's own doc example is `().serve(stream)`): this
    // app only issues requests and never answers server-initiated ones.
    timeout(TIMEOUT, ().serve(transport))
        .await
        .map_err(|_| format!("MCP server did not respond within {} s.", TIMEOUT.as_secs()))?
        .map_err(|error| format!("Could not connect to the MCP server: {error}"))
}

#[tauri::command]
pub(crate) async fn mcp_list_tools(
    _app: AppHandle,
    _state: State<'_, crate::AppState>,
    server_url: String,
) -> Result<Vec<McpToolInfo>, String> {
    let service = connect(&server_url).await?;
    let listed = timeout(TIMEOUT, service.list_all_tools_with_max_pages(MAX_LIST_PAGES))
        .await
        .map_err(|_| format!("Listing tools took longer than {} s.", TIMEOUT.as_secs()))?
        .map_err(|error| format!("Listing tools failed: {error}"))?;
    Ok(listed
        .items
        .into_iter()
        .map(|tool| McpToolInfo {
            name: tool.name.to_string(),
            description: tool.description.map(|value| value.to_string()),
            input_schema: Value::Object(tool.input_schema.as_ref().clone()),
        })
        .collect())
}

#[tauri::command]
pub(crate) async fn mcp_call_tool(
    _app: AppHandle,
    _state: State<'_, crate::AppState>,
    server_url: String,
    name: String,
    args_json: String,
) -> Result<String, String> {
    let arguments: serde_json::Map<String, Value> = if args_json.trim().is_empty() {
        serde_json::Map::new()
    } else {
        serde_json::from_str(&args_json).map_err(|error| format!("Arguments are not a JSON object: {error}"))?
    };
    let service = connect(&server_url).await?;
    // `#[non_exhaustive]`: build from `Default` and set the two fields we own rather than a
    // struct literal, so a future rmcp adding a field keeps compiling.
    let mut params = rmcp::model::CallToolRequestParams::default();
    params.name = name.into();
    params.arguments = Some(arguments);
    let result = timeout(TIMEOUT, service.call_tool(params))
        .await
        .map_err(|_| format!("The tool took longer than {} s.", TIMEOUT.as_secs()))?
        .map_err(|error| format!("The tool call failed: {error}"))?;
    if result.is_error == Some(true) {
        let text = first_text(&result.content).unwrap_or_else(|| "The tool reported an error.".to_string());
        return Err(format!("The tool returned an error: {text}"));
    }
    if let Some(text) = first_text(&result.content) {
        return Ok(text);
    }
    match result.structured_content {
        Some(value) => Ok(value.to_string()),
        None => Ok(String::new()),
    }
}

/// The text of the first `Text` content block, if any.
fn first_text(content: &[rmcp::model::ContentBlock]) -> Option<String> {
    content.iter().find_map(|block| match block {
        rmcp::model::ContentBlock::Text(text) => Some(text.text.to_string()),
        _ => None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use rmcp::model::{ContentBlock, TextContent};

    /// Guards the contract the TypeScript side depends on: camelCase field names.
    #[test]
    fn tool_info_serialises_in_camel_case() {
        let info = McpToolInfo {
            name: "ping".into(),
            description: None,
            input_schema: serde_json::json!({ "type": "object" }),
        };
        let json = serde_json::to_value(&info).unwrap();
        assert_eq!(json["name"], "ping");
        assert!(json.get("inputSchema").is_some(), "inputSchema must be camelCase");
        assert!(json.get("input_schema").is_none());
    }

    #[test]
    fn first_text_skips_non_text_blocks() {
        let blocks = vec![
            ContentBlock::Image(rmcp::model::ImageContent::new("data", "image/png")),
            ContentBlock::Text(TextContent::new("pong")),
        ];
        assert_eq!(first_text(&blocks).as_deref(), Some("pong"));
        assert_eq!(first_text(&[]), None);
    }

    #[test]
    fn empty_arguments_parse_to_an_empty_object() {
        let parsed: serde_json::Map<String, Value> = serde_json::from_str("").unwrap_or_default();
        assert!(parsed.is_empty());
    }
}
