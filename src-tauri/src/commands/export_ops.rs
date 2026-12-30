use base64::Engine;
use percent_encoding::percent_decode_str;
use regex::Regex;
use serde::Serialize;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::OnceLock;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

use crate::commands::fs_ops::atomic_write_bytes;
use crate::commands::image_ops::resolve_authorized_typora_root_dir;
use crate::protocol::is_allowed_asset_mime;
use crate::state::AppState;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PandocInfo {
    pub available: bool,
    pub version: Option<String>,
    pub resolved_path: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPandocResult {
    pub markdown: String,
    pub suggested_title: String,
}

const MAX_PANDOC_IMPORT_BYTES: usize = 32 * 1024 * 1024;
const MAX_EXPORT_INLINE_IMAGE_BYTES: u64 = 20 * 1024 * 1024;
const MAX_EXPORT_BINARY_BYTES: usize = 48 * 1024 * 1024;
const IMPORT_EXTENSIONS: &[&str] = &[
    "docx", "html", "htm", "epub", "rst", "tex", "org", "rtf", "odt",
];

fn resolve_import_format(path: &Path) -> Result<&'static str, String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .ok_or_else(|| "Import file must have a recognized extension".to_string())?;

    match ext.as_str() {
        "docx" => Ok("docx"),
        "html" | "htm" => Ok("html"),
        "epub" => Ok("epub"),
        "rst" => Ok("rst"),
        "tex" | "latex" => Ok("latex"),
        "org" => Ok("org"),
        "rtf" => Ok("rtf"),
        "odt" => Ok("odt"),
        _ => Err(format!("Unsupported Pandoc import format: .{ext}")),
    }
}

fn suggested_markdown_title(path: &Path) -> String {
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Imported");
    format!("{stem}.md")
}

fn validate_import_request(
    state: &AppState,
    input_path: &Path,
    pandoc_path: Option<&str>,
) -> Result<(PathBuf, &'static str, String), String> {
    if !state.is_path_authorized(input_path) {
        return Err("Access denied: import source file is outside authorized scope".to_string());
    }
    let from_format = resolve_import_format(input_path)?;
    let canonical_input = input_path
        .canonicalize()
        .map_err(|e| format!("Failed to resolve import file: {e}"))?;
    let program = resolve_pandoc_binary(pandoc_path)?;
    Ok((canonical_input, from_format, program))
}

fn escape_html_text(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn resolve_safe_local_image(
    base_dir: &Path,
    typora_root_dir: Option<&Path>,
    raw_src: &str,
) -> Option<PathBuf> {
    let trimmed = raw_src.trim();
    if trimmed.is_empty()
        || trimmed.starts_with("http://")
        || trimmed.starts_with("https://")
        || trimmed.starts_with("data:")
        || trimmed.starts_with("blob:")
        || trimmed.starts_with("//")
    {
        return None;
    }

    // Strip query string / width fragment (e.g. `./assets/demo.png#w=50%`) and decode `%20` / UTF-8 escapes.
    let without_suffix = trimmed.split(['?', '#']).next().unwrap_or("").trim();
    if without_suffix.is_empty() {
        return None;
    }
    let decoded = percent_decode_str(without_suffix)
        .decode_utf8()
        .map(|cow| cow.into_owned())
        .unwrap_or_else(|_| without_suffix.to_string());

    let normalized = decoded.replace('\\', "/");
    let is_root_relative = normalized.starts_with('/') && !normalized.starts_with("//");
    let (effective_base, rel_str) = if is_root_relative {
        let root_dir = typora_root_dir?;
        (root_dir, normalized.trim_start_matches('/'))
    } else {
        (base_dir, normalized.as_str())
    };

    let rel = Path::new(rel_str);
    let mut clean = PathBuf::new();

    for component in rel.components() {
        match component {
            Component::Normal(part) => clean.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }

    if clean.as_os_str().is_empty() {
        return None;
    }

    let canonical_base = effective_base.canonicalize().ok()?;
    let canonical_target = canonical_base.join(clean).canonicalize().ok()?;
    if !canonical_target.starts_with(&canonical_base) || !canonical_target.is_file() {
        return None;
    }
    Some(canonical_target)
}

fn img_tag_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r#"(?i)<img\b[^>]*>"#).expect("valid regex"))
}

fn raw_src_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?i)\sdata-raw-src=(?:"([^"]+)"|'([^']+)')"#).expect("valid regex")
    })
}

