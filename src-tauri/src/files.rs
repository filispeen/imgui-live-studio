use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Component, Path, PathBuf};

pub const ALLOWED_TEXT_EXTENSIONS: &[&str] = &["cpp", "h", "hpp", "rs", "py", "json"];
pub const CPP_SOURCE_EXTENSIONS: &[&str] = &["cpp", "h", "hpp"];
pub const MAX_JSON_READ_BYTES: u64 = 10 * 1024 * 1024;
pub const MAX_CPP_READ_BYTES: u64 = 512 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct FileOpError {
    pub code: String,
    pub message: String,
}

impl FileOpError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }
}

fn check_no_traversal_or_nul(path: &Path) -> Result<(), FileOpError> {
    let raw = path.to_string_lossy();
    if raw.trim().is_empty() {
        return Err(FileOpError::new(
            "INVALID_PATH",
            "File path must not be empty.",
        ));
    }
    if raw.contains('\0') {
        return Err(FileOpError::new(
            "INVALID_PATH",
            "File path must not contain null bytes.",
        ));
    }
    for component in path.components() {
        if matches!(component, Component::ParentDir) {
            return Err(FileOpError::new(
                "PATH_TRAVERSAL",
                "Parent directory traversal ('..') is not allowed in file paths.",
            ));
        }
    }
    Ok(())
}

pub fn normalize_extension(ext: &str) -> String {
    ext.trim().trim_start_matches('.').to_ascii_lowercase()
}

pub fn is_globally_allowed_extension(ext: &str) -> bool {
    let normalized = normalize_extension(ext);
    ALLOWED_TEXT_EXTENSIONS
        .iter()
        .any(|allowed| *allowed == normalized)
}

pub fn validate_output_path(
    path: &Path,
    allowed_extensions: &[&str],
) -> Result<PathBuf, FileOpError> {
    check_no_traversal_or_nul(path)?;

    let file_name = path
        .file_name()
        .ok_or_else(|| FileOpError::new("INVALID_PATH", "Target path must include a file name."))?;
    if file_name.is_empty() {
        return Err(FileOpError::new(
            "INVALID_PATH",
            "Target path must include a non-empty file name.",
        ));
    }

    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(normalize_extension)
        .ok_or_else(|| {
            FileOpError::new(
                "DISALLOWED_EXTENSION",
                "Target file must have an allowed extension (.cpp, .h, .hpp, .rs, .py, or .json).",
            )
        })?;

    let is_allowed = is_globally_allowed_extension(&ext)
        && allowed_extensions
            .iter()
            .any(|candidate| normalize_extension(candidate) == ext);
    if !is_allowed {
        return Err(FileOpError::new(
            "DISALLOWED_EXTENSION",
            format!(
                "Extension '.{ext}' is not allowed. Permitted extensions: {}",
                allowed_extensions
                    .iter()
                    .map(|e| format!(".{}", normalize_extension(e)))
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
        ));
    }

    let parent_dir = match path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent.to_path_buf(),
        _ => std::env::current_dir().map_err(|err| {
            FileOpError::new(
                "IO_ERROR",
                format!("Unable to resolve current working directory: {err}"),
            )
        })?,
    };

    let canonical_parent = fs::canonicalize(&parent_dir).map_err(|err| {
        FileOpError::new(
            "PARENT_NOT_FOUND",
            format!(
                "Target directory '{}' does not exist or is not accessible: {err}",
                parent_dir.display()
            ),
        )
    })?;

    if !canonical_parent.is_dir() {
        return Err(FileOpError::new(
            "INVALID_PATH",
            format!(
                "Target parent '{}' is not a directory.",
                canonical_parent.display()
            ),
        ));
    }

    let resolved = canonical_parent.join(file_name);
    if resolved.exists() && resolved.is_dir() {
        return Err(FileOpError::new(
            "INVALID_TARGET",
            format!(
                "Target path '{}' points to a directory.",
                resolved.display()
            ),
        ));
    }

    if let Ok(meta) = fs::symlink_metadata(&resolved) {
        if meta.file_type().is_symlink() {
            let link_target = fs::canonicalize(&resolved).map_err(|err| {
                FileOpError::new(
                    "INVALID_TARGET",
                    format!("Symlink target cannot be resolved safely: {err}"),
                )
            })?;
            if !link_target.starts_with(&canonical_parent) {
                return Err(FileOpError::new(
                    "PATH_TRAVERSAL",
                    "Refusing to write through a symlink outside the target directory.",
                ));
            }
        }
    }

    Ok(resolved)
}

