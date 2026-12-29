use std::ffi::OsStr;
use std::fs::{self, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};
use tauri::plugin::{Builder as PluginBuilder, TauriPlugin};
use tauri::{AppHandle, Manager, Runtime};

pub const LEGACY_IDENTIFIER: &str = "io.github.littlesunx.taut";
pub const CURRENT_IDENTIFIER: &str = "io.github.eolara.taut";
const MIGRATION_MARKER_FILE: &str = ".migrated-from-littlesunx";
const MAX_MIGRATED_FILE_BYTES: u64 = 4 * 1024 * 1024;

const DATA_DIR_FILES: &[&str] = &["settings.json"];
const CONFIG_DIR_FILES: &[&str] = &["recent.json", ".window-state.json"];
const THEMES_SUBDIR: &str = "themes";

#[derive(Debug, Default, PartialEq, Eq)]
pub struct MigrationReport {
    pub skipped_already_migrated: bool,
    pub legacy_found: bool,
    pub copied_files: usize,
    pub skipped_existing: usize,
    pub errors: Vec<String>,
}

enum CopyOutcome {
    Copied,
    SourceMissing,
    TargetExists,
    SkippedUnsafe,
}

fn resolve_legacy_sibling(current_dir: &Path) -> Option<PathBuf> {
    if current_dir.file_name() != Some(OsStr::new(CURRENT_IDENTIFIER)) {
        return None;
    }
    let legacy = current_dir.with_file_name(LEGACY_IDENTIFIER);
    if legacy == current_dir {
        return None;
    }
    Some(legacy)
}

fn is_real_dir(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .map(|meta| meta.file_type().is_dir())
        .unwrap_or(false)
}

fn copy_file_if_missing(src: &Path, dst: &Path) -> Result<CopyOutcome, String> {
    let meta = match fs::symlink_metadata(src) {
        Ok(m) => m,
        Err(err) if err.kind() == io::ErrorKind::NotFound => {
            return Ok(CopyOutcome::SourceMissing);
        }
        Err(err) => {
            return Err(format!("Failed to inspect legacy file {:?}: {err}", src));
        }
    };

    // Never follow symlinks or copy subdirectories as files.
    if !meta.file_type().is_file() {
        return Ok(CopyOutcome::SkippedUnsafe);
    }
    if meta.len() > MAX_MIGRATED_FILE_BYTES {
        return Err(format!(
            "Skipped legacy file {:?}: exceeds {} byte migration cap",
            src, MAX_MIGRATED_FILE_BYTES
        ));
    }
    if dst.exists() {
        return Ok(CopyOutcome::TargetExists);
    }

    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create target dir {:?}: {e}", parent))?;
    }

    let mut reader =
        fs::File::open(src).map_err(|e| format!("Failed to open legacy file {:?}: {e}", src))?;

    let mut writer = match OpenOptions::new().write(true).create_new(true).open(dst) {
        Ok(file) => file,
        Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
            return Ok(CopyOutcome::TargetExists);
        }
        Err(err) => {
            return Err(format!("Failed to create migrated file {:?}: {err}", dst));
        }
    };

    if let Err(err) = io::copy(&mut reader, &mut writer) {
        drop(writer);
        let _ = fs::remove_file(dst);
        return Err(format!("Failed to copy {:?} to {:?}: {err}", src, dst));
    }

    Ok(CopyOutcome::Copied)
}

fn record_copy_outcome(res: Result<CopyOutcome, String>, report: &mut MigrationReport) {
    match res {
        Ok(CopyOutcome::Copied) => report.copied_files += 1,
        Ok(CopyOutcome::TargetExists) => report.skipped_existing += 1,
        Ok(CopyOutcome::SourceMissing | CopyOutcome::SkippedUnsafe) => {}
        Err(err) => report.errors.push(err),
    }
}