/// Matches ONLY a genuine `src` attribute preceded by whitespace (never `data-raw-src`).
fn src_attr_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r#"(?i)(\s)src=(?:"([^"]+)"|'([^']+)')"#).expect("valid regex"))
}

fn source_tag_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r#"(?i)<source\b[^>]*>"#).expect("valid regex"))
}

fn raw_srcset_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?i)\sdata-raw-srcset=(?:"([^"]+)"|'([^']+)')"#).expect("valid regex")
    })
}

fn srcset_attr_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r#"(?i)(\s)srcset=(?:"([^"]+)"|'([^']+)')"#).expect("valid regex"))
}

fn load_local_image_data_uri(
    base_dir: &Path,
    typora_root_dir: Option<&Path>,
    raw_src: &str,
) -> Option<String> {
    let resolved = resolve_safe_local_image(base_dir, typora_root_dir, raw_src)?;
    let mime = mime_guess::from_path(&resolved)
        .first_raw()
        .unwrap_or("application/octet-stream");
    if !is_allowed_asset_mime(mime) {
        return None;
    }
    let meta = fs::metadata(&resolved).ok()?;
    if meta.len() > MAX_EXPORT_INLINE_IMAGE_BYTES {
        return None;
    }
    let bytes = fs::read(&resolved).ok()?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    Some(format!("data:{mime};base64,{encoded}"))
}

pub fn inline_html_local_images(
    html_body: &str,
    base_dir: &Path,
    typora_root_dir: Option<&Path>,
) -> String {
    let img_tag_re = img_tag_re();
    let raw_src_re = raw_src_re();
    let src_attr_re = src_attr_re();
    let source_tag_re = source_tag_re();
    let raw_srcset_re = raw_srcset_re();
    let srcset_attr_re = srcset_attr_re();

    let with_imgs = img_tag_re.replace_all(html_body, |caps: &regex::Captures<'_>| {
        let tag = caps.get(0).map(|m| m.as_str()).unwrap_or("");
        let candidate_src = raw_src_re
            .captures(tag)
            .and_then(|c| c.get(1).or_else(|| c.get(2)))
            .or_else(|| {
                src_attr_re
                    .captures(tag)
                    .and_then(|c| c.get(2).or_else(|| c.get(3)))
            })
            .map(|m| m.as_str());

        let Some(raw_src) = candidate_src else {
            return tag.to_string();
        };

        let Some(data_uri) = load_local_image_data_uri(base_dir, typora_root_dir, raw_src) else {
            return tag.to_string();
        };

        // Remove editor-only `data-raw-src` attribute and replace the genuine `src` attribute.
        let stripped_tag = raw_src_re.replace(tag, "");
        if src_attr_re.is_match(&stripped_tag) {
            src_attr_re
                .replace(&stripped_tag, |c: &regex::Captures<'_>| {
                    let ws = c.get(1).map(|m| m.as_str()).unwrap_or(" ");
                    format!(r#"{ws}src="{data_uri}""#)
                })
                .into_owned()
        } else {
            stripped_tag.replacen("<img", &format!(r#"<img src="{data_uri}""#), 1)
        }
    });

    // Also inline local relative assets referenced in `<picture><source srcset="...">` tags.
    source_tag_re
        .replace_all(&with_imgs, |caps: &regex::Captures<'_>| {
            let tag = caps.get(0).map(|m| m.as_str()).unwrap_or("");
            let candidate_srcset = raw_srcset_re
                .captures(tag)
                .and_then(|c| c.get(1).or_else(|| c.get(2)))
                .or_else(|| {
                    srcset_attr_re
                        .captures(tag)
                        .and_then(|c| c.get(2).or_else(|| c.get(3)))
                })
                .map(|m| m.as_str());

            let Some(raw_srcset) = candidate_srcset else {
                return tag.to_string();
            };

            let mut any_inlined = false;
            let rewritten_parts: Vec<String> = raw_srcset
                .split(',')
                .map(|entry| {
                    let trimmed = entry.trim();
                    if trimmed.is_empty() {
                        return String::new();
                    }
                    let mut tokens = trimmed.split_whitespace();
                    let Some(url_token) = tokens.next() else {
                        return trimmed.to_string();
                    };
                    let descriptor: Vec<&str> = tokens.collect();
                    if let Some(data_uri) =
                        load_local_image_data_uri(base_dir, typora_root_dir, url_token)
                    {
                        any_inlined = true;
                        if descriptor.is_empty() {
                            data_uri
                        } else {
                            format!("{data_uri} {}", descriptor.join(" "))
                        }
                    } else {
                        trimmed.to_string()
                    }
                })
                .filter(|s| !s.is_empty())
                .collect();

            if !any_inlined {
                return tag.to_string();
            }

            let inlined_srcset = rewritten_parts.join(", ");
            let stripped_tag = raw_srcset_re.replace(tag, "");
            if srcset_attr_re.is_match(&stripped_tag) {
                srcset_attr_re
                    .replace(&stripped_tag, |c: &regex::Captures<'_>| {
                        let ws = c.get(1).map(|m| m.as_str()).unwrap_or(" ");
                        format!(r#"{ws}srcset="{inlined_srcset}""#)
                    })
                    .into_owned()
            } else {
                stripped_tag.replacen(
                    "<source",
                    &format!(r#"<source srcset="{inlined_srcset}""#),
                    1,
                )
            }
        })
        .into_owned()
}

fn style_close_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)</style").expect("valid regex"))
}