pub fn write_validated_text_file(
    path: &Path,
    content: &str,
    allowed_extensions: &[&str],
) -> Result<PathBuf, FileOpError> {
    let resolved = validate_output_path(path, allowed_extensions)?;
    fs::write(&resolved, content.as_bytes()).map_err(|err| {
        FileOpError::new(
            "WRITE_FAILED",
            format!("Failed to write file '{}': {err}", resolved.display()),
        )
    })?;
    Ok(resolved)
}

fn format_extension_list(extensions: &[&str]) -> String {
    extensions
        .iter()
        .map(|ext| format!(".{}", normalize_extension(ext)))
        .collect::<Vec<_>>()
        .join(", ")
}

fn read_validated_file_with_limit(
    path: &Path,
    allowed_extensions: &[&str],
    max_bytes: u64,
    size_limit_label: &str,
) -> Result<String, FileOpError> {
    check_no_traversal_or_nul(path)?;

    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(normalize_extension)
        .ok_or_else(|| {
            FileOpError::new(
                "DISALLOWED_EXTENSION",
                format!(
                    "Only {} files can be opened.",
                    format_extension_list(allowed_extensions)
                ),
            )
        })?;
    if !allowed_extensions
        .iter()
        .any(|candidate| normalize_extension(candidate) == ext)
    {
        return Err(FileOpError::new(
            "DISALLOWED_EXTENSION",
            format!(
                "Extension '.{ext}' is not supported. Permitted extensions: {}.",
                format_extension_list(allowed_extensions)
            ),
        ));
    }

    let canonical = fs::canonicalize(path).map_err(|err| {
        FileOpError::new(
            "READ_FAILED",
            format!("Unable to open '{}': {err}", path.display()),
        )
    })?;

    let canonical_ext = canonical
        .extension()
        .and_then(|e| e.to_str())
        .map(normalize_extension)
        .unwrap_or_default();
    if !allowed_extensions
        .iter()
        .any(|candidate| normalize_extension(candidate) == canonical_ext)
    {
        return Err(FileOpError::new(
            "DISALLOWED_EXTENSION",
            format!(
                "Resolved target '{}' does not have an allowed extension ({}).",
                canonical.display(),
                format_extension_list(allowed_extensions)
            ),
        ));
    }

    let meta = fs::metadata(&canonical).map_err(|err| {
        FileOpError::new(
            "READ_FAILED",
            format!("Unable to inspect '{}': {err}", canonical.display()),
        )
    })?;

    if !meta.is_file() {
        return Err(FileOpError::new(
            "INVALID_TARGET",
            format!("Path '{}' is not a regular file.", canonical.display()),
        ));
    }
    if meta.len() > max_bytes {
        return Err(FileOpError::new(
            "FILE_TOO_LARGE",
            format!("File exceeds the {size_limit_label} size limit."),
        ));
    }

    fs::read_to_string(&canonical).map_err(|err| {
        FileOpError::new(
            "READ_FAILED",
            format!("Failed to read UTF-8 file '{}': {err}", canonical.display()),
        )
    })
}

pub fn read_validated_json_file(path: &Path) -> Result<String, FileOpError> {
    read_validated_file_with_limit(path, &["json"], MAX_JSON_READ_BYTES, "10 MB")
}

