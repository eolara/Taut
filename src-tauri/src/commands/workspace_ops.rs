use serde::Serialize;
use std::cmp::Ordering;
use std::collections::HashSet;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use crate::commands::recent_ops;
use crate::state::AppState;
use crate::watcher::{file_mtime_ms, WatchFileResult, WatcherManager};

const IGNORED_NAMES: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    ".idea",
    ".vscode",
    ".DS_Store",
    "Thumbs.db",
    "desktop.ini",
];

const MAX_TREE_DEPTH: usize = 32;
const MAX_TREE_NODES: usize = 20_000;
const MAX_ARTICLES: usize = 2_000;
const ARTICLE_HEAD_READ_BYTES: u64 = 2_048;
const MAX_EXCERPT_CHARS: usize = 110;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceArticleMeta {
    pub path: String,
    pub relative_path: String,
    pub parent_folder: String,
    pub file_name: String,
    pub title: String,
    pub excerpt: String,
    pub mtime_ms: u64,
}

fn parent_folder_name(path: &Path) -> String {
    path.parent()
        .and_then(|p| p.file_name())
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_string()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileNode {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<FileNode>>,
}

fn is_supported_note_file(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| {
            matches!(
                ext.to_ascii_lowercase().as_str(),
                "md" | "markdown" | "mdown" | "mkd" | "txt"
            )
        })
        .unwrap_or(false)
}

fn should_skip_entry_name(name: &str, include_hidden: bool) -> bool {
    if IGNORED_NAMES.contains(&name) {
        return true;
    }
    !include_hidden && name.starts_with('.')
}

pub fn validate_entry_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        return Err("Invalid file or directory name".to_string());
    }
    if trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains('\0')
        || trimmed.contains(':')
        || trimmed.contains('*')
        || trimmed.contains('?')
        || trimmed.contains('"')
        || trimmed.contains('<')
        || trimmed.contains('>')
        || trimmed.contains('|')
    {
        return Err("Name contains illegal path characters".to_string());
    }
    // Reject Windows reserved device names (e.g. CON, NUL, PRN, COM1, LPT1) for cross-platform safety.
    let stem = trimmed.split('.').next().unwrap_or("").to_ascii_uppercase();
    if matches!(
        stem.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    ) {
        return Err("Name uses a reserved system device name".to_string());
    }
    Ok(trimmed.to_string())
}

#[cfg(test)]
pub fn scan_workspace_tree(dir: &Path) -> Result<FileNode, String> {
    scan_workspace_tree_with_options(dir, false)
}

pub fn scan_workspace_tree_with_options(
    dir: &Path,
    include_hidden: bool,
) -> Result<FileNode, String> {
    let canonical = dir
        .canonicalize()
        .map_err(|e| format!("Failed to canonicalize workspace directory: {e}"))?;
    if !canonical.is_dir() {
        return Err("Workspace path is not a directory".to_string());
    }

    let mut total_nodes = 0usize;
    scan_dir_recursive(&canonical, 0, &mut total_nodes, include_hidden)
}

fn scan_dir_recursive(
    canonical_dir: &Path,
    depth: usize,
    total_nodes: &mut usize,
    include_hidden: bool,
) -> Result<FileNode, String> {
    let name = canonical_dir
        .file_name()
        .and_then(|n| n.to_str())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| canonical_dir.to_string_lossy().to_string());

    let mut children = Vec::new();
    if depth < MAX_TREE_DEPTH && *total_nodes < MAX_TREE_NODES {
        let entries = fs::read_dir(canonical_dir)
            .map_err(|e| format!("Failed to read directory {}: {e}", canonical_dir.display()))?;

        for entry in entries.flatten() {
            if *total_nodes >= MAX_TREE_NODES {
                break;
            }
            let Some(entry_name) = entry.file_name().to_str().map(ToOwned::to_owned) else {
                continue;
            };

            if should_skip_entry_name(&entry_name, include_hidden) {
                continue;
            }

            let Ok(file_type) = entry.file_type() else {
                continue;
            };

            if file_type.is_symlink() {
                continue;
            }

            // Parent directory is already canonical and symlinks are skipped,
            // so joining the entry name avoids an expensive per-file canonicalize syscall.
            let child_path = canonical_dir.join(&entry_name);

            if file_type.is_dir() {
                *total_nodes += 1;
                if let Ok(child_dir) =
                    scan_dir_recursive(&child_path, depth + 1, total_nodes, include_hidden)
                {
                    children.push(child_dir);
                }
            } else if file_type.is_file() && is_supported_note_file(&child_path) {
                *total_nodes += 1;
                children.push(FileNode {
                    path: child_path.to_string_lossy().to_string(),
                    name: entry_name,
                    is_dir: false,
                    children: None,
                });
            }
        }
    }

    children.sort_by(|a, b| match (a.is_dir, b.is_dir) {
        (true, false) => Ordering::Less,
        (false, true) => Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });

    Ok(FileNode {
        path: canonical_dir.to_string_lossy().to_string(),
        name,
        is_dir: true,
        children: Some(children),
    })
}

