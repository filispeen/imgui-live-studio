pub mod bridge;
pub mod protocol;

use bridge::{EventDispatcher, McpBridge, McpBridgeResponse, McpRequestEvent, MCP_REQUEST_EVENT};
use protocol::{build_router, McpRouterState};
use serde::Serialize;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::Arc;
use tauri::Emitter;
use tokio::sync::{oneshot, Mutex};

pub const DEFAULT_MCP_PORT: u16 = 4317;
pub const MCP_PORT_ENV_VAR: &str = "IMGUI_STUDIO_MCP_PORT";

pub struct TauriEventDispatcher {
    app: tauri::AppHandle,
}

impl TauriEventDispatcher {
    pub fn new(app: tauri::AppHandle) -> Self {
        Self { app }
    }
}

impl EventDispatcher for TauriEventDispatcher {
    fn emit_mcp_request(&self, payload: &McpRequestEvent) -> Result<(), String> {
        self.app
            .emit(MCP_REQUEST_EVENT, payload)
            .map_err(|err| err.to_string())
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerStatus {
    pub active: bool,
    pub port: u16,
    pub url: String,
    pub health_url: String,
    pub error: Option<String>,
}

pub struct McpRuntimeState {
    pub bridge: Arc<McpBridge>,
    pub status: McpServerStatus,
    shutdown_tx: Mutex<Option<oneshot::Sender<()>>>,
}

impl McpRuntimeState {
    pub async fn shutdown(&self) {
        self.bridge.cancel_all().await;
        if let Some(tx) = self.shutdown_tx.lock().await.take() {
            let _ = tx.send(());
        }
    }
}

pub fn resolve_mcp_port() -> Result<u16, String> {
    match std::env::var(MCP_PORT_ENV_VAR) {
        Ok(raw) if !raw.trim().is_empty() => {
            let parsed = raw.trim().parse::<u16>().map_err(|_| {
                format!(
                    "Invalid {MCP_PORT_ENV_VAR} value '{raw}'. Expected a port number between 1 and 65535."
                )
            })?;
            if parsed == 0 {
                return Err(format!(
                    "Invalid {MCP_PORT_ENV_VAR} value '0'. Expected a port number between 1 and 65535."
                ));
            }
            Ok(parsed)
        }
        _ => Ok(DEFAULT_MCP_PORT),
    }
}

pub fn loopback_bind_addr(port: u16) -> SocketAddr {
    SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port)
}

pub async fn start_mcp_server(app: tauri::AppHandle) -> McpRuntimeState {
    let bridge = Arc::new(McpBridge::new(Arc::new(TauriEventDispatcher::new(app))));

    let port = match resolve_mcp_port() {
        Ok(p) => p,
        Err(err) => {
            return McpRuntimeState {
                bridge,
                status: McpServerStatus {
                    active: false,
                    port: DEFAULT_MCP_PORT,
                    url: format!("http://127.0.0.1:{DEFAULT_MCP_PORT}/mcp"),
                    health_url: format!("http://127.0.0.1:{DEFAULT_MCP_PORT}/health"),
                    error: Some(err),
                },
                shutdown_tx: Mutex::new(None),
            };
        }
    };

    let url = format!("http://127.0.0.1:{port}/mcp");
    let health_url = format!("http://127.0.0.1:{port}/health");
    let addr = loopback_bind_addr(port);

    let listener = match tokio::net::TcpListener::bind(addr).await {
        Ok(l) => l,
        Err(err) => {
            let message = format!(
                "Port {port} is unavailable ({err}). Set {MCP_PORT_ENV_VAR} to another local port and restart."
            );
            return McpRuntimeState {
                bridge,
                status: McpServerStatus {
                    active: false,
                    port,
                    url,
                    health_url,
                    error: Some(message),
                },
                shutdown_tx: Mutex::new(None),
            };
        }
    };

    let router = build_router(McpRouterState {
        bridge: Arc::clone(&bridge),
        port,
    });
    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();

    tauri::async_runtime::spawn(async move {
        let server = axum::serve(listener, router).with_graceful_shutdown(async move {
            let _ = shutdown_rx.await;
        });
        if let Err(err) = server.await {
            eprintln!("Local MCP server stopped with error: {err}");
        }
    });

    McpRuntimeState {
        bridge,
        status: McpServerStatus {
            active: true,
            port,
            url,
            health_url,
            error: None,
        },
        shutdown_tx: Mutex::new(Some(shutdown_tx)),
    }
}

#[tauri::command]
pub async fn get_mcp_status(
    state: tauri::State<'_, Arc<McpRuntimeState>>,
) -> Result<McpServerStatus, String> {
    Ok(state.status.clone())
}

#[tauri::command]
pub async fn mcp_respond(
    state: tauri::State<'_, Arc<McpRuntimeState>>,
    response: McpBridgeResponse,
) -> Result<bool, String> {
    Ok(state.bridge.respond(response).await)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loopback_addr_binds_strictly_to_127_0_0_1() {
        let addr = loopback_bind_addr(DEFAULT_MCP_PORT);
        assert_eq!(addr.ip(), IpAddr::V4(Ipv4Addr::new(127, 0, 0, 1)));
        assert_eq!(addr.port(), 4317);
    }
}