fn escape_style_content(css: &str) -> String {
    style_close_re().replace_all(css, "<\\/style").into_owned()
}

pub fn build_standalone_html(title: &str, theme_css: &str, body_html: &str) -> String {
    let safe_title = escape_html_text(title);
    let safe_css = escape_style_content(theme_css);
    format!(
        r#"<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{safe_title}</title>
  <style>
{safe_css}
body {{
  margin: 0;
  padding: 40px 24px;
  background-color: var(--taut-bg, #ffffff);
  color: var(--taut-text, #1f2328);
  font-family: var(--taut-font-sans, system-ui, -apple-system, sans-serif);
}}
.taut-export-article {{
  max-width: var(--taut-editor-max-width, 780px);
  margin: 0 auto;
  line-height: 1.75;
}}
@media print {{
  body {{ padding: 0; background: #ffffff; }}
  pre, table, blockquote, img {{ break-inside: avoid; page-break-inside: avoid; }}
  h1, h2, h3, h4 {{ break-after: avoid; page-break-after: avoid; }}
}}
  </style>
</head>
<body>
  <article class="taut-export-article taut-editor">
    <div class="ProseMirror">
{body_html}
    </div>
  </article>
</body>
</html>
"#
    )
}

#[allow(clippy::too_many_arguments)]
fn export_html_inner(
    state: &AppState,
    doc_path: Option<&Path>,
    typora_root_url: Option<&str>,
    html_body: &str,
    title: &str,
    theme_css: &str,
    output_path: &Path,
    inline_images: bool,
) -> Result<(), String> {
    if !state.is_save_target_authorized(output_path) {
        return Err("Access denied: export output path is outside authorized scope".to_string());
    }

    let final_body = if inline_images {
        inline_export_images_inner(state, doc_path, typora_root_url, html_body)
    } else {
        html_body.to_string()
    };

    let standalone = build_standalone_html(title, theme_css, &final_body);
    atomic_write_bytes(output_path, standalone.as_bytes())
}

fn inline_export_images_inner(
    state: &AppState,
    doc_path: Option<&Path>,
    typora_root_url: Option<&str>,
    html_body: &str,
) -> String {
    if let Some(doc) = doc_path {
        if state.is_path_authorized(doc) {
            if let Some(parent) = doc.parent() {
                let typora_root_dir = typora_root_url.and_then(|raw| {
                    resolve_authorized_typora_root_dir(state, doc, raw)
                        .ok()
                        .flatten()
                });
                return inline_html_local_images(html_body, parent, typora_root_dir.as_deref());
            }
        }
    }
    html_body.to_string()
}

fn export_binary_file_inner(
    state: &AppState,
    output_path: &Path,
    bytes: &[u8],
) -> Result<String, String> {
    if bytes.is_empty() {
        return Err("Export payload is empty".to_string());
    }
    if bytes.len() > MAX_EXPORT_BINARY_BYTES {
        return Err("Export payload exceeds the 48 MB safety limit".to_string());
    }

    let ext = output_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .ok_or_else(|| "Export file must have a .png or .svg extension".to_string())?;
    if !matches!(ext.as_str(), "png" | "svg") {
        return Err(format!("Unsupported binary export extension: .{ext}"));
    }

    if !state.is_save_target_authorized(output_path) {
        return Err("Access denied: export output path is outside authorized scope".to_string());
    }

    atomic_write_bytes(output_path, bytes)?;
    Ok(output_path.to_string_lossy().to_string())
}

/// Validates and resolves the Pandoc binary path, strictly requiring the executable
/// name to be `pandoc` (or `pandoc.exe`) so arbitrary system executables cannot be invoked.
fn resolve_pandoc_binary(custom_path: Option<&str>) -> Result<String, String> {
    let Some(trimmed) = custom_path.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok("pandoc".to_string());
    };
    if trimmed.contains('\0') || trimmed.contains('\n') || trimmed.contains('\r') {
        return Err("Invalid Pandoc executable path".to_string());
    }
    let candidate = Path::new(trimmed);
    let stem = candidate
        .file_stem()
        .and_then(|s| s.to_str())
        .map(str::to_ascii_lowercase);
    let ext = candidate
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase);

    let valid_stem = stem.as_deref() == Some("pandoc");
    let valid_ext = matches!(ext.as_deref(), None | Some("exe"));
    if !valid_stem || !valid_ext {
        return Err(
            "Invalid Pandoc path: executable must be named `pandoc` or `pandoc.exe`".to_string(),
        );
    }

    Ok(trimmed.to_string())
}

#[cfg(target_os = "windows")]
fn build_hidden_command(program: &str) -> tokio::process::Command {
    let mut cmd = tokio::process::Command::new(program);
    // CREATE_NO_WINDOW prevents flashing a console window when running Pandoc.
    cmd.creation_flags(0x0800_0000);
    cmd
}

#[cfg(not(target_os = "windows"))]
fn build_hidden_command(program: &str) -> tokio::process::Command {
    tokio::process::Command::new(program)
}

#[tauri::command]
pub async fn pick_export_file_dialog(
    app: AppHandle,
    state: State<'_, AppState>,
    title: String,
    filter_name: String,
    extensions: Vec<String>,
    default_name: String,
) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let ext_refs: Vec<&str> = extensions.iter().map(String::as_str).collect();

    app.dialog()
        .file()
        .set_title(&title)
        .add_filter(&filter_name, &ext_refs)
        .set_file_name(&default_name)
        .save_file(move |picked| {
            let _ = tx.send(picked);
        });

    let picked = rx
        .await
        .map_err(|_| "Export dialog channel closed".to_string())?;

    let Some(file_path) = picked else {
        return Ok(None);
    };

    let mut path_buf: PathBuf = file_path
        .into_path()
        .map_err(|_| "Selected export target is not a local path".to_string())?;

    if path_buf.extension().is_none() {
        if let Some(first_ext) = extensions.first() {
            path_buf.set_extension(first_ext);
        }
    }

    let authorized = state.authorize_save_target(&path_buf)?;
    Ok(Some(authorized.to_string_lossy().to_string()))
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn export_html(
    app: AppHandle,
    doc_path: Option<String>,
    typora_root_url: Option<String>,
    html_body: String,
    title: String,
    theme_css: String,
    output_path: String,
    inline_images: bool,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let doc_ref = doc_path.as_deref().map(Path::new);
        export_html_inner(
            &state,
            doc_ref,
            typora_root_url.as_deref(),
            &html_body,
            &title,
            &theme_css,
            Path::new(&output_path),
            inline_images,
        )
    })
    .await
    .map_err(|e| format!("HTML export task failed: {e}"))?
}

