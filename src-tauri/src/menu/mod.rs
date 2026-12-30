#[cfg(any(target_os = "macos", test))]
mod labels;
#[cfg(any(target_os = "macos", test))]
mod recent;

use std::collections::HashMap;
#[cfg(target_os = "macos")]
use std::sync::{Mutex, OnceLock};
#[cfg(target_os = "macos")]
use tauri::menu::{Menu, MenuItemBuilder, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Manager, Wry};

use crate::state::AppState;
use crate::window::create_document_window;

pub const MENU_NEW_WINDOW: &str = "file.new_window";

#[cfg(target_os = "macos")]
static CURRENT_LOCALE: OnceLock<Mutex<String>> = OnceLock::new();
#[cfg(target_os = "macos")]
static CURRENT_SHORTCUT_OVERRIDES: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();

#[cfg(any(target_os = "macos", test))]
pub(crate) fn template_to_tauri_accelerator(template: &str) -> Option<String> {
    let trimmed = template.trim();
    if trimmed.is_empty() {
        return None;
    }

    let mut parts: Vec<String> = Vec::new();
    for raw in trimmed.split('+').filter(|p| !p.is_empty()) {
        let token = raw.trim();
        let mapped = match token.to_ascii_lowercase().as_str() {
            "{mod}" | "mod" | "ctrl" | "cmd" | "cmdorctrl" => "CmdOrCtrl".to_string(),
            "alt" | "option" => "Alt".to_string(),
            "shift" => "Shift".to_string(),
            "tab" => "Tab".to_string(),
            "space" => "Space".to_string(),
            "arrowup" | "up" => "Up".to_string(),
            "arrowdown" | "down" => "Down".to_string(),
            "arrowleft" | "left" => "Left".to_string(),
            "arrowright" | "right" => "Right".to_string(),
            _ => match token {
                "⌘" => "CmdOrCtrl".to_string(),
                "⌥" => "Alt".to_string(),
                "⇧" => "Shift".to_string(),
                "↑" => "Up".to_string(),
                "↓" => "Down".to_string(),
                "←" => "Left".to_string(),
                "→" => "Right".to_string(),
                other => other.to_string(),
            },
        };
        parts.push(mapped);
    }

    if parts.is_empty() {
        None
    } else {
        Some(parts.join("+"))
    }
}

#[cfg(any(target_os = "macos", test))]
pub(crate) fn resolve_menu_accelerator(
    overrides: &HashMap<String, String>,
    shortcut_id: &str,
    default_accel: &str,
) -> Option<String> {
    if let Some(custom) = overrides.get(shortcut_id) {
        template_to_tauri_accelerator(custom)
    } else {
        Some(default_accel.to_string())
    }
}

#[cfg(target_os = "macos")]
mod ids {
    pub const ABOUT: &str = "app.about";
    pub const PREFERENCES: &str = "app.preferences";
    pub const CHECK_UPDATES: &str = "app.check_updates";
    pub const HELP_SHORTCUTS: &str = "help.shortcuts";
    pub const HELP_DOCS: &str = "help.documentation";
    pub const HELP_REPORT_ISSUE: &str = "help.report_issue";

    pub const NEW_FILE: &str = "file.new";
    pub const OPEN_FILE: &str = "file.open";
    pub const OPEN_FOLDER: &str = "file.open_folder";
    pub const QUICK_OPEN: &str = "file.quick_open";
    pub const SAVE_FILE: &str = "file.save";
    pub const SAVE_AS: &str = "file.save_as";
    pub const IMPORT_FILE: &str = "file.import";
    pub const EXPORT_HTML: &str = "file.export_html";
    pub const EXPORT_PNG: &str = "file.export_png";
    pub const EXPORT_PDF: &str = "file.export_pdf";
    pub const PRINT: &str = "file.print";
    pub const EXPORT_DOCX: &str = "file.export_docx";
    pub const EXPORT_EPUB: &str = "file.export_epub";
    pub const EXPORT_AGAIN: &str = "file.export_again";
    pub const EXPORT_OVERWRITE: &str = "file.export_overwrite";
    pub const CLOSE_TAB: &str = "file.close_tab";

    pub const COPY_AS_MARKDOWN: &str = "edit.copyAsMarkdown";
    pub const COPY_AS_RICH_TEXT: &str = "edit.copyAsRichText";
    pub const MOVE_BLOCK_UP: &str = "edit.moveBlockUp";
    pub const MOVE_BLOCK_DOWN: &str = "edit.moveBlockDown";
    pub const FIND: &str = "edit.find";
    pub const REPLACE: &str = "edit.replace";
    pub const SEARCH_WORKSPACE: &str = "edit.search_workspace";

