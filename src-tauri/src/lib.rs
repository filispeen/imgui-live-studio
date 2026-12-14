pub mod files;
pub mod mcp;

use files::{
    is_globally_allowed_extension, normalize_extension, read_validated_cpp_file,
    read_validated_json_file, write_validated_text_file, FileOpError, CPP_SOURCE_EXTENSIONS,
};
use mcp::{start_mcp_server, McpRuntimeState};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveFileRequest {
    pub default_name: String,
    pub content: String,
    pub filter_name: String,
    pub extensions: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveFileResponse {
    pub saved: bool,
    pub path: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenFileResponse {
    pub cancelled: bool,
    pub path: Option<String>,
    pub content: Option<String>,
}

fn ensure_default_extension(mut path: PathBuf, fallback_extension: Option<&str>) -> PathBuf {
    if path.extension().is_none() {
        if let Some(ext) = fallback_extension {
            let normalized = normalize_extension(ext);
            if !normalized.is_empty() {
                path.set_extension(normalized);
            }
        }
    }
    path
}

#[tauri::command]
async fn save_text_file(
    app: tauri::AppHandle,
    request: SaveFileRequest,
) -> Result<SaveFileResponse, FileOpError> {
    let normalized_exts: Vec<String> = request
        .extensions
        .iter()
        .map(|ext| normalize_extension(ext))
        .filter(|ext| !ext.is_empty() && is_globally_allowed_extension(ext))
        .collect();

    if normalized_exts.is_empty() {
        return Err(FileOpError::new(
            "DISALLOWED_EXTENSION",
            "No allowed file extensions were requested.",
        ));
    }

    let filter_name = request.filter_name.clone();
    let default_name = request.default_name.clone();
    let exts_for_dialog = normalized_exts.clone();

    let picked = tauri::async_runtime::spawn_blocking(move || {
        let ext_refs: Vec<&str> = exts_for_dialog.iter().map(String::as_str).collect();
        app.dialog()
            .file()
            .set_file_name(&default_name)
            .add_filter(&filter_name, &ext_refs)
            .blocking_save_file()
    })
    .await
    .map_err(|err| {
        FileOpError::new(
            "DIALOG_ERROR",
            format!("Save file dialog task failed: {err}"),
        )
    })?;

    let Some(file_path) = picked else {
        return Ok(SaveFileResponse {
            saved: false,
            path: None,
        });
    };

    let raw_path = file_path.into_path().map_err(|err| {
        FileOpError::new(
            "INVALID_PATH",
            format!("Selected destination is not a local file path: {err}"),
        )
    })?;

    let target_path =
        ensure_default_extension(raw_path, normalized_exts.first().map(String::as_str));
    let ext_refs: Vec<&str> = normalized_exts.iter().map(String::as_str).collect();
    let written = write_validated_text_file(&target_path, &request.content, &ext_refs)?;

    Ok(SaveFileResponse {
        saved: true,
        path: Some(written.display().to_string()),
    })
}

#[tauri::command]
async fn open_json_file(app: tauri::AppHandle) -> Result<OpenFileResponse, FileOpError> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("ImGui Live Studio Project", &["json"])
            .blocking_pick_file()
    })
    .await
    .map_err(|err| {
        FileOpError::new(
            "DIALOG_ERROR",
            format!("Open file dialog task failed: {err}"),
        )
    })?;

    let Some(file_path) = picked else {
        return Ok(OpenFileResponse {
            cancelled: true,
            path: None,
            content: None,
        });
    };

    let raw_path = file_path.into_path().map_err(|err| {
        FileOpError::new(
            "INVALID_PATH",
            format!("Selected item is not a local file path: {err}"),
        )
    })?;

    let content = read_validated_json_file(&raw_path)?;
    Ok(OpenFileResponse {
        cancelled: false,
        path: Some(raw_path.display().to_string()),
        content: Some(content),
    })
}

#[tauri::command]
async fn open_cpp_file(app: tauri::AppHandle) -> Result<OpenFileResponse, FileOpError> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .add_filter("C++ Source / Header", CPP_SOURCE_EXTENSIONS)
            .blocking_pick_file()
    })
    .await
    .map_err(|err| {
        FileOpError::new(
            "DIALOG_ERROR",
            format!("Open C++ file dialog task failed: {err}"),
        )
    })?;

    let Some(file_path) = picked else {
        return Ok(OpenFileResponse {
            cancelled: true,
            path: None,
            content: None,
        });
    };

    let raw_path = file_path.into_path().map_err(|err| {
        FileOpError::new(
            "INVALID_PATH",
            format!("Selected item is not a local file path: {err}"),
        )
    })?;

    let content = read_validated_cpp_file(&raw_path)?;
    Ok(OpenFileResponse {
        cancelled: false,
        path: Some(raw_path.display().to_string()),
        content: Some(content),
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app_result = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let mcp_state = Arc::new(tauri::async_runtime::block_on(start_mcp_server(handle)));
            app.manage(mcp_state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            save_text_file,
            open_json_file,
            open_cpp_file,
            mcp::get_mcp_status,
            mcp::mcp_respond
        ])
        .build(tauri::generate_context!());

    let app = match app_result {
        Ok(app) => app,
        Err(err) => {
            eprintln!("ImGui Live Studio failed to start: {err}");
            return;
        }
    };

    app.run(|app_handle, event| {
        let should_shutdown = matches!(event, tauri::RunEvent::Exit)
            || matches!(
                event,
                tauri::RunEvent::WindowEvent {
                    ref label,
                    event: tauri::WindowEvent::Destroyed,
                    ..
                } if label == "main"
            );
        if should_shutdown {
            if let Some(mcp_state) = app_handle.try_state::<Arc<McpRuntimeState>>() {
                let state = Arc::clone(mcp_state.inner());
                tauri::async_runtime::block_on(state.shutdown());
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn appends_fallback_extension_when_missing() {
        let path = ensure_default_extension(PathBuf::from("panel"), Some("cpp"));
        assert_eq!(path, PathBuf::from("panel.cpp"));

        let rust_path = ensure_default_extension(PathBuf::from("panel"), Some("rs"));
        assert_eq!(rust_path, PathBuf::from("panel.rs"));

        let py_path = ensure_default_extension(PathBuf::from("panel"), Some("py"));
        assert_eq!(py_path, PathBuf::from("panel.py"));

        let kept = ensure_default_extension(PathBuf::from("panel.h"), Some("cpp"));
        assert_eq!(kept, PathBuf::from("panel.h"));
    }
}