fn create_file_inner(state: &AppState, parent: &Path, name: &str) -> Result<FileNode, String> {
    if !state.is_path_authorized(parent) {
        return Err("Access denied: parent directory is outside authorized workspace".to_string());
    }
    let clean_name = validate_entry_name(name)?;
    let final_name = if Path::new(&clean_name).extension().is_none() {
        format!("{clean_name}.md")
    } else {
        clean_name
    };

    let canonical_parent = parent
        .canonicalize()
        .map_err(|e| format!("Failed to resolve parent directory: {e}"))?;
    if !canonical_parent.is_dir() {
        return Err("Parent path is not a directory".to_string());
    }

    let target = canonical_parent.join(&final_name);
    if target.exists() {
        return Err("A file or directory with this name already exists".to_string());
    }

    state.record_self_write(&target);
    fs::write(&target, b"").map_err(|e| format!("Failed to create file: {e}"))?;
    let canonical = state.authorize_file(&target)?;
    state.record_self_write(&canonical);

    Ok(FileNode {
        path: canonical.to_string_lossy().to_string(),
        name: final_name,
        is_dir: false,
        children: None,
    })
}

fn create_dir_inner(state: &AppState, parent: &Path, name: &str) -> Result<FileNode, String> {
    if !state.is_path_authorized(parent) {
        return Err("Access denied: parent directory is outside authorized workspace".to_string());
    }
    let clean_name = validate_entry_name(name)?;
    let canonical_parent = parent
        .canonicalize()
        .map_err(|e| format!("Failed to resolve parent directory: {e}"))?;
    if !canonical_parent.is_dir() {
        return Err("Parent path is not a directory".to_string());
    }

    let target = canonical_parent.join(&clean_name);
    if target.exists() {
        return Err("A file or directory with this name already exists".to_string());
    }

    fs::create_dir(&target).map_err(|e| format!("Failed to create directory: {e}"))?;
    let canonical = target
        .canonicalize()
        .map_err(|e| format!("Failed to resolve created directory: {e}"))?;

    Ok(FileNode {
        path: canonical.to_string_lossy().to_string(),
        name: clean_name,
        is_dir: true,
        children: Some(Vec::new()),
    })
}

fn rename_entry_inner(state: &AppState, from: &Path, new_name: &str) -> Result<FileNode, String> {
    if !state.is_path_authorized(from) {
        return Err("Access denied: source path is outside authorized workspace".to_string());
    }
    let clean_name = validate_entry_name(new_name)?;
    let canonical_from = from
        .canonicalize()
        .map_err(|e| format!("Failed to resolve source path: {e}"))?;
    let parent = canonical_from
        .parent()
        .ok_or_else(|| "Source has no parent directory".to_string())?;
    if !state.is_path_authorized(parent) {
        return Err("Access denied: cannot rename workspace root".to_string());
    }

    let target = parent.join(&clean_name);
    let current_name = canonical_from
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("");
    let is_case_only_rename =
        current_name != clean_name && current_name.eq_ignore_ascii_case(&clean_name);

    if !is_case_only_rename && target == canonical_from {
        let is_dir = canonical_from.is_dir();
        return Ok(FileNode {
            path: canonical_from.to_string_lossy().to_string(),
            name: clean_name,
            is_dir,
            children: if is_dir { Some(Vec::new()) } else { None },
        });
    }
    if !is_case_only_rename && target.exists() {
        return Err("Target name already exists".to_string());
    }

    let is_dir = canonical_from.is_dir();
    state.record_self_write(&canonical_from);
    state.record_self_write(&target);
    if is_case_only_rename {
        // Two-step rename guarantees case changes (e.g. `readme.md` -> `README.md`) succeed on
        // case-insensitive Windows NTFS and macOS APFS filesystems.
        let mut temp_path = parent.join(format!(".taut-case-rename-{clean_name}"));
        let mut counter = 0u32;
        while temp_path.exists() {
            counter += 1;
            temp_path = parent.join(format!(".taut-case-rename-{counter}-{clean_name}"));
        }
        state.record_self_write(&temp_path);
        fs::rename(&canonical_from, &temp_path)
            .map_err(|e| format!("Failed to rename entry: {e}"))?;
        if let Err(e) = fs::rename(&temp_path, &target) {
            let _ = fs::rename(&temp_path, &canonical_from);
            return Err(format!("Failed to rename entry: {e}"));
        }
    } else {
        fs::rename(&canonical_from, &target).map_err(|e| format!("Failed to rename entry: {e}"))?;
    }

    let canonical_to = target
        .canonicalize()
        .map_err(|e| format!("Failed to resolve renamed path: {e}"))?;
    if !is_dir {
        let _ = state.authorize_file(&canonical_to);
    }

    Ok(FileNode {
        path: canonical_to.to_string_lossy().to_string(),
        name: clean_name,
        is_dir,
        children: if is_dir { Some(Vec::new()) } else { None },
    })
}