#[tauri::command]
pub async fn inline_export_images(
    app: AppHandle,
    doc_path: Option<String>,
    typora_root_url: Option<String>,
    html_body: String,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let doc_ref = doc_path.as_deref().map(Path::new);
        inline_export_images_inner(&state, doc_ref, typora_root_url.as_deref(), &html_body)
    })
    .await
    .map_err(|e| format!("Inline export images task failed: {e}"))
}

#[tauri::command]
pub async fn export_binary_file(
    app: AppHandle,
    output_path: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || {
        let state = app.state::<AppState>();
        export_binary_file_inner(&state, Path::new(&output_path), &bytes)
    })
    .await
    .map_err(|e| format!("Binary export task failed: {e}"))?
}

#[tauri::command]
pub async fn detect_pandoc(custom_path: Option<String>) -> PandocInfo {
    let program = match resolve_pandoc_binary(custom_path.as_deref()) {
        Ok(p) => p,
        Err(err) => {
            return PandocInfo {
                available: false,
                version: None,
                resolved_path: custom_path.unwrap_or_default(),
                error: Some(err),
            };
        }
    };
    let mut cmd = build_hidden_command(&program);
    cmd.arg("--version");

    match cmd.output().await {
        Ok(output) if output.status.success() => {
            let stdout = String::from_utf8_lossy(&output.stdout);
            let first_line = stdout.lines().next().unwrap_or("pandoc").trim().to_string();
            PandocInfo {
                available: true,
                version: Some(first_line),
                resolved_path: program,
                error: None,
            }
        }
        Ok(output) => {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            PandocInfo {
                available: false,
                version: None,
                resolved_path: program,
                error: Some(if stderr.is_empty() {
                    format!("Pandoc exited with status {}", output.status)
                } else {
                    stderr
                }),
            }
        }
        Err(err) => PandocInfo {
            available: false,
            version: None,
            resolved_path: program,
            error: Some(format!("Pandoc not found: {err}")),
        },
    }
}