fn migrate_themes_dir(legacy_themes: &Path, target_themes: &Path, report: &mut MigrationReport) {
    if !is_real_dir(legacy_themes) {
        return;
    }

    let entries = match fs::read_dir(legacy_themes) {
        Ok(iter) => iter,
        Err(err) => {
            report.errors.push(format!(
                "Failed to read legacy themes dir {:?}: {err}",
                legacy_themes
            ));
            return;
        }
    };

    for entry_res in entries {
        let Ok(entry) = entry_res else {
            continue;
        };
        let src_path = entry.path();
        let is_css = src_path
            .extension()
            .and_then(|ext| ext.to_str())
            .map(|ext| ext.eq_ignore_ascii_case("css"))
            .unwrap_or(false);
        if !is_css {
            continue;
        }
        let dst_path = target_themes.join(entry.file_name());
        record_copy_outcome(copy_file_if_missing(&src_path, &dst_path), report);
    }
}

/// Copies persisted settings, recent history, window geometry, and custom themes from the legacy
/// `io.github.littlesunx.taut` identifier directories into `io.github.eolara.taut` on first run.
///
/// - Copy-only: never overwrites existing files in the new directory and never deletes legacy data.
/// - Non-fatal: collects errors instead of aborting startup.
/// - Idempotent: writes a sentinel marker once all copies succeed cleanly.
pub fn migrate_legacy_dirs(data_dir: &Path, config_dir: &Path) -> MigrationReport {
    let mut report = MigrationReport::default();

    let marker_path = config_dir.join(MIGRATION_MARKER_FILE);
    if marker_path.exists() {
        report.skipped_already_migrated = true;
        return report;
    }

    let legacy_data = resolve_legacy_sibling(data_dir).filter(|p| is_real_dir(p));
    let legacy_config = resolve_legacy_sibling(config_dir).filter(|p| is_real_dir(p));

    if legacy_data.is_none() && legacy_config.is_none() {
        return report;
    }
    report.legacy_found = true;

    if let Some(ref src_data) = legacy_data {
        for file_name in DATA_DIR_FILES {
            let src = src_data.join(file_name);
            let dst = data_dir.join(file_name);
            record_copy_outcome(copy_file_if_missing(&src, &dst), &mut report);
        }
    }

    if let Some(ref src_config) = legacy_config {
        for file_name in CONFIG_DIR_FILES {
            let src = src_config.join(file_name);
            let dst = config_dir.join(file_name);
            record_copy_outcome(copy_file_if_missing(&src, &dst), &mut report);
        }

        migrate_themes_dir(
            &src_config.join(THEMES_SUBDIR),
            &config_dir.join(THEMES_SUBDIR),
            &mut report,
        );
    }

    if report.errors.is_empty() {
        if let Err(err) =
            fs::create_dir_all(config_dir).and_then(|()| fs::write(&marker_path, b"migrated\n"))
        {
            report.errors.push(format!(
                "Failed to write migration marker {:?}: {err}",
                marker_path
            ));
        }
    }

    report
}

/// Runs legacy identifier data migration early in application startup before plugins or windows load.
pub fn migrate_legacy_app_data<R: Runtime>(app: &AppHandle<R>) {
    let data_dir = match app.path().app_data_dir() {
        Ok(dir) => dir,
        Err(err) => {
            eprintln!("[taut] legacy migration skipped (app_data_dir unavailable): {err}");
            return;
        }
    };
    let config_dir = match app.path().app_config_dir() {
        Ok(dir) => dir,
        Err(err) => {
            eprintln!("[taut] legacy migration skipped (app_config_dir unavailable): {err}");
            return;
        }
    };

    let report = migrate_legacy_dirs(&data_dir, &config_dir);
    for err in &report.errors {
        eprintln!("[taut] legacy migration warning: {err}");
    }
}