fn move_entry_inner(state: &AppState, from: &Path, target_dir: &Path) -> Result<FileNode, String> {
    if !state.is_path_authorized(from) || !state.is_path_authorized(target_dir) {
        return Err("Access denied: move paths must be within authorized workspace".to_string());
    }

    let canonical_from = from
        .canonicalize()
        .map_err(|e| format!("Failed to resolve source path: {e}"))?;
    let canonical_target_dir = target_dir
        .canonicalize()
        .map_err(|e| format!("Failed to resolve target directory: {e}"))?;

    if !canonical_target_dir.is_dir() {
        return Err("Target destination is not a directory".to_string());
    }

    let is_dir = canonical_from.is_dir();
    if is_dir && canonical_target_dir.starts_with(&canonical_from) {
        return Err("Cannot move a directory into itself".to_string());
    }

    let file_name = canonical_from
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "Source path has invalid name".to_string())?
        .to_string();

    let destination = canonical_target_dir.join(&file_name);
    if destination == canonical_from {
        return Ok(FileNode {
            path: canonical_from.to_string_lossy().to_string(),
            name: file_name,
            is_dir,
            children: if is_dir { Some(Vec::new()) } else { None },
        });
    }
    if destination.exists() {
        return Err("An entry with the same name already exists in target folder".to_string());
    }

    state.record_self_write(&canonical_from);
    state.record_self_write(&destination);
    fs::rename(&canonical_from, &destination).map_err(|e| format!("Failed to move entry: {e}"))?;

    let canonical_dest = destination
        .canonicalize()
        .map_err(|e| format!("Failed to resolve moved path: {e}"))?;
    if !is_dir {
        let _ = state.authorize_file(&canonical_dest);
    }

    Ok(FileNode {
        path: canonical_dest.to_string_lossy().to_string(),
        name: file_name,
        is_dir,
        children: if is_dir { Some(Vec::new()) } else { None },
    })
}

#[tauri::command]
pub async fn pick_open_workspace_dialog(
    app: AppHandle,
    state: State<'_, AppState>,
    title: String,
) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title(&title)
        .pick_folder(move |picked| {
            let _ = tx.send(picked);
        });

    let picked = rx
        .await
        .map_err(|_| "Workspace folder dialog channel closed".to_string())?;

    let Some(folder_path) = picked else {
        return Ok(None);
    };

    let path_buf: PathBuf = folder_path
        .into_path()
        .map_err(|_| "Selected folder is not a local filesystem path".to_string())?;
    let canonical = state.authorize_root(&path_buf)?;
    let _ = state.register_asset_root(&canonical);

    Ok(Some(canonical.to_string_lossy().to_string()))
}

#[tauri::command]
pub async fn open_workspace(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    watcher: State<'_, WatcherManager>,
    path: String,
    include_hidden: Option<bool>,
) -> Result<FileNode, String> {
    let root = PathBuf::from(&path);
    if !state.is_path_authorized(&root) {
        return Err("Access denied: workspace folder is outside authorized scope".to_string());
    }

    let canonical = root
        .canonicalize()
        .map_err(|e| format!("Failed to resolve workspace directory: {e}"))?;
    let show_hidden = include_hidden.unwrap_or(false);
    let tree = tokio::task::spawn_blocking({
        let scan_root = canonical.clone();
        move || scan_workspace_tree_with_options(&scan_root, show_hidden)
    })
    .await
    .map_err(|e| format!("Workspace scan task failed: {e}"))??;

    watcher.watch_workspace(&app, window.label().to_string(), canonical)?;
    recent_ops::record_recent_workspace(&app, &tree.path);
    Ok(tree)
}

#[tauri::command]
pub async fn refresh_workspace_tree(
    state: State<'_, AppState>,
    root: String,
    include_hidden: Option<bool>,
) -> Result<FileNode, String> {
    let root_path = PathBuf::from(&root);
    if !state.is_path_authorized(&root_path) {
        return Err("Access denied: workspace folder is outside authorized scope".to_string());
    }
    let show_hidden = include_hidden.unwrap_or(false);

    tokio::task::spawn_blocking(move || scan_workspace_tree_with_options(&root_path, show_hidden))
        .await
        .map_err(|e| format!("Workspace refresh task failed: {e}"))?
}

