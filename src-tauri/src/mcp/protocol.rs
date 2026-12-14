use crate::files::{
    read_validated_cpp_file, validate_output_path, write_validated_text_file,
    CPP_SOURCE_EXTENSIONS, MAX_CPP_READ_BYTES,
};
use crate::mcp::bridge::{BridgeError, McpBridge};
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::Path;
use std::sync::Arc;

pub const MCP_PROTOCOL_VERSION: &str = "2025-03-26";
pub const MCP_SERVER_NAME: &str = "imgui-live-studio";

const CPP_EXPORT_EXTENSIONS: &[&str] = CPP_SOURCE_EXTENSIONS;
const RUST_EXPORT_EXTENSIONS: &[&str] = &["rs"];
const PYTHON_EXPORT_EXTENSIONS: &[&str] = &["py"];

const REGISTERED_TOOLS: &[&str] = &[
    "imgui_list_capabilities",
    "imgui_get_state",
    "imgui_create_project",
    "imgui_mutate_tree",
    "imgui_set_style",
    "imgui_export_cpp",
    "imgui_export_code",
    "imgui_import_cpp",
    "imgui_load_json",
];

fn export_extensions_for_language(language: &str) -> Option<&'static [&'static str]> {
    match language {
        "cpp" => Some(CPP_EXPORT_EXTENSIONS),
        "rust" => Some(RUST_EXPORT_EXTENSIONS),
        "python" => Some(PYTHON_EXPORT_EXTENSIONS),
        _ => None,
    }
}

#[derive(Clone)]
pub struct McpRouterState {
    pub bridge: Arc<McpBridge>,
    pub port: u16,
}

#[derive(Debug, Deserialize)]
struct JsonRpcRequest {
    jsonrpc: String,
    #[serde(default)]
    id: Option<Value>,
    method: String,
    #[serde(default)]
    params: Value,
}

#[derive(Debug, Serialize)]
struct JsonRpcSuccess {
    jsonrpc: &'static str,
    id: Value,
    result: Value,
}

#[derive(Debug, Serialize)]
struct JsonRpcErrorBody {
    code: i64,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<Value>,
}

#[derive(Debug, Serialize)]
struct JsonRpcErrorResponse {
    jsonrpc: &'static str,
    id: Value,
    error: JsonRpcErrorBody,
}

pub fn is_allowed_origin(origin: &str) -> bool {
    let trimmed = origin.trim();
    if trimmed.is_empty() {
        return false;
    }
    if trimmed == "tauri://localhost"
        || trimmed == "https://tauri.localhost"
        || trimmed == "http://tauri.localhost"
    {
        return true;
    }

    let without_scheme = if let Some(rest) = trimmed.strip_prefix("http://") {
        rest
    } else if let Some(rest) = trimmed.strip_prefix("https://") {
        rest
    } else {
        return false;
    };

    if without_scheme.contains('/') || without_scheme.contains('?') || without_scheme.contains('#')
    {
        return false;
    }

    let host_and_port = without_scheme;
    if host_and_port == "localhost" || host_and_port == "127.0.0.1" {
        return true;
    }

    if let Some((host, port)) = host_and_port.split_once(':') {
        let host_ok = host == "localhost" || host == "127.0.0.1";
        let port_ok = !port.is_empty() && port.parse::<u16>().is_ok();
        return host_ok && port_ok;
    }

    false
}

fn check_origin_header(headers: &HeaderMap) -> Result<(), Response> {
    let Some(raw_origin) = headers.get(axum::http::header::ORIGIN) else {
        return Ok(());
    };

    let Ok(origin_str) = raw_origin.to_str() else {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Invalid Origin header." })),
        )
            .into_response());
    };

    if !is_allowed_origin(origin_str) {
        return Err((
            StatusCode::FORBIDDEN,
            Json(json!({ "error": "Forbidden Origin header." })),
        )
            .into_response());
    }

    Ok(())
}