    pub const H1: &str = "paragraph.heading1";
    pub const H2: &str = "paragraph.heading2";
    pub const H3: &str = "paragraph.heading3";
    pub const H4: &str = "paragraph.heading4";
    pub const H5: &str = "paragraph.heading5";
    pub const H6: &str = "paragraph.heading6";
    pub const PARAGRAPH: &str = "paragraph.paragraph";
    pub const UPGRADE_HEADING: &str = "paragraph.upgradeHeading";
    pub const DOWNGRADE_HEADING: &str = "paragraph.downgradeHeading";
    pub const TABLE: &str = "paragraph.table";
    pub const CODE_BLOCK: &str = "paragraph.codeBlock";
    pub const MATH_BLOCK: &str = "paragraph.mathBlock";
    pub const MERMAID: &str = "paragraph.mermaid";
    pub const BLOCKQUOTE: &str = "paragraph.blockquote";
    pub const CALLOUT: &str = "paragraph.callout";
    pub const TOC: &str = "paragraph.toc";
    pub const ORDERED_LIST: &str = "paragraph.orderedList";
    pub const BULLET_LIST: &str = "paragraph.bulletList";
    pub const TASK_LIST: &str = "paragraph.taskList";
    pub const HR: &str = "paragraph.hr";

    pub const BOLD: &str = "format.bold";
    pub const ITALIC: &str = "format.italic";
    pub const STRIKE: &str = "format.strikethrough";
    pub const HIGHLIGHT: &str = "format.highlight";
    pub const INLINE_CODE: &str = "format.inlineCode";
    pub const INLINE_MATH: &str = "format.inlineMath";
    pub const LINK: &str = "format.link";
    pub const IMAGE: &str = "format.image";
    pub const CLEAR_FORMAT: &str = "format.clearFormat";

    pub const TOGGLE_SIDEBAR: &str = "view.toggle_sidebar";
    pub const TOGGLE_SOURCE: &str = "view.toggle_source";
    pub const TOGGLE_FOCUS: &str = "view.toggle_focus";
    pub const TOGGLE_TYPEWRITER: &str = "view.toggle_typewriter";
}

#[cfg(target_os = "macos")]
fn item(
    app: &AppHandle<Wry>,
    id: &str,
    text: &str,
    accel: Option<&str>,
) -> tauri::Result<tauri::menu::MenuItem<Wry>> {
    if let Some(shortcut) = accel {
        if let Ok(built) = MenuItemBuilder::with_id(id, text)
            .accelerator(shortcut)
            .build(app)
        {
            return Ok(built);
        }
    }
    MenuItemBuilder::with_id(id, text).build(app)
}