#[tauri::command]
pub async fn watch_standalone_file(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    watcher: State<'_, WatcherManager>,
    path: String,
) -> Result<WatchFileResult, String> {
    let file_path = PathBuf::from(&path);
    if !state.is_path_authorized(&file_path) {
        return Err("Access denied: file path is outside authorized scope".to_string());
    }
    let canonical = file_path
        .canonicalize()
        .map_err(|e| format!("Failed to resolve file path: {e}"))?;
    let mtime_ms = file_mtime_ms(&canonical);
    let asset_token = canonical
        .parent()
        .and_then(|parent| state.register_asset_root(parent).ok());
    let outcome = if let Some(parent) = canonical.parent() {
        watcher.watch_standalone_parent(&app, window.label().to_string(), parent.to_path_buf())?
    } else {
        crate::watcher::WatchParentOutcome {
            evicted_dir: None,
            watched_extra_count: 0,
            max_extra_parents: crate::watcher::DEFAULT_MAX_EXTRA_STANDALONE_PARENTS,
        }
    };
    Ok(WatchFileResult {
        path: canonical.to_string_lossy().to_string(),
        mtime_ms,
        asset_token,
        evicted_dir: outcome.evicted_dir.map(|p| p.to_string_lossy().to_string()),
        watched_extra_count: outcome.watched_extra_count,
        max_extra_parents: outcome.max_extra_parents,
    })
}

#[tauri::command]
pub async fn sync_watched_files(
    window: WebviewWindow,
    state: State<'_, AppState>,
    watcher: State<'_, WatcherManager>,
    paths: Vec<String>,
) -> Result<usize, String> {
    let mut keep_parents = HashSet::new();
    for raw in paths {
        let p = PathBuf::from(&raw);
        if !state.is_path_authorized(&p) {
            continue;
        }
        let resolved = p.canonicalize().unwrap_or(p);
        if let Some(parent) = resolved.parent() {
            keep_parents.insert(parent.to_path_buf());
        }
    }
    Ok(watcher.sync_standalone_parents(window.label(), &keep_parents))
}

#[tauri::command]
pub async fn create_file(
    state: State<'_, AppState>,
    parent: String,
    name: String,
) -> Result<FileNode, String> {
    create_file_inner(&state, Path::new(&parent), &name)
}

#[tauri::command]
pub async fn create_dir(
    state: State<'_, AppState>,
    parent: String,
    name: String,
) -> Result<FileNode, String> {
    create_dir_inner(&state, Path::new(&parent), &name)
}

#[tauri::command]
pub async fn rename_entry(
    state: State<'_, AppState>,
    from: String,
    new_name: String,
) -> Result<FileNode, String> {
    rename_entry_inner(&state, Path::new(&from), &new_name)
}

#[tauri::command]
pub async fn move_entry(
    state: State<'_, AppState>,
    from: String,
    target_dir: String,
) -> Result<FileNode, String> {
    move_entry_inner(&state, Path::new(&from), Path::new(&target_dir))
}

#[tauri::command]
pub async fn delete_entry(state: State<'_, AppState>, path: String) -> Result<(), String> {
    let target = Path::new(&path);
    if !state.is_path_authorized(target) {
        return Err("Access denied: path is outside authorized workspace".to_string());
    }
    let canonical = target
        .canonicalize()
        .map_err(|e| format!("Failed to resolve delete path: {e}"))?;
    let parent = canonical
        .parent()
        .ok_or_else(|| "Cannot delete filesystem root".to_string())?;
    if !state.is_path_authorized(parent) {
        return Err("Access denied: cannot delete workspace root folder".to_string());
    }

    state.record_self_write(&canonical);
    tokio::task::spawn_blocking(move || trash::delete(&canonical))
        .await
        .map_err(|e| format!("Trash task failed: {e}"))?
        .map_err(|e| format!("Failed to move entry to recycle bin: {e}"))
}