pub fn build_tools_catalog() -> Value {
    json!([
        {
            "name": "imgui_list_capabilities",
            "description": "List all 35 supported Dear ImGui widget/container/layout types, parent-child nesting rules, 5 ImGuiStyle presets, 44 ImGuiCol_* color slots, 4 starter project templates, and supported code export targets (cpp, rust, python).",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        },
        {
            "name": "imgui_get_state",
            "description": "Return the current live ImGui Live Studio ProjectState, including all root windows, nodes, selection, style, and viewport configuration.",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        },
        {
            "name": "imgui_create_project",
            "description": "Create a new empty ImGui Live Studio project or load one of the 4 built-in starter templates by id or name.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "template": {
                        "type": "string",
                        "description": "Optional template id or name (e.g. 'debug-telemetry', 'game-settings', 'scene-inspector', 'style-showcase')."
                    },
                    "name": {
                        "type": "string",
                        "description": "Optional project title override."
                    }
                },
                "additionalProperties": false
            }
        },
        {
            "name": "imgui_mutate_tree",
            "description": "Add, update, move, reorder, duplicate, delete, or select nodes in the live ImGui tree using the Studio reducer with immediate canvas updates.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "operation": {
                        "type": "string",
                        "enum": ["add", "update", "move", "reorder", "duplicate", "delete", "select"]
                    },
                    "nodeType": {
                        "type": "string",
                        "description": "Required for 'add': one of the 35 Dear ImGui NodeType values."
                    },
                    "nodeId": {
                        "type": "string",
                        "description": "Target node id for update, move, reorder, duplicate, delete, or select."
                    },
                    "targetParentId": {
                        "type": "string",
                        "description": "Target container id for 'add' or 'move'."
                    },
                    "targetIndex": {
                        "type": "integer",
                        "description": "Optional insertion index for 'move'."
                    },
                    "direction": {
                        "type": "string",
                        "enum": ["up", "down"],
                        "description": "Direction for 'reorder'."
                    },
                    "label": { "type": "string" },
                    "visible": { "type": "boolean" },
                    "cppVarName": { "type": "string" },
                    "pos": {
                        "type": "object",
                        "properties": { "x": { "type": "number" }, "y": { "type": "number" } },
                        "required": ["x", "y"]
                    },
                    "size": {
                        "type": "object",
                        "properties": { "x": { "type": "number" }, "y": { "type": "number" } },
                        "required": ["x", "y"]
                    },
                    "collapsed": { "type": "boolean" },
                    "flags": { "type": "object" },
                    "props": { "type": "object" },
                    "operations": {
                        "type": "array",
                        "description": "Optional batch list of tree mutation objects applied sequentially.",
                        "items": { "type": "object" }
                    }
                }
            }
        },
        {
            "name": "imgui_set_style",
            "description": "Apply one of the 5 ImGuiStyle presets, update numeric or Vec2 geometry fields (such as WindowRounding, FramePadding, Alpha), and override ImGuiCol_* RGBA colors.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "preset": {
                        "type": "string",
                        "enum": ["Dark", "Light", "Classic", "Midnight", "Nordic"]
                    },
                    "fields": {
                        "type": "object",
                        "description": "Style geometry fields (camelCase or ImGui PascalCase, e.g. windowRounding / WindowRounding, framePadding / FramePadding, alpha / Alpha)."
                    },
                    "colors": {
                        "type": "object",
                        "description": "Map of ImGuiCol_* slot names (with or without 'ImGuiCol_' prefix) to { r, g, b, a } values in [0, 1]."
                    }
                },
                "additionalProperties": false
            }
        },
        {
            "name": "imgui_export_cpp",
            "description": "Backward-compatible alias for imgui_export_code with language='cpp'. Generate C++17 Dear ImGui code for the current project with configurable section toggles and optional validated export to a .cpp, .h, or .hpp file on disk.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "headers": { "type": "boolean", "description": "Include #include headers and file banner (default true)." },
                    "state": { "type": "boolean", "description": "Include struct AppState (default true)." },
                    "style": { "type": "boolean", "description": "Include ApplyCustomStyle() (default true)." },
                    "fullStyle": { "type": "boolean", "description": "Emit all style fields instead of diffs from the base preset (default false)." },
                    "renderUi": { "type": "boolean", "description": "Include RenderUI(AppState& state) (default true)." },
                    "savePath": { "type": "string", "description": "Optional local file path (.cpp, .h, or .hpp) to write the generated C++ code to." }
                },
                "additionalProperties": false
            }
        },
        {
            "name": "imgui_export_code",
            "description": "Generate Dear ImGui code for the current project in C++17 ('cpp'), Rust imgui-rs ('rust'), or Python imgui-bundle ('python'), with configurable section toggles and optional validated export to disk.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "language": {
                        "type": "string",
                        "enum": ["cpp", "rust", "python"],
                        "description": "Target export language: 'cpp' (default), 'rust', or 'python'."
                    },
                    "headers": { "type": "boolean", "description": "Include headers/imports and file banner (default true)." },
                    "state": { "type": "boolean", "description": "Include AppState definition (default true)." },
                    "style": { "type": "boolean", "description": "Include ApplyCustomStyle helper (default true)." },
                    "fullStyle": { "type": "boolean", "description": "Emit all style fields instead of diffs from the base preset (default false)." },
                    "renderUi": { "type": "boolean", "description": "Include RenderUI function (default true)." },
                    "savePath": { "type": "string", "description": "Optional local file path matching the target language (.cpp/.h/.hpp for cpp, .rs for rust, .py for python)." }
                },
                "additionalProperties": false
            }
        },
        {
            "name": "imgui_import_cpp",
            "description": "Parse existing Dear ImGui C++ source code (provided inline via 'code' or read from a validated local .cpp/.h/.hpp 'filePath', up to 512 KB) into the live Studio project, preserving unrecognized statements in CustomCode nodes and returning line-numbered warnings.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "code": {
                        "type": "string",
                        "description": "Dear ImGui C++ source code to parse (up to 512 KB). Provide either 'code' or 'filePath'."
                    },
                    "filePath": {
                        "type": "string",
                        "description": "Optional local .cpp, .h, or .hpp file path to read and parse (up to 512 KB). Provide either 'code' or 'filePath'."
                    },
                    "mode": {
                        "type": "string",
                        "enum": ["replace", "append"],
                        "description": "Import mode: 'replace' replaces current windows (default), 'append' adds parsed windows to the current project."
                    },
                    "applyStyle": {
                        "type": "boolean",
                        "description": "Whether to apply parsed ImGuiStyle and ImGuiCol_* overrides (default true for 'replace', false for 'append')."
                    }
                },
                "additionalProperties": false
            }
        },
        {
            "name": "imgui_load_json",
            "description": "Validate an ImGui Live Studio schema v1 JSON project and load it directly onto the live canvas.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "json": {
                        "description": "Project JSON either as a serialized string or a JSON object.",
                        "oneOf": [
                            { "type": "string" },
                            { "type": "object" }
                        ]
                    }
                },
                "required": ["json"],
                "additionalProperties": false
            }
        }
    ])
}

