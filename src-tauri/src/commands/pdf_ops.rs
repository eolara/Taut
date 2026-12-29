use serde::Deserialize;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{State, WebviewWindow};

use crate::state::AppState;

#[cfg(target_os = "macos")]
use crate::commands::fs_ops::atomic_write_bytes;

#[cfg(any(target_os = "windows", target_os = "linux", test))]
use std::fs;
#[cfg(any(target_os = "windows", target_os = "linux", test))]
use std::path::Path;
#[cfg(any(target_os = "windows", target_os = "linux", test))]
use std::time::{SystemTime, UNIX_EPOCH};

const MM_PER_INCH: f64 = 25.4;
const PDF_EXPORT_TIMEOUT_SECS: u64 = 30;
const MAX_HEADER_TITLE_CHARS: usize = 120;

static PDF_EXPORT_IN_PROGRESS: AtomicBool = AtomicBool::new(false);

struct PdfExportGuard;

impl PdfExportGuard {
    fn acquire() -> Result<Self, String> {
        PDF_EXPORT_IN_PROGRESS
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map(|_| Self)
            .map_err(|_| "Another PDF export is already in progress".to_string())
    }
}

impl Drop for PdfExportGuard {
    fn drop(&mut self) {
        PDF_EXPORT_IN_PROGRESS.store(false, Ordering::Release);
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PdfPaperSize {
    A4,
    Letter,
    Legal,
}

impl PdfPaperSize {
    pub fn dimensions_mm(self) -> (f64, f64) {
        match self {
            Self::A4 => (210.0, 297.0),
            Self::Letter => (215.9, 279.4),
            Self::Legal => (215.9, 355.6),
        }
    }

    pub fn dimensions_inches(self) -> (f64, f64) {
        let (w_mm, h_mm) = self.dimensions_mm();
        (w_mm / MM_PER_INCH, h_mm / MM_PER_INCH)
    }

    pub fn pwg_name(self) -> &'static str {
        match self {
            Self::A4 => "iso_a4",
            Self::Letter => "na_letter",
            Self::Legal => "na_legal",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PdfOrientation {
    Portrait,
    Landscape,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PdfMarginPreset {
    Default,
    Compact,
    Wide,
    None,
}

impl PdfMarginPreset {
    /// Returns `(top_mm, right_mm, bottom_mm, left_mm)`.
    pub fn margins_mm(self) -> (f64, f64, f64, f64) {
        match self {
            Self::Default => (18.0, 16.0, 18.0, 16.0),
            Self::Compact => (12.0, 10.0, 12.0, 10.0),
            Self::Wide => (25.4, 25.4, 25.4, 25.4),
            Self::None => (0.0, 0.0, 0.0, 0.0),
        }
    }

    /// Returns `(top_in, right_in, bottom_in, left_in)`.
    pub fn margins_inches(self) -> (f64, f64, f64, f64) {
        let (top, right, bottom, left) = self.margins_mm();
        (
            top / MM_PER_INCH,
            right / MM_PER_INCH,
            bottom / MM_PER_INCH,
            left / MM_PER_INCH,
        )
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfOutlineItem {
    pub title: String,
    pub level: u8,
    pub page_index: u32,
    #[serde(default)]
    pub y_ratio: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfExportOptions {
    pub output_path: String,
    pub paper_size: PdfPaperSize,
    pub orientation: PdfOrientation,
    pub margin_preset: PdfMarginPreset,
    pub print_background: bool,
    pub show_header_footer: bool,
    pub header_title: Option<String>,
    #[serde(default)]
    pub use_css_header_footer: bool,
    #[serde(default)]
    pub include_bookmarks: bool,
    #[serde(default)]
    pub outline_items: Vec<PdfOutlineItem>,
}

#[derive(Debug, Clone)]
pub struct ResolvedPdfGeometry {
    pub width_inches: f64,
    pub height_inches: f64,
    pub margins_mm: (f64, f64, f64, f64),
    pub margins_inches: (f64, f64, f64, f64),
    pub pwg_paper_name: &'static str,
    pub is_landscape: bool,
    pub print_background: bool,
    pub show_header_footer: bool,
    pub use_css_header_footer: bool,
    pub header_title: String,
    pub include_bookmarks: bool,
    pub outline_items: Vec<PdfOutlineItem>,
}

const MAX_OUTLINE_ITEMS: usize = 500;
const MAX_OUTLINE_TITLE_CHARS: usize = 200;

impl PdfExportOptions {
    pub fn resolve_geometry(&self) -> ResolvedPdfGeometry {
        let (width_inches, height_inches) = self.paper_size.dimensions_inches();
        let header_title = sanitize_header_title(self.header_title.as_deref());
        let outline_items = if self.include_bookmarks {
            self.outline_items
                .iter()
                .filter_map(|item| {
                    let title = sanitize_outline_title(&item.title);
                    if title.is_empty() {
                        return None;
                    }
                    Some(PdfOutlineItem {
                        title,
                        level: item.level.clamp(1, 6),
                        page_index: item.page_index,
                        y_ratio: if item.y_ratio.is_finite() {
                            item.y_ratio.clamp(0.0, 0.98)
                        } else {
                            0.0
                        },
                    })
                })
                .take(MAX_OUTLINE_ITEMS)
                .collect()
        } else {
            Vec::new()
        };
        ResolvedPdfGeometry {
            width_inches,
            height_inches,
            margins_mm: self.margin_preset.margins_mm(),
            margins_inches: self.margin_preset.margins_inches(),
            pwg_paper_name: self.paper_size.pwg_name(),
            is_landscape: matches!(self.orientation, PdfOrientation::Landscape),
            print_background: self.print_background,
            show_header_footer: self.show_header_footer,
            use_css_header_footer: self.use_css_header_footer,
            header_title,
            include_bookmarks: self.include_bookmarks,
            outline_items,
        }
    }
}

impl ResolvedPdfGeometry {
    pub fn validate(&self) -> Result<(), String> {
        if !self.width_inches.is_finite()
            || self.width_inches <= 0.0
            || !self.height_inches.is_finite()
            || self.height_inches <= 0.0
        {
            return Err("Invalid PDF paper dimensions".to_string());
        }
        let (t_mm, r_mm, b_mm, l_mm) = self.margins_mm;
        let (t_in, r_in, b_in, l_in) = self.margins_inches;
        if [t_mm, r_mm, b_mm, l_mm, t_in, r_in, b_in, l_in]
            .iter()
            .any(|v| !v.is_finite() || *v < 0.0)
        {
            return Err("Invalid PDF margin dimensions".to_string());
        }
        if self.pwg_paper_name.is_empty() {
            return Err("Invalid PDF paper identifier".to_string());
        }
        if self.header_title.chars().count() > MAX_HEADER_TITLE_CHARS {
            return Err("PDF header title exceeds maximum length".to_string());
        }
        // Touch orientation & flag fields uniformly across all platform targets.
        let _flags = (
            self.is_landscape,
            self.print_background,
            self.show_header_footer,
            self.use_css_header_footer,
            self.include_bookmarks,
            self.outline_items.len(),
        );
        Ok(())
    }
}

pub fn sanitize_header_title(raw: Option<&str>) -> String {
    let cleaned: String = raw
        .unwrap_or("")
        .chars()
        .map(|ch| if ch.is_control() { ' ' } else { ch })
        .collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    collapsed.chars().take(MAX_HEADER_TITLE_CHARS).collect()
}

fn sanitize_outline_title(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|ch| if ch.is_control() { ' ' } else { ch })
        .collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    collapsed.chars().take(MAX_OUTLINE_TITLE_CHARS).collect()
}

/// Encodes text as a PDF 1.7 text string (raw ASCII if pure ASCII, otherwise UTF-16BE with BOM)
/// so CJK / Unicode bookmarks and document titles render accurately in all PDF viewers.
pub fn encode_pdf_text_string(text: &str) -> Vec<u8> {
    if text.is_ascii() {
        return text.as_bytes().to_vec();
    }
    let mut bytes = Vec::with_capacity(2 + text.len() * 2);
    bytes.push(0xFE);
    bytes.push(0xFF);
    for unit in text.encode_utf16() {
        bytes.extend_from_slice(&unit.to_be_bytes());
    }
    bytes
}

struct OutlineTreeNode {
    item: PdfOutlineItem,
    children: Vec<usize>,
}

fn build_outline_hierarchy(items: &[PdfOutlineItem]) -> (Vec<usize>, Vec<OutlineTreeNode>) {
    let mut nodes: Vec<OutlineTreeNode> = Vec::with_capacity(items.len());
    let mut roots: Vec<usize> = Vec::new();
    let mut stack: Vec<(usize, u8)> = Vec::new();

    for item in items {
        let idx = nodes.len();
        let level = item.level.clamp(1, 6);
        nodes.push(OutlineTreeNode {
            item: item.clone(),
            children: Vec::new(),
        });

        while let Some(&(_, top_level)) = stack.last() {
            if top_level >= level {
                stack.pop();
            } else {
                break;
            }
        }

        if let Some(&(parent_idx, _)) = stack.last() {
            nodes[parent_idx].children.push(idx);
        } else {
            roots.push(idx);
        }
        stack.push((idx, level));
    }

    (roots, nodes)
}

fn count_visible_descendants(node_idx: usize, nodes: &[OutlineTreeNode]) -> i64 {
    let mut total = 0i64;
    for &child in &nodes[node_idx].children {
        total += 1 + count_visible_descendants(child, nodes);
    }
    total
}

fn resolve_page_height_pt(doc: &lopdf::Document, page_id: lopdf::ObjectId) -> f64 {
    let extract_height = |dict: &lopdf::Dictionary| -> Option<f64> {
        let media_box = dict.get(b"MediaBox").ok()?;
        let arr = match media_box {
            lopdf::Object::Array(a) => a,
            lopdf::Object::Reference(r) => doc.get_object(*r).ok()?.as_array().ok()?,
            _ => return None,
        };
        if arr.len() < 4 {
            return None;
        }
        let to_f64 = |obj: &lopdf::Object| -> Option<f64> {
            match obj {
                lopdf::Object::Integer(n) => Some(*n as f64),
                lopdf::Object::Real(n) => Some(f64::from(*n)),
                _ => None,
            }
        };
        let y0 = to_f64(&arr[1])?;
        let y1 = to_f64(&arr[3])?;
        let h = (y1 - y0).abs();
        if h.is_finite() && h > 10.0 {
            Some(h)
        } else {
            None
        }
    };

    if let Ok(page_dict) = doc.get_dictionary(page_id) {
        if let Some(h) = extract_height(page_dict) {
            return h;
        }
        if let Ok(lopdf::Object::Reference(parent_id)) = page_dict.get(b"Parent") {
            if let Ok(parent_dict) = doc.get_dictionary(*parent_id) {
                if let Some(h) = extract_height(parent_dict) {
                    return h;
                }
            }
        }
    }
    841.89
}

/// Injects standard PDF `/Outlines` bookmarks (nested hierarchy with UTF-16BE Unicode titles)
/// and `/Info` metadata (`/Title`, `/Creator`) into an existing PDF byte buffer.
pub fn inject_pdf_outline_and_metadata_bytes(
    pdf_bytes: &[u8],
    doc_title: &str,
    items: &[PdfOutlineItem],
) -> Result<Vec<u8>, String> {
    use lopdf::{Dictionary, Document, Object, ObjectId, StringFormat};

    if doc_title.is_empty() && items.is_empty() {
        return Ok(pdf_bytes.to_vec());
    }

    let mut doc =
        Document::load_mem(pdf_bytes).map_err(|e| format!("Failed to parse generated PDF: {e}"))?;

    let info_id: ObjectId = match doc.trailer.get(b"Info") {
        Ok(Object::Reference(existing_id)) => *existing_id,
        _ => {
            let id = doc.add_object(Dictionary::new());
            doc.trailer.set("Info", Object::Reference(id));
            id
        }
    };
    if let Ok(info_dict) = doc.get_dictionary_mut(info_id) {
        if !doc_title.is_empty() {
            info_dict.set(
                "Title",
                Object::String(encode_pdf_text_string(doc_title), StringFormat::Literal),
            );
        }
        info_dict.set(
            "Creator",
            Object::String(b"Taut".to_vec(), StringFormat::Literal),
        );
    }

    if !items.is_empty() {
        let pages_map = doc.get_pages();
        let page_ids: Vec<ObjectId> = pages_map.values().copied().collect();
        if !page_ids.is_empty() {
            let (roots, nodes) = build_outline_hierarchy(items);
            if let (Some(&first_root), Some(&last_root)) = (roots.first(), roots.last()) {
                let outlines_root_id = doc.new_object_id();
                let node_obj_ids: Vec<ObjectId> =
                    (0..nodes.len()).map(|_| doc.new_object_id()).collect();

                let mut parent_ids: Vec<ObjectId> = vec![outlines_root_id; nodes.len()];
                let mut prev_ids: Vec<Option<ObjectId>> = vec![None; nodes.len()];
                let mut next_ids: Vec<Option<ObjectId>> = vec![None; nodes.len()];

                for (pos, &node_idx) in roots.iter().enumerate() {
                    parent_ids[node_idx] = outlines_root_id;
                    if pos > 0 {
                        prev_ids[node_idx] = Some(node_obj_ids[roots[pos - 1]]);
                    }
                    if pos + 1 < roots.len() {
                        next_ids[node_idx] = Some(node_obj_ids[roots[pos + 1]]);
                    }
                }
                for (parent_idx, node) in nodes.iter().enumerate() {
                    let parent_oid = node_obj_ids[parent_idx];
                    for (pos, &child_idx) in node.children.iter().enumerate() {
                        parent_ids[child_idx] = parent_oid;
                        if pos > 0 {
                            prev_ids[child_idx] = Some(node_obj_ids[node.children[pos - 1]]);
                        }
                        if pos + 1 < node.children.len() {
                            next_ids[child_idx] = Some(node_obj_ids[node.children[pos + 1]]);
                        }
                    }
                }

                let page_heights: Vec<f64> = page_ids
                    .iter()
                    .map(|&pid| resolve_page_height_pt(&doc, pid))
                    .collect();

                for (idx, node) in nodes.iter().enumerate() {
                    let clamped_page = (node.item.page_index as usize).min(page_ids.len() - 1);
                    let page_id = page_ids[clamped_page];
                    let page_height = page_heights[clamped_page];
                    let dest_y = (page_height * (1.0 - node.item.y_ratio.clamp(0.0, 0.95))) as f32;

                    let mut dict = Dictionary::new();
                    dict.set(
                        "Title",
                        Object::String(
                            encode_pdf_text_string(&node.item.title),
                            StringFormat::Literal,
                        ),
                    );
                    dict.set("Parent", Object::Reference(parent_ids[idx]));
                    if let Some(prev) = prev_ids[idx] {
                        dict.set("Prev", Object::Reference(prev));
                    }
                    if let Some(next) = next_ids[idx] {
                        dict.set("Next", Object::Reference(next));
                    }
                    if let (Some(&first_child), Some(&last_child)) =
                        (node.children.first(), node.children.last())
                    {
                        dict.set("First", Object::Reference(node_obj_ids[first_child]));
                        dict.set("Last", Object::Reference(node_obj_ids[last_child]));
                        dict.set(
                            "Count",
                            Object::Integer(count_visible_descendants(idx, &nodes)),
                        );
                    }
                    dict.set(
                        "Dest",
                        Object::Array(vec![
                            Object::Reference(page_id),
                            Object::Name(b"XYZ".to_vec()),
                            Object::Null,
                            Object::Real(dest_y),
                            Object::Null,
                        ]),
                    );
                    doc.objects
                        .insert(node_obj_ids[idx], Object::Dictionary(dict));
                }

                let mut root_dict = Dictionary::new();
                root_dict.set("Type", Object::Name(b"Outlines".to_vec()));
                root_dict.set("First", Object::Reference(node_obj_ids[first_root]));
                root_dict.set("Last", Object::Reference(node_obj_ids[last_root]));
                root_dict.set("Count", Object::Integer(nodes.len() as i64));
                doc.objects
                    .insert(outlines_root_id, Object::Dictionary(root_dict));

                if let Ok(catalog) = doc.catalog_mut() {
                    catalog.set("Outlines", Object::Reference(outlines_root_id));
                    catalog.set("PageMode", Object::Name(b"UseOutlines".to_vec()));
                }
            }
        }
    }

    let mut out = Vec::with_capacity(pdf_bytes.len() + 4096);
    doc.save_to(&mut out)
        .map_err(|e| format!("Failed to serialize post-processed PDF: {e}"))?;
    Ok(out)
}

#[cfg(any(target_os = "windows", target_os = "linux", test))]
fn post_process_pdf_file_best_effort(path: &Path, geometry: &ResolvedPdfGeometry) {
    if geometry.header_title.is_empty() && geometry.outline_items.is_empty() {
        return;
    }
    let Ok(bytes) = fs::read(path) else {
        return;
    };
    match inject_pdf_outline_and_metadata_bytes(
        &bytes,
        &geometry.header_title,
        &geometry.outline_items,
    ) {
        Ok(updated) if !updated.is_empty() => {
            if let Err(err) = fs::write(path, updated) {
                eprintln!("[taut] PDF bookmark post-process write skipped: {err}");
            }
        }
        Ok(_) => {}
        Err(err) => {
            eprintln!("[taut] PDF bookmark post-process skipped: {err}");
        }
    }
}

fn validate_pdf_output_path(state: &AppState, raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("PDF output path cannot be empty".to_string());
    }
    let path = PathBuf::from(trimmed);
    let is_pdf = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|ext| ext.eq_ignore_ascii_case("pdf"))
        .unwrap_or(false);
    if !is_pdf {
        return Err("PDF output file must use the .pdf extension".to_string());
    }
    if !state.is_save_target_authorized(&path) {
        return Err("Access denied: PDF output path is outside authorized scope".to_string());
    }
    if path.exists() {
        if let Ok(meta) = std::fs::metadata(&path) {
            if meta.permissions().readonly() {
                return Err(format!(
                    "Cannot overwrite read-only file: {}",
                    path.display()
                ));
            }
        }
    }
    Ok(path)
}

#[cfg(any(target_os = "windows", target_os = "linux", test))]
fn build_temp_pdf_path(target: &Path) -> Result<PathBuf, String> {
    let parent = target
        .parent()
        .ok_or_else(|| "PDF output path has no parent directory".to_string())?;
    if !parent.exists() {
        return Err(format!(
            "Target directory does not exist: {}",
            parent.display()
        ));
    }
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id();
    Ok(parent.join(format!(".taut-pdf-{pid}-{nanos}.tmp.pdf")))
}

#[cfg(target_os = "windows")]
fn atomic_replace_file(tmp: &Path, target: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    const MOVEFILE_REPLACE_EXISTING: u32 = 0x1;
    const MOVEFILE_WRITE_THROUGH: u32 = 0x8;
    extern "system" {
        fn MoveFileExW(
            lp_existing_file_name: *const u16,
            lp_new_file_name: *const u16,
            dw_flags: u32,
        ) -> i32;
    }

    let src: Vec<u16> = tmp
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let dst: Vec<u16> = target
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    // SAFETY: `src` and `dst` are valid NUL-terminated UTF-16 paths alive for the duration of the call.
    let ok = unsafe {
        MoveFileExW(
            src.as_ptr(),
            dst.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    };
    if ok != 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(all(not(target_os = "windows"), any(target_os = "linux", test)))]
fn atomic_replace_file(tmp: &Path, target: &Path) -> std::io::Result<()> {
    fs::rename(tmp, target)
}

#[cfg(any(target_os = "windows", target_os = "linux", test))]
fn commit_temp_pdf(tmp: &Path, target: &Path) -> Result<(), String> {
    if !tmp.is_file() {
        return Err("PDF renderer did not produce an output file".to_string());
    }
    let meta = fs::metadata(tmp).map_err(|e| format!("Failed to inspect generated PDF: {e}"))?;
    if meta.len() == 0 {
        let _ = fs::remove_file(tmp);
        return Err("Generated PDF file was empty".to_string());
    }

    if target.exists() {
        if let Ok(target_meta) = fs::metadata(target) {
            if target_meta.permissions().readonly() {
                let _ = fs::remove_file(tmp);
                return Err(format!(
                    "Cannot overwrite read-only file: {}",
                    target.display()
                ));
            }
        }
    }

    let mut last_err: Option<std::io::Error> = None;
    for attempt in 0..4u32 {
        match atomic_replace_file(tmp, target) {
            Ok(()) => return Ok(()),
            Err(err) => {
                last_err = Some(err);
                if attempt < 3 {
                    std::thread::sleep(Duration::from_millis(45 * u64::from(attempt + 1)));
                }
            }
        }
    }

    let _ = fs::remove_file(tmp);
    Err(format!(
        "Failed to finalize PDF file at {}: {}",
        target.display(),
        last_err
            .map(|e| e.to_string())
            .unwrap_or_else(|| "unknown I/O error".to_string())
    ))
}

#[cfg(any(target_os = "linux", test))]
fn path_to_file_uri(path: &Path) -> String {
    use percent_encoding::{utf8_percent_encode, AsciiSet, CONTROLS};

    // Keep POSIX path separators and unreserved URI characters intact; percent-encode spaces/Unicode.
    const PATH_ENCODE_SET: &AsciiSet = &CONTROLS
        .add(b' ')
        .add(b'"')
        .add(b'#')
        .add(b'%')
        .add(b'<')
        .add(b'>')
        .add(b'?')
        .add(b'`')
        .add(b'{')
        .add(b'}')
        .add(b'[')
        .add(b']')
        .add(b'^')
        .add(b'|');

    let raw = path.to_string_lossy().replace('\\', "/");
    let encoded = utf8_percent_encode(&raw, PATH_ENCODE_SET).to_string();
    if encoded.starts_with('/') {
        format!("file://{encoded}")
    } else {
        format!("file:///{encoded}")
    }
}

#[cfg(target_os = "windows")]
async fn render_native_pdf_platform(
    window: WebviewWindow,
    target_path: PathBuf,
    geometry: ResolvedPdfGeometry,
) -> Result<(), String> {
    use std::sync::Mutex;
    use tokio::sync::oneshot;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Environment6, ICoreWebView2_7, COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE,
        COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT,
    };
    use webview2_com::PrintToPdfCompletedHandler;
    use windows_core::{Interface, HSTRING};

    let tmp_path = build_temp_pdf_path(&target_path)?;
    let tmp_for_webview = tmp_path.clone();
    let geometry_for_post = geometry.clone();
    let (tx, rx) = oneshot::channel::<Result<(), String>>();
    let tx_slot = std::sync::Arc::new(Mutex::new(Some(tx)));
    let tx_dispatch = tx_slot.clone();

    let schedule_res = window.with_webview(move |wv| {
        let invoke_result: Result<(), String> = (|| unsafe {
            let core_webview = wv
                .controller()
                .CoreWebView2()
                .map_err(|e| format!("Failed to access WebView2 instance: {e}"))?;
            let webview7: ICoreWebView2_7 = core_webview
                .cast()
                .map_err(|e| format!("WebView2 runtime does not support PrintToPdf: {e}"))?;
            let env6: ICoreWebView2Environment6 = wv
                .environment()
                .cast()
                .map_err(|e| format!("WebView2 runtime does not support PrintSettings: {e}"))?;

            let settings = env6
                .CreatePrintSettings()
                .map_err(|e| format!("Failed to create WebView2 print settings: {e}"))?;

            let orientation = if geometry.is_landscape {
                COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE
            } else {
                COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT
            };
            settings
                .SetOrientation(orientation)
                .map_err(|e| format!("Failed to set PDF orientation: {e}"))?;
            settings
                .SetPageWidth(geometry.width_inches)
                .map_err(|e| format!("Failed to set PDF page width: {e}"))?;
            settings
                .SetPageHeight(geometry.height_inches)
                .map_err(|e| format!("Failed to set PDF page height: {e}"))?;

            let (top_in, right_in, bottom_in, left_in) = geometry.margins_inches;
            settings
                .SetMarginTop(top_in)
                .map_err(|e| format!("Failed to set top margin: {e}"))?;
            settings
                .SetMarginRight(right_in)
                .map_err(|e| format!("Failed to set right margin: {e}"))?;
            settings
                .SetMarginBottom(bottom_in)
                .map_err(|e| format!("Failed to set bottom margin: {e}"))?;
            settings
                .SetMarginLeft(left_in)
                .map_err(|e| format!("Failed to set left margin: {e}"))?;
            settings
                .SetShouldPrintBackgrounds(geometry.print_background)
                .map_err(|e| format!("Failed to set PDF background printing: {e}"))?;
            let native_hf = geometry.show_header_footer && !geometry.use_css_header_footer;
            settings
                .SetShouldPrintHeaderAndFooter(native_hf)
                .map_err(|e| format!("Failed to set PDF header/footer option: {e}"))?;

            if native_hf {
                let title_h = HSTRING::from(geometry.header_title.as_str());
                let empty_footer = HSTRING::from("");
                let _ = settings.SetHeaderTitle(&title_h);
                let _ = settings.SetFooterUri(&empty_footer);
            }

            let tx_cb = tx_dispatch.clone();
            let handler = PrintToPdfCompletedHandler::create(Box::new(move |hr, is_successful| {
                let outcome = match hr {
                    Ok(()) if is_successful => Ok(()),
                    Ok(()) => Err("WebView2 reported PDF export failure".to_string()),
                    Err(err) => Err(format!("WebView2 PrintToPdf failed: {err}")),
                };
                if let Some(sender) = crate::sync_ext::lock_or_recover(&tx_cb).take() {
                    let _ = sender.send(outcome);
                }
                Ok(())
            }));

            let tmp_h = HSTRING::from(tmp_for_webview.as_os_str());
            webview7
                .PrintToPdf(&tmp_h, &settings, &handler)
                .map_err(|e| format!("Failed to invoke WebView2 PrintToPdf: {e}"))?;

            Ok(())
        })();

        if let Err(err) = invoke_result {
            if let Some(sender) = crate::sync_ext::lock_or_recover(&tx_dispatch).take() {
                let _ = sender.send(Err(err));
            }
        }
    });

    if let Err(err) = schedule_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Failed to schedule WebView2 PDF export: {err}"));
    }

    let render_outcome = tokio::time::timeout(Duration::from_secs(PDF_EXPORT_TIMEOUT_SECS), rx)
        .await
        .map_err(|_| "Timed out waiting for native PDF export".to_string())
        .and_then(|res| {
            res.map_err(|_| "PDF export channel closed unexpectedly".to_string())
                .and_then(|inner| inner)
        });

    if let Err(err) = render_outcome {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    tokio::task::spawn_blocking(move || {
        post_process_pdf_file_best_effort(&tmp_path, &geometry_for_post);
        commit_temp_pdf(&tmp_path, &target_path)
    })
    .await
    .map_err(|e| format!("PDF finalization task failed: {e}"))?
}

#[cfg(target_os = "macos")]
async fn render_native_pdf_platform(
    window: WebviewWindow,
    target_path: PathBuf,
    geometry: ResolvedPdfGeometry,
) -> Result<(), String> {
    use block2::RcBlock;
    use objc2_foundation::{NSData, NSError};
    use objc2_web_kit::WKWebView;
    use std::sync::Mutex;
    use tokio::sync::oneshot;

    let (tx, rx) = oneshot::channel::<Result<Vec<u8>, String>>();
    let tx_slot = std::sync::Arc::new(Mutex::new(Some(tx)));
    let tx_dispatch = tx_slot.clone();

    let schedule_res = window.with_webview(move |wv| {
        let tx_cb = tx_dispatch.clone();
        let block = RcBlock::new(move |data: *mut NSData, error: *mut NSError| {
            let outcome = unsafe {
                if !error.is_null() {
                    let desc = (&*error).localizedDescription().to_string();
                    Err(format!("WKWebView PDF export failed: {desc}"))
                } else if !data.is_null() {
                    Ok((&*data).to_vec())
                } else {
                    Err("WKWebView returned empty PDF data".to_string())
                }
            };
            if let Some(sender) = crate::sync_ext::lock_or_recover(&tx_cb).take() {
                let _ = sender.send(outcome);
            }
        });

        unsafe {
            let wk_webview: &WKWebView = &*wv.inner().cast();
            wk_webview.createPDFWithConfiguration_completionHandler(None, &block);
        }
    });

    if let Err(err) = schedule_res {
        return Err(format!("Failed to schedule macOS PDF export: {err}"));
    }

    let bytes = tokio::time::timeout(Duration::from_secs(PDF_EXPORT_TIMEOUT_SECS), rx)
        .await
        .map_err(|_| "Timed out waiting for macOS PDF export".to_string())
        .and_then(|res| {
            res.map_err(|_| "PDF export channel closed unexpectedly".to_string())
                .and_then(|inner| inner)
        })?;

    if bytes.is_empty() {
        return Err("Generated PDF file was empty".to_string());
    }

    tokio::task::spawn_blocking(move || {
        let final_bytes = if !geometry.header_title.is_empty() || !geometry.outline_items.is_empty()
        {
            inject_pdf_outline_and_metadata_bytes(
                &bytes,
                &geometry.header_title,
                &geometry.outline_items,
            )
            .unwrap_or(bytes)
        } else {
            bytes
        };
        atomic_write_bytes(&target_path, &final_bytes)
    })
    .await
    .map_err(|e| format!("PDF save task failed: {e}"))?
}

#[cfg(target_os = "linux")]
async fn render_native_pdf_platform(
    window: WebviewWindow,
    target_path: PathBuf,
    geometry: ResolvedPdfGeometry,
) -> Result<(), String> {
    use std::sync::{Arc, Mutex};
    use tokio::sync::oneshot;
    use webkit2gtk::{PrintOperation, PrintOperationExt};

    let tmp_path = build_temp_pdf_path(&target_path)?;
    let tmp_uri = path_to_file_uri(&tmp_path);
    let geometry_for_post = geometry.clone();
    let (tx, rx) = oneshot::channel::<Result<(), String>>();
    let tx_slot = Arc::new(Mutex::new(Some(tx)));

    let tx_dispatch = tx_slot.clone();
    let schedule_res = window.with_webview(move |wv| {
        let wk_webview = wv.inner();
        let print_op = PrintOperation::new(&wk_webview);

        let page_setup = gtk::PageSetup::new();
        let paper_size = gtk::PaperSize::new(Some(geometry.pwg_paper_name));
        page_setup.set_paper_size(&paper_size);
        page_setup.set_orientation(if geometry.is_landscape {
            gtk::PageOrientation::Landscape
        } else {
            gtk::PageOrientation::Portrait
        });
        let (top_mm, right_mm, bottom_mm, left_mm) = geometry.margins_mm;
        page_setup.set_top_margin(top_mm, gtk::Unit::Mm);
        page_setup.set_right_margin(right_mm, gtk::Unit::Mm);
        page_setup.set_bottom_margin(bottom_mm, gtk::Unit::Mm);
        page_setup.set_left_margin(left_mm, gtk::Unit::Mm);
        print_op.set_page_setup(&page_setup);

        let settings = gtk::PrintSettings::new();
        settings.set_printer("Print to File");
        settings.set("output-file-format", Some("pdf"));
        settings.set("output-uri", Some(&tmp_uri));
        print_op.set_print_settings(&settings);

        let tx_failed = tx_dispatch.clone();
        print_op.connect_failed(move |_op, err| {
            if let Some(sender) = crate::sync_ext::lock_or_recover(&tx_failed).take() {
                let _ = sender.send(Err(format!("WebKitGTK PDF export failed: {err}")));
            }
        });

        let tx_finished = tx_dispatch.clone();
        print_op.connect_finished(move |_op| {
            if let Some(sender) = crate::sync_ext::lock_or_recover(&tx_finished).take() {
                let _ = sender.send(Ok(()));
            }
        });

        print_op.print();
    });

    if let Err(err) = schedule_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Failed to schedule WebKitGTK PDF export: {err}"));
    }

    let render_outcome = tokio::time::timeout(Duration::from_secs(PDF_EXPORT_TIMEOUT_SECS), rx)
        .await
        .map_err(|_| "Timed out waiting for Linux PDF export".to_string())
        .and_then(|res| {
            res.map_err(|_| "PDF export channel closed unexpectedly".to_string())
                .and_then(|inner| inner)
        });

    if let Err(err) = render_outcome {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    tokio::task::spawn_blocking(move || {
        post_process_pdf_file_best_effort(&tmp_path, &geometry_for_post);
        commit_temp_pdf(&tmp_path, &target_path)
    })
    .await
    .map_err(|e| format!("PDF finalization task failed: {e}"))?
}

#[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
async fn render_native_pdf_platform(
    _window: WebviewWindow,
    _target_path: PathBuf,
    _geometry: ResolvedPdfGeometry,
) -> Result<(), String> {
    Err("Silent native PDF export is not supported on this platform".to_string())
}

#[tauri::command]
pub async fn export_native_pdf(
    window: WebviewWindow,
    state: State<'_, AppState>,
    options: PdfExportOptions,
) -> Result<String, String> {
    let _guard = PdfExportGuard::acquire()?;
    let target_path = validate_pdf_output_path(&state, &options.output_path)?;
    let geometry = options.resolve_geometry();
    geometry.validate()?;

    render_native_pdf_platform(window, target_path.clone(), geometry).await?;
    Ok(target_path.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn computes_paper_dimensions_margins_and_sanitizes_header_title() {
        let opts = PdfExportOptions {
            output_path: "demo.pdf".to_string(),
            paper_size: PdfPaperSize::A4,
            orientation: PdfOrientation::Portrait,
            margin_preset: PdfMarginPreset::Default,
            print_background: true,
            show_header_footer: true,
            header_title: Some("  Taut\n\tGuide \x07  v1  ".to_string()),
            use_css_header_footer: true,
            include_bookmarks: true,
            outline_items: vec![PdfOutlineItem {
                title: "1. 概览".to_string(),
                level: 1,
                page_index: 0,
                y_ratio: 0.1,
            }],
        };
        let geo = opts.resolve_geometry();
        assert!((geo.width_inches - (210.0 / 25.4)).abs() < 1e-6);
        assert!((geo.height_inches - (297.0 / 25.4)).abs() < 1e-6);
        assert_eq!(geo.margins_mm, (18.0, 16.0, 18.0, 16.0));
        assert_eq!(geo.pwg_paper_name, "iso_a4");
        assert_eq!(geo.header_title, "Taut Guide v1");
        assert_eq!(geo.outline_items.len(), 1);

        assert_eq!(PdfPaperSize::Letter.dimensions_mm(), (215.9, 279.4));
        assert_eq!(PdfPaperSize::Legal.dimensions_mm(), (215.9, 355.6));
        assert_eq!(
            PdfMarginPreset::Compact.margins_mm(),
            (12.0, 10.0, 12.0, 10.0)
        );
        assert_eq!(PdfMarginPreset::Wide.margins_mm(), (25.4, 25.4, 25.4, 25.4));
        assert_eq!(PdfMarginPreset::None.margins_mm(), (0.0, 0.0, 0.0, 0.0));

        let long_title = "a".repeat(200);
        assert_eq!(sanitize_header_title(Some(&long_title)).len(), 120);
    }

    #[test]
    fn encodes_file_uris_safely_for_spaces_and_unicode() {
        let uri = path_to_file_uri(Path::new("/tmp/my notes/测试 文档#1.pdf"));
        assert!(uri.starts_with("file:///tmp/my%20notes/"));
        assert!(uri.contains("%231.pdf"));
        assert!(!uri.contains(' '));
    }

    #[test]
    fn enforces_pdf_extension_authorization_and_atomic_commit() {
        let dir = tempdir().expect("tempdir");
        let state = AppState::new();
        let target = dir.path().join("report.pdf");
        let bad_ext = dir.path().join("report.txt");

        // Unauthorized target is rejected
        assert!(validate_pdf_output_path(&state, &target.to_string_lossy()).is_err());

        // Authorized wrong extension is rejected
        state.authorize_save_target(&bad_ext).expect("auth");
        assert!(validate_pdf_output_path(&state, &bad_ext.to_string_lossy()).is_err());

        // Authorized .pdf target succeeds
        state.authorize_save_target(&target).expect("auth");
        let validated =
            validate_pdf_output_path(&state, &target.to_string_lossy()).expect("valid pdf");
        assert_eq!(validated, target);

        // Atomic commit replaces existing file and cleans up temp file
        let tmp = build_temp_pdf_path(&target).expect("tmp path");
        fs::write(&tmp, b"%PDF-1.4\n%Taut test\n").expect("write tmp");
        commit_temp_pdf(&tmp, &target).expect("commit");
        assert!(!tmp.exists());
        assert_eq!(fs::read(&target).expect("read"), b"%PDF-1.4\n%Taut test\n");

        // Empty temp PDF is rejected and removed
        let empty_tmp = build_temp_pdf_path(&target).expect("empty tmp");
        fs::write(&empty_tmp, b"").expect("write empty");
        assert!(commit_temp_pdf(&empty_tmp, &target).is_err());
        assert!(!empty_tmp.exists());
    }

    #[test]
    fn injects_nested_unicode_pdf_bookmarks_and_metadata_safely() {
        use lopdf::{dictionary, Document, Object};

        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let page1_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
        });
        let page2_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
        });
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => vec![page1_id.into(), page2_id.into()],
                "Count" => 2,
            }),
        );
        let catalog_id = doc.add_object(dictionary! {
            "Type" => "Catalog",
            "Pages" => pages_id,
        });
        doc.trailer.set("Root", catalog_id);

