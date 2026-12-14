use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{oneshot, Mutex};
use uuid::Uuid;

pub const MCP_REQUEST_EVENT: &str = "mcp:request";
pub const DEFAULT_BRIDGE_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpRequestEvent {
    pub request_id: String,
    pub tool: String,
    pub arguments: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpBridgeResponse {
    pub request_id: String,
    pub ok: bool,
    pub result: Option<Value>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BridgeError {
    EmitFailed(String),
    Timeout(Duration),
    Closed,
    ToolError(String),
}

impl std::fmt::Display for BridgeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::EmitFailed(msg) => write!(f, "Failed to dispatch MCP request to WebView: {msg}"),
            Self::Timeout(dur) => write!(
                f,
                "WebView did not respond within {}s (the Studio window may still be loading or unavailable).",
                dur.as_secs()
            ),
            Self::Closed => write!(
                f,
                "MCP request cancelled because the Studio window closed before responding."
            ),
            Self::ToolError(msg) => write!(f, "{msg}"),
        }
    }
}

pub trait EventDispatcher: Send + Sync {
    fn emit_mcp_request(&self, payload: &McpRequestEvent) -> Result<(), String>;
}

pub struct McpBridge {
    pending: Arc<Mutex<HashMap<String, oneshot::Sender<McpBridgeResponse>>>>,
    dispatcher: Arc<dyn EventDispatcher>,
    timeout: Duration,
}

impl McpBridge {
    pub fn new(dispatcher: Arc<dyn EventDispatcher>) -> Self {
        Self::with_timeout(dispatcher, DEFAULT_BRIDGE_TIMEOUT)
    }

    pub fn with_timeout(dispatcher: Arc<dyn EventDispatcher>, timeout: Duration) -> Self {
        Self {
            pending: Arc::new(Mutex::new(HashMap::new())),
            dispatcher,
            timeout,
        }
    }

    pub async fn call_tool(&self, tool: &str, arguments: Value) -> Result<Value, BridgeError> {
        let request_id = Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();

        {
            let mut guard = self.pending.lock().await;
            guard.insert(request_id.clone(), tx);
        }

        let event = McpRequestEvent {
            request_id: request_id.clone(),
            tool: tool.to_string(),
            arguments,
        };

        if let Err(err) = self.dispatcher.emit_mcp_request(&event) {
            let mut guard = self.pending.lock().await;
            guard.remove(&request_id);
            return Err(BridgeError::EmitFailed(err));
        }

        match tokio::time::timeout(self.timeout, rx).await {
            Ok(Ok(response)) => {
                if response.ok {
                    Ok(response.result.unwrap_or(Value::Null))
                } else {
                    Err(BridgeError::ToolError(response.error.unwrap_or_else(
                        || "MCP tool execution failed.".to_string(),
                    )))
                }
            }
            Ok(Err(_)) => {
                let mut guard = self.pending.lock().await;
                guard.remove(&request_id);
                Err(BridgeError::Closed)
            }
            Err(_) => {
                let mut guard = self.pending.lock().await;
                guard.remove(&request_id);
                Err(BridgeError::Timeout(self.timeout))
            }
        }
    }

    pub async fn respond(&self, response: McpBridgeResponse) -> bool {
        let sender = {
            let mut guard = self.pending.lock().await;
            guard.remove(&response.request_id)
        };
        if let Some(tx) = sender {
            tx.send(response).is_ok()
        } else {
            false
        }
    }

    pub async fn cancel_all(&self) {
        let mut guard = self.pending.lock().await;
        guard.clear();
    }

    pub async fn pending_count(&self) -> usize {
        self.pending.lock().await.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct SilentDispatcher;

    impl EventDispatcher for SilentDispatcher {
        fn emit_mcp_request(&self, _payload: &McpRequestEvent) -> Result<(), String> {
            Ok(())
        }
    }

    struct FailingDispatcher;

    impl EventDispatcher for FailingDispatcher {
        fn emit_mcp_request(&self, _payload: &McpRequestEvent) -> Result<(), String> {
            Err("webview not mounted".to_string())
        }
    }

    #[tokio::test]
    async fn timeout_cleans_up_pending_map_entry() {
        let bridge = McpBridge::with_timeout(Arc::new(SilentDispatcher), Duration::from_millis(60));
        let err = bridge
            .call_tool("imgui_get_state", json!({}))
            .await
            .expect_err("expected timeout error");

        assert!(matches!(err, BridgeError::Timeout(_)));
        assert_eq!(bridge.pending_count().await, 0);
    }

    #[tokio::test]
    async fn emit_failure_cleans_up_pending_map_entry() {
        let bridge = McpBridge::new(Arc::new(FailingDispatcher));
        let err = bridge
            .call_tool("imgui_get_state", json!({}))
            .await
            .expect_err("expected emit error");

        assert!(matches!(err, BridgeError::EmitFailed(_)));
        assert_eq!(bridge.pending_count().await, 0);
    }

    #[tokio::test]
    async fn cancel_all_unblocks_in_flight_requests() {
        let bridge = Arc::new(McpBridge::with_timeout(
            Arc::new(SilentDispatcher),
            Duration::from_secs(5),
        ));
        let bridge_clone = Arc::clone(&bridge);
        let handle =
            tokio::spawn(async move { bridge_clone.call_tool("imgui_get_state", json!({})).await });

        tokio::time::sleep(Duration::from_millis(25)).await;
        assert_eq!(bridge.pending_count().await, 1);

        bridge.cancel_all().await;
        assert_eq!(bridge.pending_count().await, 0);

        let result = handle.await.unwrap();
        assert_eq!(result, Err(BridgeError::Closed));
    }

    #[tokio::test]
    async fn call_tool_and_respond_round_trip_preserves_tool_and_arguments() {
        let captured = Arc::new(std::sync::Mutex::new(None::<McpRequestEvent>));
        let captured_clone = Arc::clone(&captured);

        struct CapturingDispatcher {
            slot: Arc<std::sync::Mutex<Option<McpRequestEvent>>>,
        }

        impl EventDispatcher for CapturingDispatcher {
            fn emit_mcp_request(&self, payload: &McpRequestEvent) -> Result<(), String> {
                *self.slot.lock().unwrap() = Some(payload.clone());
                Ok(())
            }
        }

        let bridge = Arc::new(McpBridge::with_timeout(
            Arc::new(CapturingDispatcher {
                slot: captured_clone,
            }),
            Duration::from_secs(2),
        ));
        let bridge_clone = Arc::clone(&bridge);
        let handle = tokio::spawn(async move {
            bridge_clone
                .call_tool(
                    "imgui_export_code",
                    json!({ "language": "rust", "headers": false }),
                )
                .await
        });

        tokio::time::sleep(Duration::from_millis(20)).await;
        let event = captured
            .lock()
            .unwrap()
            .clone()
            .expect("expected emitted MCP request");
        assert_eq!(event.tool, "imgui_export_code");
        assert_eq!(event.arguments["language"], "rust");

        let delivered = bridge
            .respond(McpBridgeResponse {
                request_id: event.request_id,
                ok: true,
                result: Some(json!({ "language": "rust", "extension": "rs", "code": "// rust" })),
                error: None,
            })
            .await;
        assert!(delivered);

        let payload = handle.await.unwrap().unwrap();
        assert_eq!(payload["language"], "rust");
        assert_eq!(payload["extension"], "rs");
        assert_eq!(bridge.pending_count().await, 0);
    }
}