fn json_rpc_ok(id: Value, result: Value) -> Response {
    (
        StatusCode::OK,
        Json(JsonRpcSuccess {
            jsonrpc: "2.0",
            id,
            result,
        }),
    )
        .into_response()
}

fn json_rpc_err(id: Value, code: i64, message: impl Into<String>, data: Option<Value>) -> Response {
    (
        StatusCode::OK,
        Json(JsonRpcErrorResponse {
            jsonrpc: "2.0",
            id,
            error: JsonRpcErrorBody {
                code,
                message: message.into(),
                data,
            },
        }),
    )
        .into_response()
}

async fn health_handler(State(state): State<McpRouterState>) -> impl IntoResponse {
    (
        StatusCode::OK,
        Json(json!({
            "status": "ok",
            "service": MCP_SERVER_NAME,
            "version": env!("CARGO_PKG_VERSION"),
            "protocolVersion": MCP_PROTOCOL_VERSION,
            "port": state.port
        })),
    )
}

async fn mcp_post_handler(
    State(state): State<McpRouterState>,
    headers: HeaderMap,
    body: String,
) -> Response {
    if let Err(forbidden) = check_origin_header(&headers) {
        return forbidden;
    }

    let request: JsonRpcRequest = match serde_json::from_str(&body) {
        Ok(req) => req,
        Err(err) => {
            return json_rpc_err(Value::Null, -32700, format!("Parse error: {err}"), None);
        }
    };

    if request.jsonrpc != "2.0" {
        return json_rpc_err(
            request.id.unwrap_or(Value::Null),
            -32600,
            "Invalid Request: jsonrpc must be \"2.0\".",
            None,
        );
    }

    if request.method == "notifications/initialized"
        || (request.method.starts_with("notifications/") && request.id.is_none())
    {
        return StatusCode::ACCEPTED.into_response();
    }

    let id = request.id.unwrap_or(Value::Null);

    match request.method.as_str() {
        "initialize" => {
            let requested_protocol = request
                .params
                .get("protocolVersion")
                .and_then(Value::as_str)
                .unwrap_or(MCP_PROTOCOL_VERSION);
            let protocol_version = if requested_protocol == "2024-11-05"
                || requested_protocol == "2025-03-26"
                || requested_protocol == "2025-06-18"
            {
                requested_protocol
            } else {
                MCP_PROTOCOL_VERSION
            };

            json_rpc_ok(
                id,
                json!({
                    "protocolVersion": protocol_version,
                    "capabilities": {
                        "tools": {
                            "listChanged": false
                        }
                    },
                    "serverInfo": {
                        "name": MCP_SERVER_NAME,
                        "version": env!("CARGO_PKG_VERSION")
                    }
                }),
            )
        }
        "ping" => json_rpc_ok(id, json!({})),
        "tools/list" => json_rpc_ok(
            id,
            json!({
                "tools": build_tools_catalog()
            }),
        ),
        "tools/call" => handle_tools_call(state, id, request.params).await,
        other => json_rpc_err(id, -32601, format!("Method not found: {other}"), None),
    }
}