#[tauri::command]
pub async fn reveal_in_explorer(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<(), String> {
    let target = Path::new(&path);
    if !state.is_path_authorized(target) {
        return Err("Access denied: path is outside authorized scope".to_string());
    }
    let canonical = target
        .canonicalize()
        .map_err(|e| format!("Failed to resolve path: {e}"))?;

    app.opener()
        .reveal_item_in_dir(canonical)
        .map_err(|e| format!("Failed to reveal item in file manager: {e}"))
}

fn strip_inline_markdown_for_excerpt(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let chars: Vec<char> = line.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        // Strip Markdown images `![alt](url)`
        if chars[i] == '!' && i + 1 < chars.len() && chars[i + 1] == '[' {
            if let Some(close_bracket) = chars[i + 2..].iter().position(|&c| c == ']') {
                let after_bracket = i + 2 + close_bracket + 1;
                if after_bracket < chars.len() && chars[after_bracket] == '(' {
                    if let Some(close_paren) =
                        chars[after_bracket + 1..].iter().position(|&c| c == ')')
                    {
                        i = after_bracket + 1 + close_paren + 1;
                        continue;
                    }
                }
            }
        }
        // Unwrap Markdown links `[label](url)` -> `label`
        if chars[i] == '[' {
            if let Some(close_bracket) = chars[i + 1..].iter().position(|&c| c == ']') {
                let after_bracket = i + 1 + close_bracket + 1;
                if after_bracket < chars.len() && chars[after_bracket] == '(' {
                    if let Some(close_paren) =
                        chars[after_bracket + 1..].iter().position(|&c| c == ')')
                    {
                        for &ch in &chars[i + 1..i + 1 + close_bracket] {
                            out.push(ch);
                        }
                        i = after_bracket + 1 + close_paren + 1;
                        continue;
                    }
                }
            }
        }
        // Skip inline HTML tags `<...>`
        if chars[i] == '<' {
            if let Some(close_angle) = chars[i + 1..].iter().position(|&c| c == '>') {
                i = i + 1 + close_angle + 1;
                continue;
            }
        }
        let ch = chars[i];
        if !matches!(ch, '*' | '_' | '`' | '~' | '=') {
            out.push(ch);
        }
        i += 1;
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn extract_article_title_and_excerpt(head_text: &str, file_name: &str) -> (String, String) {
    let cleaned = head_text
        .trim_start_matches('\u{feff}')
        .replace("\r\n", "\n");
    let lines: Vec<&str> = cleaned.lines().collect();

    let mut idx = 0usize;
    let mut frontmatter_title: Option<String> = None;

    if lines.first().is_some_and(|l| l.trim() == "---") {
        idx = 1;
        while idx < lines.len() {
            let trimmed = lines[idx].trim();
            if trimmed == "---" || trimmed == "..." {
                idx += 1;
                break;
            }
            if frontmatter_title.is_none() {
                if let Some(rest) = trimmed
                    .strip_prefix("title:")
                    .or_else(|| trimmed.strip_prefix("Title:"))
                {
                    let val = rest.trim().trim_matches(|c| c == '"' || c == '\'').trim();
                    if !val.is_empty() {
                        frontmatter_title = Some(val.to_string());
                    }
                }
            }
            idx += 1;
        }
    }

    let mut heading_title: Option<String> = None;
    let mut excerpt_parts: Vec<String> = Vec::new();
    let mut excerpt_len = 0usize;
    let mut in_fence = false;

    for raw_line in &lines[idx..] {
        let trimmed = raw_line.trim();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence || trimmed.is_empty() {
            continue;
        }
        // Skip callout markers, standalone [TOC] directives, horizontal rules, and table separator rows
        if trimmed.starts_with("> [!")
            || trimmed.eq_ignore_ascii_case("[toc]")
            || trimmed.chars().all(|c| matches!(c, '-' | '*' | '_' | ' '))
            || (trimmed.starts_with('|') && trimmed.contains("---"))
        {
            continue;
        }
        if let Some(after_hashes) = trimmed.strip_prefix('#') {
            let text = after_hashes.trim_start_matches('#').trim();
            if heading_title.is_none() && !text.is_empty() {
                heading_title = Some(strip_inline_markdown_for_excerpt(text));
                continue;
            }
            let plain = strip_inline_markdown_for_excerpt(text);
            if !plain.is_empty() {
                excerpt_len += plain.chars().count() + 1;
                excerpt_parts.push(plain);
                if excerpt_len >= MAX_EXCERPT_CHARS + 16 {
                    break;
                }
            }
            continue;
        }

        let without_list_marker = trimmed.trim_start_matches(['>', '-', '+', '*', ' ']).trim();
        let without_prefix = without_list_marker
            .strip_prefix("[ ]")
            .or_else(|| without_list_marker.strip_prefix("[x]"))
            .or_else(|| without_list_marker.strip_prefix("[X]"))
            .map(str::trim_start)
            .unwrap_or(without_list_marker);
        let plain = strip_inline_markdown_for_excerpt(without_prefix);
        if !plain.is_empty() {
            excerpt_len += plain.chars().count() + 1;
            excerpt_parts.push(plain);
            if excerpt_len >= MAX_EXCERPT_CHARS + 16 {
                break;
            }
        }
    }

    let fallback_title = Path::new(file_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(file_name)
        .to_string();
    let title = frontmatter_title
        .or(heading_title)
        .filter(|s| !s.is_empty())
        .unwrap_or(fallback_title);

    let full_excerpt = excerpt_parts.join(" ");
    let excerpt: String = if full_excerpt.chars().count() > MAX_EXCERPT_CHARS {
        let truncated: String = full_excerpt.chars().take(MAX_EXCERPT_CHARS).collect();
        format!("{}…", truncated.trim_end())
    } else {
        full_excerpt
    };

    (title, excerpt)
}

fn read_head_utf8(path: &Path) -> String {
    let Ok(file) = fs::File::open(path) else {
        return String::new();
    };
    let mut buf = Vec::with_capacity(ARTICLE_HEAD_READ_BYTES as usize);
    if file
        .take(ARTICLE_HEAD_READ_BYTES)
        .read_to_end(&mut buf)
        .is_err()
    {
        return String::new();
    }
    // Trim any incomplete trailing UTF-8 sequence caused by the 2 KB byte cap.
    while !buf.is_empty() && std::str::from_utf8(&buf).is_err() {
        if let Err(err) = std::str::from_utf8(&buf) {
            if err.error_len().is_none() {
                buf.truncate(err.valid_up_to());
                break;
            }
            return String::from_utf8_lossy(&buf).into_owned();
        }
    }
    String::from_utf8(buf).unwrap_or_default()
}

fn collect_articles_recursive(
    root: &Path,
    dir: &Path,
    depth: usize,
    include_hidden: bool,
    out: &mut Vec<WorkspaceArticleMeta>,
) {
    if depth >= MAX_TREE_DEPTH || out.len() >= MAX_ARTICLES {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if out.len() >= MAX_ARTICLES {
            break;
        }
        let Some(entry_name) = entry.file_name().to_str().map(ToOwned::to_owned) else {
            continue;
        };
        if should_skip_entry_name(&entry_name, include_hidden) {
            continue;
        }
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        let child_path = dir.join(&entry_name);
        if file_type.is_dir() {
            collect_articles_recursive(root, &child_path, depth + 1, include_hidden, out);
        } else if file_type.is_file() && is_supported_note_file(&child_path) {
            let head = read_head_utf8(&child_path);
            let (title, excerpt) = extract_article_title_and_excerpt(&head, &entry_name);
            let relative_path = child_path
                .strip_prefix(root)
                .unwrap_or(&child_path)
                .to_string_lossy()
                .replace('\\', "/");
            out.push(WorkspaceArticleMeta {
                path: child_path.to_string_lossy().to_string(),
                relative_path,
                parent_folder: parent_folder_name(&child_path),
                file_name: entry_name,
                title,
                excerpt,
                mtime_ms: file_mtime_ms(&child_path),
            });
        }
    }
}

#[cfg(test)]
pub fn list_workspace_articles_inner(dir: &Path) -> Result<Vec<WorkspaceArticleMeta>, String> {
    list_workspace_articles_with_options(dir, false)
}

pub fn list_workspace_articles_with_options(
    dir: &Path,
    include_hidden: bool,
) -> Result<Vec<WorkspaceArticleMeta>, String> {
    let canonical = dir
        .canonicalize()
        .map_err(|e| format!("Failed to canonicalize workspace directory: {e}"))?;
    if !canonical.is_dir() {
        return Err("Workspace path is not a directory".to_string());
    }
    let mut articles = Vec::new();
    collect_articles_recursive(&canonical, &canonical, 0, include_hidden, &mut articles);
    articles.sort_by(|a, b| {
        b.mtime_ms
            .cmp(&a.mtime_ms)
            .then_with(|| a.file_name.to_lowercase().cmp(&b.file_name.to_lowercase()))
    });
    Ok(articles)
}

pub fn build_articles_for_paths(paths: &[PathBuf]) -> Vec<WorkspaceArticleMeta> {
    let mut articles = Vec::with_capacity(paths.len());
    for raw_path in paths {
        if articles.len() >= MAX_ARTICLES {
            break;
        }
        let Ok(meta) = fs::symlink_metadata(raw_path) else {
            continue;
        };
        if meta.file_type().is_symlink() || !meta.is_file() || !is_supported_note_file(raw_path) {
            continue;
        }
        let Some(file_name) = raw_path
            .file_name()
            .and_then(|n| n.to_str())
            .map(ToOwned::to_owned)
        else {
            continue;
        };
        let head = read_head_utf8(raw_path);
        let (title, excerpt) = extract_article_title_and_excerpt(&head, &file_name);
        articles.push(WorkspaceArticleMeta {
            path: raw_path.to_string_lossy().to_string(),
            relative_path: file_name.clone(),
            parent_folder: parent_folder_name(raw_path),
            file_name,
            title,
            excerpt,
            mtime_ms: file_mtime_ms(raw_path),
        });
    }
    articles
}

#[tauri::command]
pub async fn list_workspace_articles(
    state: State<'_, AppState>,
    root: String,
    include_hidden: Option<bool>,
) -> Result<Vec<WorkspaceArticleMeta>, String> {
    let root_path = PathBuf::from(root);
    if !state.is_path_authorized(&root_path) {
        return Err("Access denied: workspace root is outside authorized scope".to_string());
    }
    let show_hidden = include_hidden.unwrap_or(false);
    tokio::task::spawn_blocking(move || {
        list_workspace_articles_with_options(&root_path, show_hidden)
    })
    .await
    .map_err(|e| format!("Workspace article scan failed: {e}"))?
}

#[tauri::command]
pub async fn list_recent_file_articles(
    app: AppHandle,
) -> Result<Vec<WorkspaceArticleMeta>, String> {
    tokio::task::spawn_blocking(move || {
        let recent = recent_ops::load_recent_snapshot(&app);
        let paths: Vec<PathBuf> = recent
            .files
            .into_iter()
            .map(|entry| PathBuf::from(entry.path))
            .collect();
        build_articles_for_paths(&paths)
    })
    .await
    .map_err(|e| format!("Recent article scan failed: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn scans_workspace_filtering_ignored_dirs_and_sorting_dirs_first() {
        let dir = tempdir().expect("create tempdir");
        fs::create_dir_all(dir.path().join(".git")).expect("create .git");
        fs::create_dir_all(dir.path().join("node_modules/pkg")).expect("create node_modules");
        fs::create_dir_all(dir.path().join("zeta")).expect("create zeta");
        fs::create_dir_all(dir.path().join("Alpha")).expect("create Alpha");
        fs::write(dir.path().join("readme.md"), "# Root").expect("write readme");
        fs::write(dir.path().join("Alpha/note.md"), "# Note").expect("write note");
        fs::write(dir.path().join("binary.png"), b"png").expect("write binary");

        let tree = scan_workspace_tree(dir.path()).expect("scan tree");
        let children = tree.children.expect("root children");
        let names: Vec<_> = children.iter().map(|n| n.name.as_str()).collect();
        assert_eq!(names, vec!["Alpha", "zeta", "readme.md"]);
        assert!(children[0].is_dir);
        assert_eq!(children[0].children.as_ref().unwrap()[0].name, "note.md");
    }

    #[test]
    fn scans_hidden_dotfiles_only_when_enabled_while_still_excluding_vcs_dirs() {
        let dir = tempdir().expect("create tempdir");
        fs::create_dir_all(dir.path().join(".git")).expect("create .git");
        fs::create_dir_all(dir.path().join(".github")).expect("create .github");
        fs::write(dir.path().join(".github/contributing.md"), "# Guide").expect("write gh md");
        fs::write(dir.path().join(".notes.md"), "# Hidden Note").expect("write hidden note");
        fs::write(dir.path().join("visible.md"), "# Visible").expect("write visible");

        // Default (include_hidden = false): hides .github and .notes.md
        let default_tree = scan_workspace_tree_with_options(dir.path(), false).expect("default");
        let default_names: Vec<_> = default_tree
            .children
            .unwrap()
            .iter()
            .map(|n| n.name.as_str().to_string())
            .collect();
        assert_eq!(default_names, vec!["visible.md"]);

        // Enabled (include_hidden = true): exposes .github & .notes.md, still excludes .git
        let hidden_tree = scan_workspace_tree_with_options(dir.path(), true).expect("hidden");
        let hidden_names: Vec<_> = hidden_tree
            .children
            .unwrap()
            .iter()
            .map(|n| n.name.as_str().to_string())
            .collect();
        assert_eq!(hidden_names, vec![".github", ".notes.md", "visible.md"]);

        let articles =
            list_workspace_articles_with_options(dir.path(), true).expect("hidden articles");
        let rels: Vec<_> = articles.iter().map(|a| a.relative_path.as_str()).collect();
        assert!(rels.contains(&".notes.md"));
        assert!(rels.contains(&".github/contributing.md"));
        assert!(rels.contains(&"visible.md"));
    }

    #[test]
    fn performs_authorized_crud_and_blocks_traversal_and_self_move() {
        let dir = tempdir().expect("create tempdir");
        let state = AppState::new();
        state.authorize_root(dir.path()).expect("authorize root");

        // Create folder and file
        let folder = create_dir_inner(&state, dir.path(), "guides").expect("create dir");
        let created = create_file_inner(&state, dir.path(), "intro").expect("create file");
        assert_eq!(created.name, "intro.md");

        // Invalid names blocked (including Windows reserved device names)
        assert!(create_file_inner(&state, dir.path(), "../escape.md").is_err());
        assert!(create_file_inner(&state, dir.path(), "a/b.md").is_err());
        assert!(create_file_inner(&state, dir.path(), "CON.md").is_err());
        assert!(create_file_inner(&state, dir.path(), "nul").is_err());

        // Rename
        let renamed =
            rename_entry_inner(&state, Path::new(&created.path), "overview.md").expect("rename");
        assert_eq!(renamed.name, "overview.md");

        // Case-only rename (e.g. overview.md -> OVERVIEW.md) MUST succeed on Windows/macOS too
        let case_renamed = rename_entry_inner(&state, Path::new(&renamed.path), "OVERVIEW.md")
            .expect("case-only rename");
        assert_eq!(case_renamed.name, "OVERVIEW.md");
        assert!(Path::new(&case_renamed.path).exists());

        // Move file into folder
        let moved = move_entry_inner(
            &state,
            Path::new(&case_renamed.path),
            Path::new(&folder.path),
        )
        .expect("move file");
        assert!(Path::new(&moved.path).exists());

        // Cannot move directory into itself
        assert!(
            move_entry_inner(&state, Path::new(&folder.path), Path::new(&folder.path)).is_err()
        );
    }

    #[test]
    fn scans_large_1000_file_nested_workspace_quickly() {
        let dir = tempdir().expect("create tempdir");
        for folder_idx in 0..20 {
            let sub = dir.path().join(format!("dir_{folder_idx:02}"));
            fs::create_dir_all(&sub).expect("create sub");
            for file_idx in 0..50 {
                fs::write(sub.join(format!("note_{file_idx:02}.md")), "# Note\n")
                    .expect("write note");
            }
        }

        let started = std::time::Instant::now();
        let tree = scan_workspace_tree(dir.path()).expect("scan 1000 files");
        let elapsed = started.elapsed();

        let top_dirs = tree.children.expect("top dirs");
        assert_eq!(top_dirs.len(), 20);
        let total_files: usize = top_dirs
            .iter()
            .map(|d| d.children.as_ref().map_or(0, Vec::len))
            .sum();
        assert_eq!(total_files, 1000);
        assert!(
            elapsed.as_secs() < 5,
            "1000-file scan took too long: {elapsed:?}"
        );
    }

    #[test]
    fn extracts_article_metadata_titles_excerpts_and_handles_utf8_boundary() {
        let dir = tempdir().expect("create tempdir");
        fs::create_dir_all(dir.path().join("notes")).expect("notes dir");
        fs::write(
            dir.path().join("notes/frontmatter.md"),
            "---\ntitle: \"架构设计笔记\"\n---\n\n> [!TIP]\n> 提示\n\n这是**核心**摘要，包含 [链接](https://example.com) 与 `code`。\n",
        )
        .expect("write fm doc");
        fs::write(
            dir.path().join("guide.md"),
            "# Quick Start\n\n[TOC]\n\n## 1. Overview\n\n- [ ] Pending task\n- [x] Done task\n\nFirst paragraph explaining Taut.\n",
        )
        .expect("write guide");

        let articles = list_workspace_articles_inner(dir.path()).expect("list articles");
        assert_eq!(articles.len(), 2);

        let fm = articles
            .iter()
            .find(|a| a.file_name == "frontmatter.md")
            .expect("fm article");
        assert_eq!(fm.title, "架构设计笔记");
        assert_eq!(fm.relative_path, "notes/frontmatter.md");
        assert_eq!(fm.parent_folder, "notes");
        assert!(fm.excerpt.contains("核心"));
        assert!(fm.excerpt.contains("链接"));
        assert!(!fm.excerpt.contains("https://example.com"));

        let guide = articles
            .iter()
            .find(|a| a.file_name == "guide.md")
            .expect("guide article");
        assert_eq!(guide.title, "Quick Start");
        assert!(guide.excerpt.contains("1. Overview"));
        assert!(guide.excerpt.contains("Pending task"));
        assert!(guide.excerpt.contains("Done task"));
        assert!(guide.excerpt.contains("First paragraph"));
        assert!(!guide.excerpt.contains("[ ]"));
        assert!(!guide.excerpt.contains("[x]"));
        assert!(!guide.excerpt.contains("[TOC]"));
        assert!(!guide.excerpt.contains("##"));

        // Recent standalone file list builder extracts parent folder & skips missing files cleanly
        let recent_list = build_articles_for_paths(&[
            dir.path().join("notes/frontmatter.md"),
            dir.path().join("missing.md"),
        ]);
        assert_eq!(recent_list.len(), 1);
        assert_eq!(recent_list[0].parent_folder, "notes");
        assert_eq!(recent_list[0].title, "架构设计笔记");
    }
}