#[cfg(target_os = "macos")]
pub fn build_native_menu(app: &AppHandle<Wry>, locale: &str) -> tauri::Result<Menu<Wry>> {
    let mut guard = crate::sync_ext::lock_or_recover(
        CURRENT_LOCALE.get_or_init(|| Mutex::new("en".to_string())),
    );
    *guard = locale.to_string();
    drop(guard);

    let overrides = crate::sync_ext::lock_or_recover(
        CURRENT_SHORTCUT_OVERRIDES.get_or_init(|| Mutex::new(HashMap::new())),
    )
    .clone();
    let sc = |shortcut_id: &str, default_accel: &str| {
        resolve_menu_accelerator(&overrides, shortcut_id, default_accel)
    };

    let l = labels::MenuLabels::for_locale(locale);
    let recent_submenu = recent::build_recent_submenu(app, l)?;

    let file_menu = SubmenuBuilder::new(app, l.file_menu)
        .item(&item(
            app,
            ids::NEW_FILE,
            l.new_file,
            sc("newDocument", "CmdOrCtrl+N").as_deref(),
        )?)
        .item(&item(
            app,
            MENU_NEW_WINDOW,
            l.new_window,
            sc("newWindow", "CmdOrCtrl+Shift+N").as_deref(),
        )?)
        .separator()
        .item(&item(
            app,
            ids::OPEN_FILE,
            l.open_file,
            sc("open", "CmdOrCtrl+O").as_deref(),
        )?)
        .item(&item(
            app,
            ids::OPEN_FOLDER,
            l.open_folder,
            sc("openFolder", "CmdOrCtrl+Shift+O").as_deref(),
        )?)
        .item(&item(
            app,
            ids::QUICK_OPEN,
            l.quick_open,
            sc("quickOpen", "CmdOrCtrl+E").as_deref(),
        )?)
        .item(&recent_submenu)
        .separator()
        .item(&item(
            app,
            ids::SAVE_FILE,
            l.save,
            sc("save", "CmdOrCtrl+S").as_deref(),
        )?)
        .item(&item(
            app,
            ids::SAVE_AS,
            l.save_as,
            sc("saveAs", "CmdOrCtrl+Shift+S").as_deref(),
        )?)
        .separator()
        .item(&item(app, ids::IMPORT_FILE, l.import_file, None)?)
        .separator()
        .item(&item(app, ids::EXPORT_PDF, l.export_pdf, None)?)
        .item(&item(app, ids::EXPORT_HTML, l.export_html, None)?)
        .item(&item(app, ids::EXPORT_PNG, l.export_png, None)?)
        .item(&item(app, ids::EXPORT_DOCX, l.export_docx, None)?)
        .item(&item(app, ids::EXPORT_EPUB, l.export_epub, None)?)
        .item(&item(app, ids::EXPORT_AGAIN, l.export_again, None)?)
        .item(&item(app, ids::EXPORT_OVERWRITE, l.export_overwrite, None)?)
        .separator()
        .item(&item(
            app,
            ids::PRINT,
            l.print_doc,
            sc("exportPdf", "CmdOrCtrl+P").as_deref(),
        )?)
        .separator()
        .item(&item(
            app,
            ids::CLOSE_TAB,
            l.close_tab,
            sc("closeTab", "CmdOrCtrl+W").as_deref(),
        )?)
        .build()?;

    let edit_menu = SubmenuBuilder::new(app, l.edit_menu)
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .item(&item(
            app,
            ids::COPY_AS_MARKDOWN,
            l.copy_as_markdown,
            sc("copyAsMarkdown", "CmdOrCtrl+Shift+C").as_deref(),
        )?)
        .item(&item(
            app,
            ids::COPY_AS_RICH_TEXT,
            l.copy_as_rich_text,
            None,
        )?)
        .paste()
        .select_all()
        .separator()
        .item(&item(
            app,
            ids::MOVE_BLOCK_UP,
            l.move_block_up,
            sc("moveBlockUp", "Alt+Up").as_deref(),
        )?)
        .item(&item(
            app,
            ids::MOVE_BLOCK_DOWN,
            l.move_block_down,
            sc("moveBlockDown", "Alt+Down").as_deref(),
        )?)
        .separator()
        .item(&item(
            app,
            ids::FIND,
            l.find,
            sc("find", "CmdOrCtrl+F").as_deref(),
        )?)
        .item(&item(
            app,
            ids::REPLACE,
            l.replace,
            sc("replace", "CmdOrCtrl+H").as_deref(),
        )?)
        .item(&item(
            app,
            ids::SEARCH_WORKSPACE,
            l.search_workspace,
            sc("searchWorkspace", "CmdOrCtrl+Shift+F").as_deref(),
        )?)
        .build()?;

    let paragraph_menu = SubmenuBuilder::new(app, l.paragraph_menu)
        .item(&item(
            app,
            ids::H1,
            l.h1,
            sc("heading1", "CmdOrCtrl+1").as_deref(),
        )?)
        .item(&item(
            app,
            ids::H2,
            l.h2,
            sc("heading2", "CmdOrCtrl+2").as_deref(),
        )?)
        .item(&item(
            app,
            ids::H3,
            l.h3,
            sc("heading3", "CmdOrCtrl+3").as_deref(),
        )?)
        .item(&item(
            app,
            ids::H4,
            l.h4,
            sc("heading4", "CmdOrCtrl+4").as_deref(),
        )?)
        .item(&item(
            app,
            ids::H5,
            l.h5,
            sc("heading5", "CmdOrCtrl+5").as_deref(),
        )?)
        .item(&item(
            app,
            ids::H6,
            l.h6,
            sc("heading6", "CmdOrCtrl+6").as_deref(),
        )?)
        .separator()
        .item(&item(
            app,
            ids::PARAGRAPH,
            l.paragraph,
            sc("paragraph", "CmdOrCtrl+0").as_deref(),
        )?)
        .item(&item(
            app,
            ids::UPGRADE_HEADING,
            l.upgrade_heading,
            sc("upgradeHeading", "CmdOrCtrl+=").as_deref(),
        )?)
        .item(&item(
            app,
            ids::DOWNGRADE_HEADING,
            l.downgrade_heading,
            sc("downgradeHeading", "CmdOrCtrl+-").as_deref(),
        )?)
        .separator()
        .item(&item(
            app,
            ids::TABLE,
            l.table,
            sc("insertTable", "CmdOrCtrl+T").as_deref(),
        )?)
        .item(&item(
            app,
            ids::CODE_BLOCK,
            l.code_block,
            sc("codeBlock", "CmdOrCtrl+Shift+K").as_deref(),
        )?)
        .item(&item(
            app,
            ids::MATH_BLOCK,
            l.math_block,
            sc("mathBlock", "CmdOrCtrl+Shift+M").as_deref(),
        )?)
        .item(&item(app, ids::MERMAID, l.mermaid, None)?)
        .separator()
        .item(&item(
            app,
            ids::BLOCKQUOTE,
            l.blockquote,
            sc("blockquote", "CmdOrCtrl+Shift+Q").as_deref(),
        )?)
        .item(&item(app, ids::CALLOUT, l.callout, None)?)
        .item(&item(app, ids::TOC, l.toc, None)?)
        .item(&item(
            app,
            ids::ORDERED_LIST,
            l.ordered_list,
            sc("orderedList", "CmdOrCtrl+Shift+[").as_deref(),
        )?)
        .item(&item(
            app,
            ids::BULLET_LIST,
            l.bullet_list,
            sc("bulletList", "CmdOrCtrl+Shift+]").as_deref(),
        )?)
        .item(&item(
            app,
            ids::TASK_LIST,
            l.task_list,
            sc("taskList", "CmdOrCtrl+Shift+X").as_deref(),
        )?)
        .separator()
        .item(&item(app, ids::HR, l.hr, None)?)
        .build()?;

    let format_menu = SubmenuBuilder::new(app, l.format_menu)
        .item(&item(
            app,
            ids::BOLD,
            l.bold,
            sc("bold", "CmdOrCtrl+B").as_deref(),
        )?)
        .item(&item(
            app,
            ids::ITALIC,
            l.italic,
            sc("italic", "CmdOrCtrl+I").as_deref(),
        )?)
        .item(&item(
            app,
            ids::STRIKE,
            l.strike,
            sc("strikethrough", "Alt+Shift+5").as_deref(),
        )?)
        .item(&item(app, ids::HIGHLIGHT, l.highlight, None)?)
        .item(&item(
            app,
            ids::INLINE_CODE,
            l.inline_code,
            sc("inlineCode", "CmdOrCtrl+Shift+`").as_deref(),
        )?)
        .item(&item(app, ids::INLINE_MATH, l.inline_math, None)?)
        .separator()
        .item(&item(
            app,
            ids::LINK,
            l.link,
            sc("link", "CmdOrCtrl+K").as_deref(),
        )?)
        .item(&item(
            app,
            ids::IMAGE,
            l.image,
            sc("image", "CmdOrCtrl+Shift+I").as_deref(),
        )?)
        .separator()
        .item(&item(
            app,
            ids::CLEAR_FORMAT,
            l.clear_format,
            sc("clearFormat", "CmdOrCtrl+\\").as_deref(),
        )?)
        .build()?;

    let view_menu = SubmenuBuilder::new(app, l.view_menu)
        .item(&item(
            app,
            ids::TOGGLE_SIDEBAR,
            l.toggle_sidebar,
            sc("showSidebar", "CmdOrCtrl+Shift+L").as_deref(),
        )?)
        .item(&item(
            app,
            ids::TOGGLE_SOURCE,
            l.toggle_source,
            sc("sourceMode", "CmdOrCtrl+/").as_deref(),
        )?)
        .separator()
        .item(&item(app, ids::TOGGLE_FOCUS, l.toggle_focus, None)?)
        .item(&item(
            app,
            ids::TOGGLE_TYPEWRITER,
            l.toggle_typewriter,
            None,
        )?)
        .build()?;

    let help_menu = SubmenuBuilder::new(app, l.help_menu)
        .item(&item(app, ids::HELP_SHORTCUTS, l.shortcuts, None)?)
        .item(&item(app, ids::HELP_DOCS, l.documentation, None)?)
        .item(&item(app, ids::HELP_REPORT_ISSUE, l.report_issue, None)?)
        .separator()
        .item(&item(app, ids::CHECK_UPDATES, l.check_updates, None)?)
        .item(&item(app, ids::ABOUT, l.about, None)?)
        .build()?;

    let app_menu = SubmenuBuilder::new(app, "Taut")
        .item(&item(app, ids::ABOUT, l.about, None)?)
        .item(&item(app, ids::CHECK_UPDATES, l.check_updates, None)?)
        .separator()
        .item(&item(
            app,
            ids::PREFERENCES,
            l.preferences,
            sc("preferences", "CmdOrCtrl+,").as_deref(),
        )?)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;

    let menu = Menu::new(app)?;
    menu.append(&app_menu)?;
    menu.append(&file_menu)?;
    menu.append(&edit_menu)?;
    menu.append(&paragraph_menu)?;
    menu.append(&format_menu)?;
    menu.append(&view_menu)?;
    menu.append(&help_menu)?;

    Ok(menu)
}