async fn handle_tools_call(state: McpRouterState, id: Value, params: Value) -> Response {
    let Some(tool_name) = params.get("name").and_then(Value::as_str) else {
        return json_rpc_err(id, -32602, "Invalid params: missing tool 'name'.", None);
    };

    if !REGISTERED_TOOLS.contains(&tool_name) {
        return json_rpc_err(
            id,
            -32602,
            format!("Invalid params: unknown tool '{tool_name}'."),
            None,
        );
    }

    let mut arguments = match params.get("arguments") {
        None | Some(Value::Null) => json!({}),
        Some(obj) if obj.is_object() => obj.clone(),
        Some(_) => {
            return json_rpc_err(
                id,
                -32602,
                "Invalid params: 'arguments' must be a JSON object.",
                None,
            );
        }
    };

    let mut source_path_opt: Option<String> = None;

    if tool_name == "imgui_import_cpp" {
        if arguments
            .get("mode")
            .is_some_and(|v| !v.is_null() && !matches!(v.as_str(), Some("replace" | "append")))
        {
            return json_rpc_err(
                id,
                -32602,
                "Invalid params: 'mode' must be 'replace' or 'append'.",
                None,
            );
        }
        if arguments
            .get("applyStyle")
            .is_some_and(|v| !v.is_null() && !v.is_boolean())
        {
            return json_rpc_err(
                id,
                -32602,
                "Invalid params: 'applyStyle' must be a boolean.",
                None,
            );
        }

        let has_code = arguments.get("code").is_some_and(|v| !v.is_null());
        let has_file_path = arguments.get("filePath").is_some_and(|v| !v.is_null());

        if has_code && has_file_path {
            return json_rpc_err(
                id,
                -32602,
                "Invalid params: provide either 'code' or 'filePath', not both.",
                None,
            );
        }
        if !has_code && !has_file_path {
            return json_rpc_err(
                id,
                -32602,
                "Invalid params: 'imgui_import_cpp' requires either 'code' or 'filePath'.",
                None,
            );
        }

        if has_file_path {
            let Some(path_str) = arguments.get("filePath").and_then(Value::as_str) else {
                return json_rpc_err(
                    id,
                    -32602,
                    "Invalid params: 'filePath' must be a string.",
                    None,
                );
            };
            let content = match read_validated_cpp_file(Path::new(path_str)) {
                Ok(text) => text,
                Err(err) => {
                    return json_rpc_err(
                        id,
                        -32602,
                        format!("Invalid filePath ({}): {}", err.code, err.message),
                        None,
                    );
                }
            };
            if content.trim().is_empty() {
                return json_rpc_err(
                    id,
                    -32602,
                    "Invalid filePath: C++ source file is empty.",
                    None,
                );
            }
            let resolved_source = fs::canonicalize(Path::new(path_str))
                .map(|p| p.display().to_string())
                .unwrap_or_else(|_| path_str.to_string());
            source_path_opt = Some(resolved_source);

            if let Some(obj) = arguments.as_object_mut() {
                obj.remove("filePath");
                obj.insert("code".to_string(), Value::String(content));
            }
        } else {
            let Some(code_str) = arguments.get("code").and_then(Value::as_str) else {
                return json_rpc_err(
                    id,
                    -32602,
                    "Invalid params: 'code' must be a string.",
                    None,
                );
            };
            if code_str.trim().is_empty() {
                return json_rpc_err(
                    id,
                    -32602,
                    "Invalid params: 'code' must not be empty.",
                    None,
                );
            }
            if (code_str.len() as u64) > MAX_CPP_READ_BYTES {
                return json_rpc_err(
                    id,
                    -32602,
                    "Invalid params: C++ source exceeds the 512 KB size limit.",
                    None,
                );
            }
        }
    }

    let export_extensions = if tool_name == "imgui_export_cpp" {
        Some(CPP_EXPORT_EXTENSIONS)
    } else if tool_name == "imgui_export_code" {
        let language = match arguments.get("language") {
            None | Some(Value::Null) => "cpp",
            Some(Value::String(lang)) => lang.as_str(),
            Some(_) => {
                return json_rpc_err(
                    id,
                    -32602,
                    "Invalid params: 'language' must be 'cpp', 'rust', or 'python'.",
                    None,
                );
            }
        };
        let Some(exts) = export_extensions_for_language(language) else {
            return json_rpc_err(
                id,
                -32602,
                format!("Invalid params: unsupported export language '{language}'."),
                None,
            );
        };
        Some(exts)
    } else {
        None
    };

    let save_target_opt = if let Some(exts) = export_extensions {
        match arguments.get("savePath") {
            None | Some(Value::Null) => None,
            Some(Value::String(path_str)) => {
                if let Err(err) = validate_output_path(Path::new(path_str), exts) {
                    return json_rpc_err(
                        id,
                        -32602,
                        format!("Invalid savePath ({}): {}", err.code, err.message),
                        None,
                    );
                }
                Some((path_str.clone(), exts))
            }
            Some(_) => {
                return json_rpc_err(
                    id,
                    -32602,
                    "Invalid params: 'savePath' must be a string.",
                    None,
                );
            }
        }
    } else {
        None
    };

    let mut tool_payload = match state.bridge.call_tool(tool_name, arguments).await {
        Ok(result) => result,
        Err(BridgeError::ToolError(msg)) => {
            return json_rpc_ok(
                id,
                json!({
                    "content": [{ "type": "text", "text": msg }],
                    "isError": true
                }),
            );
        }
        Err(err) => {
            return json_rpc_err(id, -32000, err.to_string(), None);
        }
    };

    if let (Some(source_path), Some(obj)) = (source_path_opt, tool_payload.as_object_mut()) {
        obj.insert("sourcePath".to_string(), Value::String(source_path));
    }

    if let Some((save_path, exts)) = save_target_opt {
        let Some(code) = tool_payload.get("code").and_then(Value::as_str) else {
            return json_rpc_err(
                id,
                -32000,
                "Studio returned an unexpected payload without generated code.",
                None,
            );
        };
        match write_validated_text_file(Path::new(&save_path), code, exts) {
            Ok(written_path) => {
                if let Some(obj) = tool_payload.as_object_mut() {
                    obj.insert(
                        "savedPath".to_string(),
                        Value::String(written_path.display().to_string()),
                    );
                }
            }
            Err(err) => {
                return json_rpc_err(
                    id,
                    -32000,
                    format!("Failed to write exported file ({}): {}", err.code, err.message),
                    None,
                );
            }
        }
    }

    let text_body =
        serde_json::to_string_pretty(&tool_payload).unwrap_or_else(|_| tool_payload.to_string());

    json_rpc_ok(
        id,
        json!({
            "content": [{ "type": "text", "text": text_body }],
            "structuredContent": tool_payload,
            "isError": false
        }),
    )
}