        let mut base_bytes = Vec::new();
        doc.save_to(&mut base_bytes).expect("save base pdf");

        let items = vec![
            PdfOutlineItem {
                title: "第一章 架构设计".to_string(),
                level: 1,
                page_index: 0,
                y_ratio: 0.05,
            },
            PdfOutlineItem {
                title: "1.1 核心模块".to_string(),
                level: 2,
                page_index: 0,
                y_ratio: 0.4,
            },
            PdfOutlineItem {
                title: "Chapter 2 Benchmarks".to_string(),
                level: 1,
                page_index: 99,
                y_ratio: 0.1,
            },
        ];

        let out_bytes =
            inject_pdf_outline_and_metadata_bytes(&base_bytes, "Taut 技术白皮书", &items)
                .expect("inject outline");
        let parsed = Document::load_mem(&out_bytes).expect("reload pdf");

        let catalog = parsed.catalog().expect("catalog");
        assert_eq!(
            catalog
                .get(b"PageMode")
                .expect("page mode")
                .as_name()
                .expect("name"),
            b"UseOutlines"
        );
        let outlines_ref = catalog
            .get(b"Outlines")
            .expect("outlines")
            .as_reference()
            .expect("ref");
        let outlines_dict = parsed.get_dictionary(outlines_ref).expect("outlines dict");
        assert_eq!(
            outlines_dict
                .get(b"Count")
                .expect("count")
                .as_i64()
                .unwrap(),
            3
        );