pub fn refresh_native_menu(_app: &AppHandle<Wry>) {
    #[cfg(target_os = "macos")]
    {
        let locale = crate::sync_ext::lock_or_recover(
            CURRENT_LOCALE.get_or_init(|| Mutex::new("en".to_string())),
        )
        .clone();
        if let Ok(native_menu) = build_native_menu(_app, &locale) {
            let _ = _app.set_menu(native_menu);
        }
    }
}

#[tauri::command]
pub fn set_app_locale(_app: AppHandle<Wry>, _locale: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let native_menu =
            build_native_menu(&_app, &_locale).map_err(|e| format!("Failed to build menu: {e}"))?;
        _app.set_menu(native_menu)
            .map_err(|e| format!("Failed to update menu: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub fn set_menu_shortcuts(
    _app: AppHandle<Wry>,
    _overrides: HashMap<String, String>,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        {
            let mut guard = crate::sync_ext::lock_or_recover(
                CURRENT_SHORTCUT_OVERRIDES.get_or_init(|| Mutex::new(HashMap::new())),
            );
            *guard = _overrides;
        }
        let locale = crate::sync_ext::lock_or_recover(
            CURRENT_LOCALE.get_or_init(|| Mutex::new("en".to_string())),
        )
        .clone();
        let native_menu =
            build_native_menu(&_app, &locale).map_err(|e| format!("Failed to build menu: {e}"))?;
        _app.set_menu(native_menu)
            .map_err(|e| format!("Failed to update menu: {e}"))?;
    }
    Ok(())
}

pub fn handle_menu_event(app: &AppHandle<Wry>, menu_id: &str) {
    if menu_id == MENU_NEW_WINDOW {
        let app_handle = app.clone();
        tauri::async_runtime::spawn(async move {
            let state = app_handle.state::<AppState>();
            let label = state.next_window_label();
            let _ = create_document_window(&app_handle, &label, "Untitled — Taut", None);
        });
        return;
    }

    if let Some(focused) = app
        .webview_windows()
        .values()
        .find(|w| w.is_focused().unwrap_or(false))
        .cloned()
        .or_else(|| app.get_webview_window("main"))
    {
        let _ = focused.emit("menu:action", menu_id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_shortcut_templates_to_tauri_accelerators_and_handles_unbound() {
        assert_eq!(
            template_to_tauri_accelerator("{mod}+Alt+B").as_deref(),
            Some("CmdOrCtrl+Alt+B")
        );
        assert_eq!(
            template_to_tauri_accelerator("Alt+↑").as_deref(),
            Some("Alt+Up")
        );
        assert_eq!(
            template_to_tauri_accelerator("⌥+↓").as_deref(),
            Some("Alt+Down")
        );
        assert_eq!(template_to_tauri_accelerator("F2").as_deref(), Some("F2"));
        assert_eq!(template_to_tauri_accelerator(""), None);

        let mut overrides = HashMap::new();
        overrides.insert("bold".to_string(), "{mod}+Alt+B".to_string());
        overrides.insert("italic".to_string(), String::new());
        assert_eq!(
            resolve_menu_accelerator(&overrides, "bold", "CmdOrCtrl+B").as_deref(),
            Some("CmdOrCtrl+Alt+B")
        );
        assert_eq!(
            resolve_menu_accelerator(&overrides, "italic", "CmdOrCtrl+I"),
            None
        );
        assert_eq!(
            resolve_menu_accelerator(&overrides, "save", "CmdOrCtrl+S").as_deref(),
            Some("CmdOrCtrl+S")
        );
    }
}
