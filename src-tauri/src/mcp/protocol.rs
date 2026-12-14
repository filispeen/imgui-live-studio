use crate::files::{validate_output_path, write_validated_text_file};
use crate::mcp::bridge::{BridgeError, McpBridge};
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Arc;

pub const MCP_PROTOCOL_VERSION: &str = "2025-03-26";
pub const MCP_SERVER_NAME: &str = "imgui-live-studio";

const CPP_EXPORT_EXTENSIONS: &[&str] = &["cpp", "h", "hpp"];

const REGISTERED_TOOLS: &[&str] = &[
    "imgui_list_capabilities",
    "imgui_get_state",
    "imgui_create_project",
    "imgui_mutate_tree",
    "imgui_set_style",
    "imgui_export_cpp",
    "imgui_load_json",
];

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
            "description": "List all 29 supported Dear ImGui widget/container/layout types, parent-child nesting rules, 5 ImGuiStyle presets, 44 ImGuiCol_* color slots, and 4 starter project templates.",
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
                        "description": "Required for 'add': one of the 29 Dear ImGui NodeType values."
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
            "description": "Generate C++17 Dear ImGui code for the current project with configurable section toggles and optional validated export to a .cpp, .h, or .hpp file on disk.",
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

    let arguments = match params.get("arguments") {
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

    let save_path_opt = if tool_name == "imgui_export_cpp" {
        match arguments.get("savePath") {
            None | Some(Value::Null) => None,
            Some(Value::String(path_str)) => {
                if let Err(err) = validate_output_path(Path::new(path_str), CPP_EXPORT_EXTENSIONS) {
                    return json_rpc_err(
                        id,
                        -32602,
                        format!("Invalid savePath ({}): {}", err.code, err.message),
                        None,
                    );
                }
                Some(path_str.clone())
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

    if let Some(save_path) = save_path_opt {
        let Some(code) = tool_payload.get("code").and_then(Value::as_str) else {
            return json_rpc_err(
                id,
                -32000,
                "Studio returned an unexpected payload without generated C++ code.",
                None,
            );
        };
        match write_validated_text_file(Path::new(&save_path), code, CPP_EXPORT_EXTENSIONS) {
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
                    format!("Failed to write C++ file ({}): {}", err.code, err.message),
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
    use crate::mcp::bridge::{EventDispatcher, McpRequestEvent};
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
    async fn mcp_initialize_and_tools_list_return_all_seven_tools() {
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
        assert_eq!(tools.len(), 7);
        let names: Vec<&str> = tools.iter().map(|t| t["name"].as_str().unwrap()).collect();
        assert_eq!(names, REGISTERED_TOOLS);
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
}