#[tauri::command]
pub async fn export_with_pandoc(
    state: State<'_, AppState>,
    input: String,
    output: String,
    format: String,
    pandoc_path: Option<String>,
) -> Result<String, String> {
    let normalized_format = format.trim().to_ascii_lowercase();
    if !matches!(normalized_format.as_str(), "docx" | "epub") {
        return Err(format!("Unsupported Pandoc export format: {format}"));
    }

    let input_path = Path::new(&input);
    let output_path = Path::new(&output);

    if !state.is_path_authorized(input_path) {
        return Err("Access denied: input document is outside authorized scope".to_string());
    }
    if !state.is_save_target_authorized(output_path) {
        return Err("Access denied: export destination is outside authorized scope".to_string());
    }

    let canonical_input = input_path
        .canonicalize()
        .map_err(|e| format!("Failed to resolve input file: {e}"))?;

    let program = resolve_pandoc_binary(pandoc_path.as_deref())?;
    let mut cmd = build_hidden_command(&program);
    cmd.arg(&canonical_input)
        .arg("-o")
        .arg(output_path)
        .arg("--from=gfm+tex_math_dollars+yaml_metadata_block")
        .arg("-t")
        .arg(&normalized_format);

    if let Some(parent) = canonical_input.parent() {
        cmd.arg("--resource-path").arg(parent);
    }

    let res = cmd
        .output()
        .await
        .map_err(|e| format!("Failed to invoke Pandoc ({program}): {e}"))?;

    if !res.status.success() {
        let stderr = String::from_utf8_lossy(&res.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&res.stdout).trim().to_string();
        let details = if !stderr.is_empty() { stderr } else { stdout };
        return Err(format!(
            "Pandoc conversion failed (exit {}): {}",
            res.status, details
        ));
    }

    Ok(output_path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn pick_import_file_dialog(
    app: AppHandle,
    state: State<'_, AppState>,
    title: String,
    filter_name: String,
) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();

    app.dialog()
        .file()
        .set_title(&title)
        .add_filter(&filter_name, IMPORT_EXTENSIONS)
        .pick_file(move |picked| {
            let _ = tx.send(picked);
        });

    let picked = rx
        .await
        .map_err(|_| "Import dialog channel closed".to_string())?;

    let Some(file_path) = picked else {
        return Ok(None);
    };

    let path_buf: PathBuf = file_path
        .into_path()
        .map_err(|_| "Selected import file is not a local path".to_string())?;

    let _ = resolve_import_format(&path_buf)?;
    let authorized = state.authorize_file(&path_buf)?;
    Ok(Some(authorized.to_string_lossy().to_string()))
}

#[tauri::command]
pub async fn import_with_pandoc(
    state: State<'_, AppState>,
    input: String,
    pandoc_path: Option<String>,
) -> Result<ImportPandocResult, String> {
    let input_path = Path::new(&input);
    let (canonical_input, from_format, program) =
        validate_import_request(&state, input_path, pandoc_path.as_deref())?;

    let mut cmd = build_hidden_command(&program);
    cmd.arg(&canonical_input)
        .arg("--from")
        .arg(from_format)
        .arg("--to=gfm")
        .arg("--wrap=none");

    let res = cmd
        .output()
        .await
        .map_err(|e| format!("Failed to invoke Pandoc ({program}): {e}"))?;

    if !res.status.success() {
        let stderr = String::from_utf8_lossy(&res.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&res.stdout).trim().to_string();
        let details = if !stderr.is_empty() { stderr } else { stdout };
        return Err(format!(
            "Pandoc import failed (exit {}): {}",
            res.status, details
        ));
    }

    if res.stdout.len() > MAX_PANDOC_IMPORT_BYTES {
        return Err("Imported document exceeds the 32 MB safety limit".to_string());
    }

    let markdown = String::from_utf8_lossy(&res.stdout).replace("\r\n", "\n");
    let suggested_title = suggested_markdown_title(&canonical_input);

    Ok(ImportPandocResult {
        markdown,
        suggested_title,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn exports_standalone_html_with_inlined_local_images_and_blocks_traversal() {
        let dir = tempdir().expect("create tempdir");
        let assets = dir.path().join("assets");
        fs::create_dir_all(&assets).expect("create assets");
        fs::write(assets.join("dot.png"), b"\x89PNG\r\n\x1a\n").expect("write png");

        let doc = dir.path().join("note.md");
        fs::write(&doc, "# Note").expect("write note");
        let out = dir.path().join("note.html");

        let state = AppState::new();
        // Unauthorized output must fail
        assert!(export_html_inner(
            &state,
            Some(&doc),
            None,
            "<p>Hi</p>",
            "Note",
            "",
            &out,
            true
        )
        .is_err());

        state.authorize_file(&doc).expect("authorize doc");
        state
            .authorize_save_target(&out)
            .expect("authorize html output");

        let body = r#"<p>Hello</p><picture><source media="(prefers-color-scheme: dark)" data-raw-srcset="./assets/dark.svg 1x" srcset="http://taut-img.localhost/tok-1/assets/dark.svg 1x" /><img class="taut-image" data-raw-src="./assets/dot.png#w=50%" src="http://taut-img.localhost/tok-1/assets/dot.png" alt="Demo" /></picture><img data-raw-src="./assets/my%20photo.png" src="http://taut-img.localhost/tok-1/assets/my%20photo.png" /><img src="../secret.png" />"#;
        fs::write(assets.join("my photo.png"), b"\x89PNG\r\n\x1a\n").expect("write spaced png");
        fs::write(
            assets.join("dark.svg"),
            b"<svg xmlns='http://www.w3.org/2000/svg'/>",
        )
        .expect("write dark svg");
        export_html_inner(
            &state,
            Some(&doc),
            None,
            body,
            "Demo <Title>",
            ":root { --taut-bg: #fff; }",
            &out,
            true,
        )
        .expect("export html");

        let html = fs::read_to_string(&out).expect("read exported html");
        assert!(html.contains("<title>Demo &lt;Title&gt;</title>"));
        // Both local images (with data-raw-src BEFORE src, #w=50%, and %20 spaces) MUST be inlined on `src`
        assert_eq!(html.matches(r#"src="data:image/png;base64,"#).count(), 2);
        // `<picture><source data-raw-srcset>` MUST also be inlined on `srcset`
        assert!(html.contains(r#"srcset="data:image/svg+xml;base64,"#));
        assert!(!html.contains("http://taut-img.localhost"));
        assert!(!html.contains("data-raw-src="));
        assert!(!html.contains("data-raw-srcset="));
        // Traversal image must NOT be inlined
        assert!(html.contains(r#"src="../secret.png""#));
    }

    #[test]
    fn pandoc_binary_resolver_allows_only_pandoc_executables() {
        assert_eq!(resolve_pandoc_binary(None).unwrap(), "pandoc");
        assert_eq!(resolve_pandoc_binary(Some("   ")).unwrap(), "pandoc");
        assert!(resolve_pandoc_binary(Some("pandoc")).is_ok());
        assert!(resolve_pandoc_binary(Some("pandoc.exe")).is_ok());
        assert!(resolve_pandoc_binary(Some("/opt/homebrew/bin/pandoc")).is_ok());
        assert!(resolve_pandoc_binary(Some("/usr/local/bin/pandoc")).is_ok());

        let nested_exe = PathBuf::from("custom").join("bin").join("pandoc.exe");
        assert!(resolve_pandoc_binary(nested_exe.to_str()).is_ok());

        #[cfg(target_os = "windows")]
        assert!(resolve_pandoc_binary(Some(r"C:\Program Files\Pandoc\pandoc.exe")).is_ok());

        // Arbitrary non-pandoc executables must be rejected
        assert!(resolve_pandoc_binary(Some("cmd.exe")).is_err());
        assert!(resolve_pandoc_binary(Some("powershell.exe")).is_err());
        assert!(resolve_pandoc_binary(Some("/bin/sh")).is_err());
        assert!(resolve_pandoc_binary(Some("pandoc.bat")).is_err());
    }

    #[test]
    fn escapes_closing_style_tag_in_exported_html() {
        let html = build_standalone_html(
            "Test",
            ":root {} </STYLE><script>alert(1)</script>",
            "<p>Body</p>",
        );
        assert!(!html.to_ascii_lowercase().contains("</style><script>"));
        assert!(html.contains(r"<\/style><script>"));
    }

    #[test]
    fn pandoc_import_format_whitelist_and_authorization_enforced() {
        assert_eq!(
            resolve_import_format(Path::new("notes.docx")).unwrap(),
            "docx"
        );
        assert_eq!(
            resolve_import_format(Path::new("page.HTML")).unwrap(),
            "html"
        );
        assert_eq!(
            resolve_import_format(Path::new("page.htm")).unwrap(),
            "html"
        );
        assert_eq!(
            resolve_import_format(Path::new("book.epub")).unwrap(),
            "epub"
        );
        assert_eq!(resolve_import_format(Path::new("spec.rst")).unwrap(), "rst");
        assert_eq!(
            resolve_import_format(Path::new("paper.tex")).unwrap(),
            "latex"
        );
        assert_eq!(resolve_import_format(Path::new("todo.org")).unwrap(), "org");
        assert_eq!(resolve_import_format(Path::new("memo.rtf")).unwrap(), "rtf");
        assert_eq!(resolve_import_format(Path::new("doc.odt")).unwrap(), "odt");

        assert!(resolve_import_format(Path::new("script.sh")).is_err());
        assert!(resolve_import_format(Path::new("binary.exe")).is_err());
        assert!(resolve_import_format(Path::new("no_extension")).is_err());
        assert_eq!(
            suggested_markdown_title(Path::new("Quarterly Report.docx")),
            "Quarterly Report.md"
        );

        let dir = tempdir().expect("create tempdir");
        let docx = dir.path().join("sample.docx");
        fs::write(&docx, b"PK\x03\x04").expect("write dummy docx");
        let disallowed = dir.path().join("evil.sh");
        fs::write(&disallowed, b"echo hi").expect("write dummy sh");

        let state = AppState::new();
        // Unauthorized path must be rejected
        assert!(validate_import_request(&state, &docx, None).is_err());

        state.authorize_file(&docx).expect("authorize docx");
        state.authorize_file(&disallowed).expect("authorize sh");

        // Authorized valid format + default pandoc passes
        let (_, fmt, prog) = validate_import_request(&state, &docx, None).expect("valid import");
        assert_eq!(fmt, "docx");
        assert_eq!(prog, "pandoc");

        // Unsupported file extension rejected even when authorized
        assert!(validate_import_request(&state, &disallowed, None).is_err());

        // Non-pandoc binary rejected even when file is authorized
        assert!(validate_import_request(&state, &docx, Some("powershell.exe")).is_err());
    }

    #[test]
    fn exports_authorized_png_and_svg_atomically_and_rejects_disallowed_targets() {
        let dir = tempdir().expect("create tempdir");
        let png_out = dir.path().join("snapshot.png");
        let svg_out = dir.path().join("diagram.svg");
        let bad_ext = dir.path().join("payload.exe");

        let state = AppState::new();
        let png_bytes = b"\x89PNG\r\n\x1a\nfake-png";
        let svg_bytes = b"<svg xmlns='http://www.w3.org/2000/svg'></svg>";

        // Unauthorized target must be rejected
        assert!(export_binary_file_inner(&state, &png_out, png_bytes).is_err());

        state
            .authorize_save_target(&png_out)
            .expect("authorize png");
        state
            .authorize_save_target(&svg_out)
            .expect("authorize svg");
        state
            .authorize_save_target(&bad_ext)
            .expect("authorize exe");

        // Disallowed extension & empty bytes rejected even when path is authorized
        assert!(export_binary_file_inner(&state, &bad_ext, b"MZ").is_err());
        assert!(export_binary_file_inner(&state, &png_out, b"").is_err());

        // Authorized PNG & SVG writes succeed atomically
        export_binary_file_inner(&state, &png_out, png_bytes).expect("export png");
        export_binary_file_inner(&state, &svg_out, svg_bytes).expect("export svg");
        assert_eq!(fs::read(&png_out).expect("read png"), png_bytes);
        assert_eq!(fs::read(&svg_out).expect("read svg"), svg_bytes);

        // Overwriting an already-authorized target succeeds cleanly
        let updated_png = b"\x89PNG\r\n\x1a\nupdated-png";
        export_binary_file_inner(&state, &png_out, updated_png).expect("overwrite png");
        assert_eq!(fs::read(&png_out).expect("read updated png"), updated_png);
    }

    #[test]
    fn inlines_local_images_only_for_authorized_documents() {
        let dir = tempdir().expect("create tempdir");
        let assets = dir.path().join("assets");
        fs::create_dir_all(&assets).expect("create assets");
        fs::write(assets.join("pic.png"), b"\x89PNG\r\n\x1a\n").expect("write png");
        let doc = dir.path().join("post.md");
        fs::write(&doc, "# Post").expect("write doc");

        let html = r#"<img data-raw-src="./assets/pic.png" src="http://taut-img.localhost/tok-1/assets/pic.png" />"#;
        let state = AppState::new();

        // Unauthorized document must NOT read local images
        let unauth = inline_export_images_inner(&state, Some(&doc), None, html);
        assert!(!unauth.contains("data:image/png;base64,"));

        state.authorize_file(&doc).expect("authorize doc");
        let auth = inline_export_images_inner(&state, Some(&doc), None, html);
        assert!(auth.contains("data:image/png;base64,"));
    }

    #[test]
    fn inlines_typora_root_url_images_in_html_and_png_export_while_blocking_escapes() {
        let outer = tempdir().expect("create outer tempdir");
        let blog = outer.path().join("blog");
        let posts = blog.join("posts");
        let local_assets = posts.join("assets");
        let public_imgs = blog.join("public").join("images");
        let secret = outer.path().join("secret");

        fs::create_dir_all(&local_assets).expect("create local assets");
        fs::create_dir_all(&public_imgs).expect("create public images");
        fs::create_dir_all(&secret).expect("create secret");

        let post = posts.join("hello.md");
        fs::write(&post, "---\ntypora-root-url: ../public\n---\n# Post\n").expect("write post");
        fs::write(local_assets.join("local.png"), b"\x89PNG\r\n\x1a\nlocal")
            .expect("write local png");
        fs::write(public_imgs.join("arch.png"), b"\x89PNG\r\n\x1a\narch").expect("write arch png");
        fs::write(secret.join("leak.png"), b"\x89PNG\r\n\x1a\nleak").expect("write leak png");

        let html = concat!(
            r#"<img data-raw-src="/images/arch.png#w=60%" src="http://taut-img.localhost/tok-root/images/arch.png" />"#,
            r#"<img data-raw-src="./assets/local.png" src="http://taut-img.localhost/tok-doc/assets/local.png" />"#,
            r#"<img data-raw-src="/../secret/leak.png" src="/../secret/leak.png" />"#,
        );

        let state = AppState::new();
        state.authorize_root(&blog).expect("authorize blog");
        let out_html = blog.join("hello.html");
        state
            .authorize_save_target(&out_html)
            .expect("authorize html out");

        // Inline helper (used by PNG long image) resolves BOTH `/images/arch.png` and `./assets/local.png`
        let inlined = inline_export_images_inner(&state, Some(&post), Some("../public"), html);
        assert_eq!(inlined.matches("data:image/png;base64,").count(), 2);
        assert!(!inlined.contains("http://taut-img.localhost"));
        // Traversal inside root-relative path MUST NOT be inlined
        assert!(inlined.contains(r#"data-raw-src="/../secret/leak.png""#));

        // Standalone HTML export also inlines both images cleanly
        export_html_inner(
            &state,
            Some(&post),
            Some("../public"),
            html,
            "Blog Post",
            "",
            &out_html,
            true,
        )
        .expect("export html with typora-root-url");
        let exported = fs::read_to_string(&out_html).expect("read exported html");
        assert_eq!(exported.matches("data:image/png;base64,").count(), 2);

        // Escaping workspace via `typora-root-url: ../../secret` MUST NOT inline secret image
        let escaped = inline_export_images_inner(
            &state,
            Some(&post),
            Some("../../secret"),
            r#"<img data-raw-src="/leak.png" src="/leak.png" />"#,
        );
        assert!(!escaped.contains("data:image/png;base64,"));
    }
}