pub fn build_router(state: McpRouterState) -> Router {
    Router::new()
        .route("/health", get(health_handler))
        .route("/mcp", post(mcp_post_handler))
        .with_state(state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp::bridge::{EventDispatcher, McpBridgeResponse, McpRequestEvent};
    use axum::body::Body;
    use axum::http::Request;
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    struct NoopDispatcher;
    impl EventDispatcher for NoopDispatcher {
        fn emit_mcp_request(&self, _payload: &McpRequestEvent) -> Result<(), String> {
            Ok(())
        }
    }

    struct CapturingDispatcher {
        slot: Arc<std::sync::Mutex<Option<McpRequestEvent>>>,
    }

    impl EventDispatcher for CapturingDispatcher {
        fn emit_mcp_request(&self, payload: &McpRequestEvent) -> Result<(), String> {
            *self.slot.lock().unwrap() = Some(payload.clone());
            Ok(())
        }
    }

    fn test_router() -> Router {
        let bridge = Arc::new(McpBridge::new(Arc::new(NoopDispatcher)));
        build_router(McpRouterState { bridge, port: 4317 })
    }

    #[tokio::test]
    async fn health_endpoint_returns_200_with_version_and_status() {
        let app = test_router();
        let response = app
            .oneshot(
                Request::builder()
                    .uri("/health")
                    .method("GET")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(response.status(), StatusCode::OK);
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        let body: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(body["status"], "ok");
        assert_eq!(body["service"], MCP_SERVER_NAME);
        assert_eq!(body["version"], env!("CARGO_PKG_VERSION"));
        assert_eq!(body["port"], 4317);
    }

    #[tokio::test]
    async fn mcp_initialize_and_tools_list_return_all_nine_tools() {
        let app = test_router();

        let init_req = Request::builder()
            .uri("/mcp")
            .method("POST")
            .header("content-type", "application/json")
            .body(Body::from(
                json!({
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "initialize",
                    "params": { "protocolVersion": "2025-03-26" }
                })
                .to_string(),
            ))
            .unwrap();

        let init_res = app.clone().oneshot(init_req).await.unwrap();
        assert_eq!(init_res.status(), StatusCode::OK);
        let init_json: Value =
            serde_json::from_slice(&init_res.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(init_json["jsonrpc"], "2.0");
        assert_eq!(init_json["id"], 1);
        assert_eq!(init_json["result"]["serverInfo"]["name"], MCP_SERVER_NAME);

        let list_req = Request::builder()
            .uri("/mcp")
            .method("POST")
            .header("content-type", "application/json")
            .body(Body::from(
                json!({
                    "jsonrpc": "2.0",
                    "id": 2,
                    "method": "tools/list",
                    "params": {}
                })
                .to_string(),
            ))
            .unwrap();

        let list_res = app.oneshot(list_req).await.unwrap();
        assert_eq!(list_res.status(), StatusCode::OK);
        let list_json: Value =
            serde_json::from_slice(&list_res.into_body().collect().await.unwrap().to_bytes())
                .unwrap();

        let tools = list_json["result"]["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 9);
        let names: Vec<&str> = tools.iter().map(|t| t["name"].as_str().unwrap()).collect();
        assert_eq!(names, REGISTERED_TOOLS);

        let export_code = tools
            .iter()
            .find(|t| t["name"] == "imgui_export_code")
            .expect("imgui_export_code tool missing");
        assert_eq!(
            export_code["inputSchema"]["properties"]["language"]["enum"],
            json!(["cpp", "rust", "python"])
        );

        let import_cpp = tools
            .iter()
            .find(|t| t["name"] == "imgui_import_cpp")
            .expect("imgui_import_cpp tool missing");
        assert_eq!(
            import_cpp["inputSchema"]["properties"]["mode"]["enum"],
            json!(["replace", "append"])
        );
    }

    #[tokio::test]
    async fn mcp_rejects_external_origin_with_403_and_allows_local_origins() {
        let app = test_router();

        let evil_req = Request::builder()
            .uri("/mcp")
            .method("POST")
            .header("content-type", "application/json")
            .header("origin", "https://evil.example")
            .body(Body::from(
                json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }).to_string(),
            ))
            .unwrap();

        let evil_res = app.clone().oneshot(evil_req).await.unwrap();
        assert_eq!(evil_res.status(), StatusCode::FORBIDDEN);

        let spoof_req = Request::builder()
            .uri("/mcp")
            .method("POST")
            .header("content-type", "application/json")
            .header("origin", "http://localhost.evil.example")
            .body(Body::from(
                json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }).to_string(),
            ))
            .unwrap();
        let spoof_res = app.clone().oneshot(spoof_req).await.unwrap();
        assert_eq!(spoof_res.status(), StatusCode::FORBIDDEN);

        for allowed in [
            "tauri://localhost",
            "http://localhost",
            "http://localhost:3000",
            "http://127.0.0.1:4317",
        ] {
            let ok_req = Request::builder()
                .uri("/mcp")
                .method("POST")
                .header("content-type", "application/json")
                .header("origin", allowed)
                .body(Body::from(
                    json!({ "jsonrpc": "2.0", "id": 3, "method": "ping" }).to_string(),
                ))
                .unwrap();
            let ok_res = app.clone().oneshot(ok_req).await.unwrap();
            assert_eq!(
                ok_res.status(),
                StatusCode::OK,
                "failed for origin {allowed}"
            );
        }
    }

    #[tokio::test]
    async fn mcp_export_cpp_rejects_traversal_and_bad_extension_before_bridge() {
        let app = test_router();
        let req = Request::builder()
            .uri("/mcp")
            .method("POST")
            .header("content-type", "application/json")
            .body(Body::from(
                json!({
                    "jsonrpc": "2.0",
                    "id": 9,
                    "method": "tools/call",
                    "params": {
                        "name": "imgui_export_cpp",
                        "arguments": {
                            "savePath": "../bad.sh"
                        }
                    }
                })
                .to_string(),
            ))
            .unwrap();

        let res = app.oneshot(req).await.unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let body: Value =
            serde_json::from_slice(&res.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(body["error"]["code"], -32602);
    }

    #[tokio::test]
    async fn mcp_export_code_enforces_language_and_extension_allowlist_before_bridge() {
        let app = test_router();
        let dir = tempfile::tempdir().unwrap();
        let wrong_ext_for_rust = dir.path().join("ui.cpp");

        let cases = [
            json!({
                "name": "imgui_export_code",
                "arguments": { "language": "zig" }
            }),
            json!({
                "name": "imgui_export_code",
                "arguments": {
                    "language": "rust",
                    "savePath": wrong_ext_for_rust.display().to_string()
                }
            }),
            json!({
                "name": "imgui_export_code",
                "arguments": {
                    "language": "python",
                    "savePath": "../escape.py"
                }
            }),
        ];

        for (idx, params) in cases.into_iter().enumerate() {
            let req = Request::builder()
                .uri("/mcp")
                .method("POST")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({
                        "jsonrpc": "2.0",
                        "id": 20 + idx,
                        "method": "tools/call",
                        "params": params
                    })
                    .to_string(),
                ))
                .unwrap();

            let res = app.clone().oneshot(req).await.unwrap();
            assert_eq!(res.status(), StatusCode::OK);
            let body: Value = serde_json::from_slice(
                &res.into_body().collect().await.unwrap().to_bytes(),
            )
            .unwrap();
            assert_eq!(body["error"]["code"], -32602);
        }
    }

    #[tokio::test]
    async fn mcp_import_cpp_validates_inputs_paths_and_size_before_bridge() {
        let app = test_router();
        let dir = tempfile::tempdir().unwrap();
        let bad_ext = dir.path().join("project.json");
        fs::write(&bad_ext, "{}").unwrap();
        let oversized = "a".repeat((MAX_CPP_READ_BYTES as usize) + 1);

        let cases = [
            json!({
                "name": "imgui_import_cpp",
                "arguments": {}
            }),
            json!({
                "name": "imgui_import_cpp",
                "arguments": {
                    "code": "ImGui::Begin(\"A\"); ImGui::End();",
                    "filePath": bad_ext.display().to_string()
                }
            }),
            json!({
                "name": "imgui_import_cpp",
                "arguments": {
                    "filePath": "../secret.cpp"
                }
            }),
            json!({
                "name": "imgui_import_cpp",
                "arguments": {
                    "filePath": bad_ext.display().to_string()
                }
            }),
            json!({
                "name": "imgui_import_cpp",
                "arguments": {
                    "code": oversized
                }
            }),
            json!({
                "name": "imgui_import_cpp",
                "arguments": {
                    "code": "ImGui::Begin(\"A\"); ImGui::End();",
                    "mode": "merge"
                }
            }),
        ];

        for (idx, params) in cases.into_iter().enumerate() {
            let req = Request::builder()
                .uri("/mcp")
                .method("POST")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({
                        "jsonrpc": "2.0",
                        "id": 40 + idx,
                        "method": "tools/call",
                        "params": params
                    })
                    .to_string(),
                ))
                .unwrap();

            let res = app.clone().oneshot(req).await.unwrap();
            assert_eq!(res.status(), StatusCode::OK);
            let body: Value =
                serde_json::from_slice(&res.into_body().collect().await.unwrap().to_bytes())
                    .unwrap();
            assert_eq!(body["error"]["code"], -32602);
        }
    }

    #[tokio::test]
    async fn mcp_import_cpp_reads_valid_file_path_and_forwards_code_to_bridge() {
        let dir = tempfile::tempdir().unwrap();
        let cpp_path = dir.path().join("panel.cpp");
        let source = "if (ImGui::Begin(\"From Disk\")) { ImGui::Text(\"Hi\"); }\nImGui::End();\n";
        fs::write(&cpp_path, source).unwrap();

        let captured = Arc::new(std::sync::Mutex::new(None::<McpRequestEvent>));
        let bridge = Arc::new(McpBridge::new(Arc::new(CapturingDispatcher {
            slot: Arc::clone(&captured),
        })));
        let app = build_router(McpRouterState {
            bridge: Arc::clone(&bridge),
            port: 4317,
        });

        let req = Request::builder()
            .uri("/mcp")
            .method("POST")
            .header("content-type", "application/json")
            .body(Body::from(
                json!({
                    "jsonrpc": "2.0",
                    "id": 77,
                    "method": "tools/call",
                    "params": {
                        "name": "imgui_import_cpp",
                        "arguments": {
                            "filePath": cpp_path.display().to_string(),
                            "mode": "append"
                        }
                    }
                })
                .to_string(),
            ))
            .unwrap();

        let resp_task = tokio::spawn(async move { app.oneshot(req).await.unwrap() });
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;

        let event = captured
            .lock()
            .unwrap()
            .clone()
            .expect("expected emitted MCP request");
        assert_eq!(event.tool, "imgui_import_cpp");
        assert_eq!(event.arguments["code"], source);
        assert!(event.arguments.get("filePath").is_none());
        assert_eq!(event.arguments["mode"], "append");

        bridge
            .respond(McpBridgeResponse {
                request_id: event.request_id,
                ok: true,
                result: Some(json!({ "imported": true, "mode": "append" })),
                error: None,
            })
            .await;

        let res = resp_task.await.unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let body: Value =
            serde_json::from_slice(&res.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(body["result"]["isError"], false);
        assert!(body["result"]["structuredContent"]["sourcePath"]
            .as_str()
            .is_some_and(|p| p.ends_with("panel.cpp")));
    }

    #[tokio::test]
    async fn mcp_export_code_writes_validated_rust_file_on_disk() {
        let dir = tempfile::tempdir().unwrap();
        let rust_path = dir.path().join("exported_ui.rs");
        let captured = Arc::new(std::sync::Mutex::new(None::<McpRequestEvent>));
        let bridge = Arc::new(McpBridge::new(Arc::new(CapturingDispatcher {
            slot: Arc::clone(&captured),
        })));
        let app = build_router(McpRouterState {
            bridge: Arc::clone(&bridge),
            port: 4317,
        });

        let req = Request::builder()
            .uri("/mcp")
            .method("POST")
            .header("content-type", "application/json")
            .body(Body::from(
                json!({
                    "jsonrpc": "2.0",
                    "id": 78,
                    "method": "tools/call",
                    "params": {
                        "name": "imgui_export_code",
                        "arguments": {
                            "language": "rust",
                            "savePath": rust_path.display().to_string()
                        }
                    }
                })
                .to_string(),
            ))
            .unwrap();

        let resp_task = tokio::spawn(async move { app.oneshot(req).await.unwrap() });
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;

        let event = captured
            .lock()
            .unwrap()
            .clone()
            .expect("expected emitted MCP request");
        assert_eq!(event.tool, "imgui_export_code");
        assert_eq!(event.arguments["language"], "rust");

        bridge
            .respond(McpBridgeResponse {
                request_id: event.request_id,
                ok: true,
                result: Some(json!({
                    "language": "rust",
                    "extension": "rs",
                    "code": "pub fn render_ui() {}\n"
                })),
                error: None,
            })
            .await;

        let res = resp_task.await.unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let body: Value =
            serde_json::from_slice(&res.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(body["result"]["isError"], false);
        assert_eq!(
            fs::read_to_string(&rust_path).unwrap(),
            "pub fn render_ui() {}\n"
        );
        assert!(body["result"]["structuredContent"]["savedPath"]
            .as_str()
            .is_some_and(|p| p.ends_with("exported_ui.rs")));
    }
}