        let first_ref = outlines_dict.get(b"First").unwrap().as_reference().unwrap();
        let first_dict = parsed.get_dictionary(first_ref).unwrap();
        let title_bytes = first_dict.get(b"Title").unwrap().as_str().unwrap();
        assert_eq!(
            title_bytes,
            encode_pdf_text_string("第一章 架构设计").as_slice()
        );
        assert_eq!(first_dict.get(b"Count").unwrap().as_i64().unwrap(), 1);

        let last_ref = outlines_dict.get(b"Last").unwrap().as_reference().unwrap();
        let last_dict = parsed.get_dictionary(last_ref).unwrap();
        let dest = last_dict.get(b"Dest").unwrap().as_array().unwrap();
        assert_eq!(dest[0].as_reference().unwrap(), page2_id);

        let info_ref = parsed.trailer.get(b"Info").unwrap().as_reference().unwrap();
        let info_dict = parsed.get_dictionary(info_ref).unwrap();
        assert_eq!(
            info_dict.get(b"Title").unwrap().as_str().unwrap(),
            encode_pdf_text_string("Taut 技术白皮书").as_slice()
        );
        assert_eq!(
            info_dict.get(b"Creator").unwrap().as_str().unwrap(),
            b"Taut"
        );

        // Verify file-based best-effort post-processing injects bookmarks on disk and leaves corrupt files untouched
        let dir = tempdir().expect("tempdir");
        let valid_file = dir.path().join("valid.pdf");
        fs::write(&valid_file, &base_bytes).expect("write valid pdf");
        let geo = PdfExportOptions {
            output_path: valid_file.to_string_lossy().to_string(),
            paper_size: PdfPaperSize::A4,
            orientation: PdfOrientation::Portrait,
            margin_preset: PdfMarginPreset::Default,
            print_background: true,
            show_header_footer: false,
            header_title: Some("Taut 技术白皮书".to_string()),
            use_css_header_footer: false,
            include_bookmarks: true,
            outline_items: items,
        }
        .resolve_geometry();
        post_process_pdf_file_best_effort(&valid_file, &geo);
        let reloaded = Document::load(&valid_file).expect("reload post-processed file");
        assert!(reloaded
            .catalog()
            .expect("catalog")
            .get(b"Outlines")
            .is_ok());

        let corrupt_file = dir.path().join("corrupt.pdf");
        fs::write(&corrupt_file, b"not-a-valid-pdf").expect("write corrupt");
        post_process_pdf_file_best_effort(&corrupt_file, &geo);
        assert_eq!(fs::read(&corrupt_file).expect("read"), b"not-a-valid-pdf");
    }
}