pub fn read_validated_cpp_file(path: &Path) -> Result<String, FileOpError> {
    read_validated_file_with_limit(path, CPP_SOURCE_EXTENSIONS, MAX_CPP_READ_BYTES, "512 KB")
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn writes_allowed_cpp_rust_python_and_json_files() {
        let dir = tempdir().unwrap();
        for ext in ["cpp", "h", "hpp", "rs", "py", "json"] {
            let file_path = dir.path().join(format!("sample.{ext}"));
            let written =
                write_validated_text_file(&file_path, "// ok\n", ALLOWED_TEXT_EXTENSIONS).unwrap();
            assert_eq!(fs::read_to_string(&written).unwrap(), "// ok\n");
        }
    }

    #[test]
    fn enforces_per_call_extension_subset() {
        let dir = tempdir().unwrap();
        let rs_path = dir.path().join("ui.rs");
        let written = write_validated_text_file(&rs_path, "// rust\n", &["rs"]).unwrap();
        assert_eq!(fs::read_to_string(&written).unwrap(), "// rust\n");

        let cpp_path = dir.path().join("ui.cpp");
        let err = write_validated_text_file(&cpp_path, "// cpp\n", &["rs"])
            .expect_err("expected disallowed extension error for subset");
        assert_eq!(err.code, "DISALLOWED_EXTENSION");
    }

    #[test]
    fn rejects_disallowed_extensions() {
        let dir = tempdir().unwrap();
        for name in ["payload.sh", "runner.exe", "script.bat"] {
            let bad_path = dir.path().join(name);
            let err = write_validated_text_file(&bad_path, "echo hi", ALLOWED_TEXT_EXTENSIONS)
                .expect_err("expected disallowed extension error");
            assert_eq!(err.code, "DISALLOWED_EXTENSION");
        }
    }

    #[test]
    fn rejects_parent_directory_traversal() {
        let dir = tempdir().unwrap();
        for rel in ["../escape.cpp", "../escape.rs", "../escape.py"] {
            let bad_path = dir.path().join(rel);
            let err = write_validated_text_file(&bad_path, "// nope", ALLOWED_TEXT_EXTENSIONS)
                .expect_err("expected path traversal error");
            assert_eq!(err.code, "PATH_TRAVERSAL");
        }
    }

    #[test]
    fn rejects_missing_parent_directory() {
        let dir = tempdir().unwrap();
        let missing = dir.path().join("nonexistent_subdir").join("ui.cpp");
        let err = write_validated_text_file(&missing, "// nope", ALLOWED_TEXT_EXTENSIONS)
            .expect_err("expected parent not found error");
        assert_eq!(err.code, "PARENT_NOT_FOUND");
    }

    #[test]
    fn reads_valid_json_and_rejects_non_json() {
        let dir = tempdir().unwrap();
        let json_path = dir.path().join("project.json");
        fs::write(&json_path, r#"{"schemaVersion":1}"#).unwrap();

        let content = read_validated_json_file(&json_path).unwrap();
        assert_eq!(content, r#"{"schemaVersion":1}"#);

        let cpp_path = dir.path().join("other.cpp");
        fs::write(&cpp_path, "int main() {}").unwrap();
        let err =
            read_validated_json_file(&cpp_path).expect_err("expected disallowed extension error");
        assert_eq!(err.code, "DISALLOWED_EXTENSION");
    }

    #[test]
    fn reads_valid_cpp_headers_and_rejects_disallowed_traversal_or_oversized() {
        let dir = tempdir().unwrap();
        for ext in ["cpp", "h", "hpp"] {
            let path = dir.path().join(format!("panel.{ext}"));
            let src = "ImGui::Begin(\"Test\");\nImGui::End();\n";
            fs::write(&path, src).unwrap();
            assert_eq!(read_validated_cpp_file(&path).unwrap(), src);
        }

        let bad_ext = dir.path().join("config.json");
        fs::write(&bad_ext, "{}").unwrap();
        let ext_err =
            read_validated_cpp_file(&bad_ext).expect_err("expected disallowed extension error");
        assert_eq!(ext_err.code, "DISALLOWED_EXTENSION");

        let traversal = dir.path().join("../outside.cpp");
        let trav_err =
            read_validated_cpp_file(&traversal).expect_err("expected path traversal error");
        assert_eq!(trav_err.code, "PATH_TRAVERSAL");

        let huge_path = dir.path().join("huge.cpp");
        let oversized = "a".repeat((MAX_CPP_READ_BYTES as usize) + 1);
        fs::write(&huge_path, oversized).unwrap();
        let size_err = read_validated_cpp_file(&huge_path).expect_err("expected file too large");
        assert_eq!(size_err.code, "FILE_TOO_LARGE");
    }
}