/// Registers migration as an early startup plugin so legacy files are copied before
/// `tauri-plugin-window-state` or `tauri-plugin-store` open their persisted files.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    PluginBuilder::new("taut-legacy-migration")
        .setup(|app, _api| {
            migrate_legacy_app_data(app);
            Ok(())
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn migrates_shared_data_and_config_dir_on_first_launch() {
        let root = tempdir().expect("tempdir");
        let legacy = root.path().join(LEGACY_IDENTIFIER);
        let current = root.path().join(CURRENT_IDENTIFIER);

        fs::create_dir_all(legacy.join(THEMES_SUBDIR)).expect("mkdir legacy");
        fs::write(legacy.join("settings.json"), r#"{"themeId":"taut-dark"}"#).expect("settings");
        fs::write(legacy.join("recent.json"), r#"{"files":[]}"#).expect("recent");
        fs::write(legacy.join(".window-state.json"), r#"{"main":{}}"#).expect("window state");
        fs::write(legacy.join(THEMES_SUBDIR).join("ocean.css"), ":root {}").expect("theme css");
        fs::write(legacy.join(THEMES_SUBDIR).join("notes.txt"), "ignored").expect("non-css");

        let report = migrate_legacy_dirs(&current, &current);
        assert!(report.legacy_found);
        assert!(!report.skipped_already_migrated);
        assert_eq!(report.copied_files, 4);
        assert_eq!(report.skipped_existing, 0);
        assert!(report.errors.is_empty());

        assert_eq!(
            fs::read_to_string(current.join("settings.json")).expect("read settings"),
            r#"{"themeId":"taut-dark"}"#
        );
        assert_eq!(
            fs::read_to_string(current.join("recent.json")).expect("read recent"),
            r#"{"files":[]}"#
        );
        assert_eq!(
            fs::read_to_string(current.join(".window-state.json")).expect("read window state"),
            r#"{"main":{}}"#
        );
        assert_eq!(
            fs::read_to_string(current.join(THEMES_SUBDIR).join("ocean.css")).expect("read css"),
            ":root {}"
        );
        assert!(!current.join(THEMES_SUBDIR).join("notes.txt").exists());
        // Legacy files stay intact for downgrade safety.
        assert!(legacy.join("settings.json").exists());
        assert!(current.join(MIGRATION_MARKER_FILE).exists());
    }

    #[test]
    fn migrates_split_data_and_config_dirs_for_linux_layout() {
        let root = tempdir().expect("tempdir");
        let legacy_data = root.path().join("share").join(LEGACY_IDENTIFIER);
        let current_data = root.path().join("share").join(CURRENT_IDENTIFIER);
        let legacy_config = root.path().join("config").join(LEGACY_IDENTIFIER);
        let current_config = root.path().join("config").join(CURRENT_IDENTIFIER);

        fs::create_dir_all(&legacy_data).expect("mkdir legacy data");
        fs::create_dir_all(legacy_config.join(THEMES_SUBDIR)).expect("mkdir legacy config");
        fs::write(
            legacy_data.join("settings.json"),
            r#"{"localeSetting":"zh-CN"}"#,
        )
        .expect("settings");
        fs::write(
            legacy_config.join("recent.json"),
            r#"{"lastFile":"/tmp/a.md"}"#,
        )
        .expect("recent");
        fs::write(
            legacy_config.join(THEMES_SUBDIR).join("warm.css"),
            "body {}",
        )
        .expect("theme css");

        let report = migrate_legacy_dirs(&current_data, &current_config);
        assert!(report.legacy_found);
        assert_eq!(report.copied_files, 3);
        assert!(report.errors.is_empty());

        assert_eq!(
            fs::read_to_string(current_data.join("settings.json")).expect("read settings"),
            r#"{"localeSetting":"zh-CN"}"#
        );
        assert_eq!(
            fs::read_to_string(current_config.join("recent.json")).expect("read recent"),
            r#"{"lastFile":"/tmp/a.md"}"#
        );
        assert_eq!(
            fs::read_to_string(current_config.join(THEMES_SUBDIR).join("warm.css"))
                .expect("read css"),
            "body {}"
        );
        assert!(current_config.join(MIGRATION_MARKER_FILE).exists());
    }

    #[test]
    fn never_overwrites_existing_files_in_target_directory() {
        let root = tempdir().expect("tempdir");
        let legacy = root.path().join(LEGACY_IDENTIFIER);
        let current = root.path().join(CURRENT_IDENTIFIER);

        fs::create_dir_all(legacy.join(THEMES_SUBDIR)).expect("mkdir legacy");
        fs::create_dir_all(current.join(THEMES_SUBDIR)).expect("mkdir current");

        fs::write(legacy.join("settings.json"), r#"{"themeId":"old"}"#).expect("old settings");
        fs::write(legacy.join("recent.json"), r#"{"files":["a"]}"#).expect("old recent");
        fs::write(legacy.join(THEMES_SUBDIR).join("custom.css"), "/* old */").expect("old theme");
        fs::write(legacy.join(THEMES_SUBDIR).join("extra.css"), "/* extra */").expect("extra");

        // Pre-existing files in the new identifier directory MUST win.
        fs::write(current.join("settings.json"), r#"{"themeId":"new"}"#).expect("new settings");
        fs::write(current.join(THEMES_SUBDIR).join("custom.css"), "/* new */").expect("new theme");

        let report = migrate_legacy_dirs(&current, &current);
        assert!(report.legacy_found);
        assert_eq!(report.copied_files, 2);
        assert_eq!(report.skipped_existing, 2);
        assert!(report.errors.is_empty());

        assert_eq!(
            fs::read_to_string(current.join("settings.json")).expect("settings"),
            r#"{"themeId":"new"}"#
        );
        assert_eq!(
            fs::read_to_string(current.join("recent.json")).expect("recent"),
            r#"{"files":["a"]}"#
        );
        assert_eq!(
            fs::read_to_string(current.join(THEMES_SUBDIR).join("custom.css")).expect("custom"),
            "/* new */"
        );
        assert_eq!(
            fs::read_to_string(current.join(THEMES_SUBDIR).join("extra.css")).expect("extra"),
            "/* extra */"
        );
    }

    #[test]
    fn skips_cleanly_when_legacy_dir_does_not_exist() {
        let root = tempdir().expect("tempdir");
        let current = root.path().join(CURRENT_IDENTIFIER);

        let report = migrate_legacy_dirs(&current, &current);
        assert!(!report.legacy_found);
        assert!(!report.skipped_already_migrated);
        assert_eq!(report.copied_files, 0);
        assert!(report.errors.is_empty());
        assert!(!current.exists());
    }

    #[test]
    fn is_idempotent_across_repeated_startups() {
        let root = tempdir().expect("tempdir");
        let legacy = root.path().join(LEGACY_IDENTIFIER);
        let current = root.path().join(CURRENT_IDENTIFIER);

        fs::create_dir_all(&legacy).expect("mkdir legacy");
        fs::write(legacy.join("settings.json"), r#"{"themeId":"newsprint"}"#).expect("settings");

        let first = migrate_legacy_dirs(&current, &current);
        assert_eq!(first.copied_files, 1);

        // Even if a new file appears in the legacy folder later, subsequent launches skip immediately.
        fs::write(legacy.join("recent.json"), r#"{"files":[]}"#).expect("late recent");
        let second = migrate_legacy_dirs(&current, &current);
        assert!(second.skipped_already_migrated);
        assert_eq!(second.copied_files, 0);
        assert!(!current.join("recent.json").exists());
    }

    #[test]
    fn ignores_paths_whose_leaf_does_not_match_current_identifier() {
        let root = tempdir().expect("tempdir");
        let unrelated = root.path().join("some-other-app");
        fs::create_dir_all(root.path().join(LEGACY_IDENTIFIER)).expect("mkdir legacy");
        fs::write(
            root.path().join(LEGACY_IDENTIFIER).join("settings.json"),
            r#"{"themeId":"old"}"#,
        )
        .expect("settings");

        let report = migrate_legacy_dirs(&unrelated, &unrelated);
        assert!(!report.legacy_found);
        assert_eq!(report.copied_files, 0);
        assert!(!unrelated.exists());
    }
}
