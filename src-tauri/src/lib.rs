use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::Serialize;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt as AutostartExt};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_opener::OpenerExt;
use url::Url;

/// Exact production origin trusted by desktop capabilities and navigation rules.
const PROD_ORIGIN: &str = "https://task-tracker-phi-self.vercel.app";
const DEV_ORIGIN: &str = "http://localhost:3000";

/// Max attachment size matches existing web app validation (5 MB).
const MAX_ATTACHMENT_BYTES: u64 = 5 * 1024 * 1024;
const MAX_MULTI_ATTACHMENTS: usize = 10;
const MAX_CSV_EXPORT_BYTES: usize = 20 * 1024 * 1024;

const ALLOWED_ATTACHMENT_EXTS: &[&str] = &["jpg", "jpeg", "png", "webp", "gif", "pdf"];

struct DesktopState {
    is_quitting: AtomicBool,
    close_to_tray: AtomicBool,
    active_shortcut: Mutex<Option<String>>,
    autostart_item: Mutex<Option<CheckMenuItem<tauri::Wry>>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopInfo {
    version: String,
    platform: String,
    production_origin: String,
    autostart_enabled: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PickedAttachment {
    name: String,
    mime_type: String,
    size: u64,
    base64: String,
}

fn origin_matches(url: &Url, allowed: &str) -> bool {
    let Ok(expected) = Url::parse(allowed) else {
        return false;
    };
    url.scheme() == expected.scheme()
        && url.host_str() == expected.host_str()
        && url.port_or_known_default() == expected.port_or_known_default()
}

fn is_trusted_app_url(url: &Url) -> bool {
    if origin_matches(url, PROD_ORIGIN) {
        return true;
    }
    if cfg!(debug_assertions) && origin_matches(url, DEV_ORIGIN) {
        return true;
    }
    matches!(url.scheme(), "tauri" | "about" | "blob" | "data")
}

fn is_safe_external_url(raw: &str) -> Option<Url> {
    let parsed = Url::parse(raw.trim()).ok()?;
    match parsed.scheme() {
        "https" | "http" => Some(parsed),
        _ => None,
    }
}

fn normalize_internal_route(route: &str) -> Result<String, String> {
    let trimmed = route.trim();
    if !trimmed.starts_with('/') || trimmed.starts_with("//") {
        return Err("Route must be a single-slash internal path.".to_string());
    }
    if trimmed.contains('\\') || trimmed.chars().any(|c| c.is_control()) {
        return Err("Route contains invalid characters.".to_string());
    }
    Ok(trimmed.to_string())
}

fn mime_for_ext(ext: &str) -> &'static str {
    match ext {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "pdf" => "application/pdf",
        _ => "application/octet-stream",
    }
}

fn active_base_origin() -> &'static str {
    if cfg!(debug_assertions) {
        DEV_ORIGIN
    } else {
        PROD_ORIGIN
    }
}

fn ensure_trusted_caller(window: &WebviewWindow) -> Result<(), String> {
    let url = window.url().map_err(|e| e.to_string())?;
    if !is_trusted_app_url(&url) {
        return Err("Caller origin is not trusted for desktop commands.".to_string());
    }
    Ok(())
}

fn restore_and_focus_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn navigate_main_window(app: &AppHandle, route: &str) {
    let Ok(safe_route) = normalize_internal_route(route) else {
        return;
    };
    restore_and_focus_window(app);
    if let Some(window) = app.get_webview_window("main") {
        if app.emit("desktop://navigate", &safe_route).is_err() {
            if let Ok(target) = Url::parse(&format!("{}{}", active_base_origin(), safe_route)) {
                let _ = window.navigate(target);
            }
        } else if let Ok(current) = window.url() {
            // If fallback page is showing, navigate straight to the live route
            if !origin_matches(&current, PROD_ORIGIN)
                && !(cfg!(debug_assertions) && origin_matches(&current, DEV_ORIGIN))
            {
                if let Ok(target) = Url::parse(&format!("{}{}", active_base_origin(), safe_route)) {
                    let _ = window.navigate(target);
                }
            }
        }
    }
}

#[tauri::command]
fn get_desktop_info(app: AppHandle, window: WebviewWindow) -> Result<DesktopInfo, String> {
    ensure_trusted_caller(&window)?;
    let autostart_enabled = app.autolaunch().is_enabled().unwrap_or(false);
    Ok(DesktopInfo {
        version: app.package_info().version.to_string(),
        platform: "windows".to_string(),
        production_origin: PROD_ORIGIN.to_string(),
        autostart_enabled,
    })
}

fn build_badged_tray_icon(base: &Image<'_>, show_badge: bool) -> Image<'static> {
    let width = base.width();
    let height = base.height();
    let mut rgba = base.rgba().to_vec();
    if show_badge && width > 0 && height > 0 {
        // Draw a crisp #FF3B30 indicator dot with subtle dark ring in top-right corner
        let r = (width as f32 * 0.22).max(3.0);
        let cx = width as f32 - r - 1.0;
        let cy = r + 1.0;
        for y in 0..height {
            for x in 0..width {
                let dx = x as f32 + 0.5 - cx;
                let dy = y as f32 + 0.5 - cy;
                let dist = (dx * dx + dy * dy).sqrt();
                let idx = ((y * width + x) * 4) as usize;
                if idx + 3 >= rgba.len() {
                    continue;
                }
                if dist <= r {
                    rgba[idx] = 0xff;
                    rgba[idx + 1] = 0x3b;
                    rgba[idx + 2] = 0x30;
                    rgba[idx + 3] = 0xff;
                } else if dist <= r + 1.2 {
                    rgba[idx] = 0x0f;
                    rgba[idx + 1] = 0x12;
                    rgba[idx + 2] = 0x15;
                    rgba[idx + 3] = 0xff;
                }
            }
        }
    }
    Image::new_owned(rgba, width, height)
}

#[tauri::command]
fn set_tray_badge(
    app: AppHandle,
    window: WebviewWindow,
    count: u32,
    summary: String,
) -> Result<(), String> {
    ensure_trusted_caller(&window)?;
    if let Some(tray) = app.tray_by_id("main-tray") {
        let tooltip = if count > 0 {
            let trimmed = summary.trim();
            if trimmed.is_empty() {
                format!("Task Tracker · {count} unread")
            } else {
                format!("Task Tracker · {}", trimmed.chars().take(64).collect::<String>())
            }
        } else {
            "Task Tracker".to_string()
        };
        let _ = tray.set_tooltip(Some(tooltip));
        if let Some(base) = app.default_window_icon() {
            let icon = build_badged_tray_icon(base, count > 0);
            let _ = tray.set_icon(Some(icon));
        }
    }
    Ok(())
}

#[tauri::command]
fn set_close_behavior(
    app: AppHandle,
    window: WebviewWindow,
    minimize_to_tray: bool,
) -> Result<bool, String> {
    ensure_trusted_caller(&window)?;
    if let Some(state) = app.try_state::<DesktopState>() {
        state.close_to_tray.store(minimize_to_tray, Ordering::SeqCst);
    }
    Ok(minimize_to_tray)
}

fn parse_allowed_shortcut(spec: &str) -> Result<Shortcut, String> {
    match spec {
        "CommandOrControl+Shift+T" => Ok(Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyT)),
        "CommandOrControl+Shift+K" => Ok(Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyK)),
        "CommandOrControl+Alt+T" => Ok(Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyT)),
        _ => Err("Unsupported global hotkey preset.".to_string()),
    }
}

#[tauri::command]
fn set_global_shortcut(
    app: AppHandle,
    window: WebviewWindow,
    shortcut: String,
) -> Result<String, String> {
    ensure_trusted_caller(&window)?;
    let next = parse_allowed_shortcut(&shortcut)?;
    let previous = app
        .try_state::<DesktopState>()
        .and_then(|s| s.active_shortcut.lock().ok().and_then(|g| g.clone()));

    if let Some(prev_spec) = &previous {
        if let Ok(prev_sc) = parse_allowed_shortcut(prev_spec) {
            let _ = app.global_shortcut().unregister(prev_sc);
        }
    }

    if let Err(err) = app.global_shortcut().register(next) {
        // Restore previous shortcut if the newly chosen one conflicts
        if let Some(prev_spec) = &previous {
            if let Ok(prev_sc) = parse_allowed_shortcut(prev_spec) {
                let _ = app.global_shortcut().register(prev_sc);
            }
        }
        return Err(format!("Could not register shortcut (may be in use): {err}"));
    }

    if let Some(state) = app.try_state::<DesktopState>() {
        if let Ok(mut guard) = state.active_shortcut.lock() {
            *guard = Some(shortcut.clone());
        }
    }
    Ok(shortcut)
}

#[tauri::command]
fn show_main_window(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    ensure_trusted_caller(&window)?;
    restore_and_focus_window(&app);
    Ok(())
}

#[tauri::command]
fn navigate_app(app: AppHandle, window: WebviewWindow, route: String) -> Result<(), String> {
    ensure_trusted_caller(&window)?;
    let safe_route = normalize_internal_route(&route)?;
    navigate_main_window(&app, &safe_route);
    Ok(())
}

#[tauri::command]
fn open_external_url(app: AppHandle, window: WebviewWindow, url: String) -> Result<(), String> {
    ensure_trusted_caller(&window)?;
    let safe_url =
        is_safe_external_url(&url).ok_or_else(|| "Only http and https URLs are allowed.".to_string())?;
    app.opener()
        .open_url(safe_url.as_str(), None::<&str>)
        .map_err(|e| format!("Failed to open link: {e}"))
}

#[tauri::command]
fn set_autostart_enabled(
    app: AppHandle,
    window: WebviewWindow,
    enabled: bool,
) -> Result<bool, String> {
    ensure_trusted_caller(&window)?;
    let manager = app.autolaunch();
    let res = if enabled {
        manager.enable()
    } else {
        manager.disable()
    };
    res.map_err(|e| format!("Failed to update startup preference: {e}"))?;

    let actual = manager.is_enabled().unwrap_or(enabled);
    if let Some(state) = app.try_state::<DesktopState>() {
        if let Ok(guard) = state.autostart_item.lock() {
            if let Some(item) = guard.as_ref() {
                let _ = item.set_checked(actual);
            }
        }
    }
    Ok(actual)
}

#[tauri::command]
async fn pick_and_read_attachments(
    app: AppHandle,
    window: WebviewWindow,
    multiple: bool,
) -> Result<Vec<PickedAttachment>, String> {
    ensure_trusted_caller(&window)?;

    let (tx, rx) = std::sync::mpsc::channel();
    let dialog = app
        .dialog()
        .file()
        .set_title(if multiple {
            "Select Task Attachments"
        } else {
            "Select Task Attachment"
        })
        .add_filter("Supported Attachments", ALLOWED_ATTACHMENT_EXTS);

    if multiple {
        dialog.pick_files(move |paths| {
            let _ = tx.send(paths);
        });
    } else {
        dialog.pick_file(move |path| {
            let _ = tx.send(path.map(|p| vec![p]));
        });
    }

    let selected = rx
        .recv()
        .map_err(|_| "File selection dialog was cancelled unexpectedly.".to_string())?;
    let Some(paths) = selected else {
        return Ok(Vec::new());
    };

    let mut picked = Vec::new();
    for file_path in paths.into_iter().take(MAX_MULTI_ATTACHMENTS) {
        let Some(path) = file_path.as_path() else {
            continue;
        };
        let metadata = std::fs::metadata(path)
            .map_err(|e| format!("Could not inspect selected file: {e}"))?;
        if !metadata.is_file() {
            continue;
        }
        if metadata.len() == 0 || metadata.len() > MAX_ATTACHMENT_BYTES {
            return Err("Each attachment must be between 1 byte and 5 MB.".to_string());
        }

        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        if !ALLOWED_ATTACHMENT_EXTS.contains(&ext.as_str()) {
            return Err("Unsupported attachment type. Use JPG, PNG, WebP, GIF, or PDF.".to_string());
        }

        let bytes =
            std::fs::read(path).map_err(|e| format!("Could not read selected file: {e}"))?;
        let name = Path::new(path)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("attachment")
            .to_string();

        picked.push(PickedAttachment {
            name,
            mime_type: mime_for_ext(&ext).to_string(),
            size: bytes.len() as u64,
            base64: BASE64.encode(&bytes),
        });
    }

    Ok(picked)
}

#[tauri::command]
async fn save_csv_dialog(
    app: AppHandle,
    window: WebviewWindow,
    default_filename: String,
    content: String,
) -> Result<bool, String> {
    ensure_trusted_caller(&window)?;

    if content.len() > MAX_CSV_EXPORT_BYTES {
        return Err("CSV export exceeds maximum supported size (20 MB).".to_string());
    }

    // Sanitize default filename to prevent path traversal segments
    let safe_name = Path::new(&default_filename)
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .map(|s| {
            if s.to_ascii_lowercase().ends_with(".csv") {
                s.to_string()
            } else {
                format!("{s}.csv")
            }
        })
        .unwrap_or_else(|| "task-tracker-export.csv".to_string());

    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .set_title("Save CSV Export")
        .set_file_name(&safe_name)
        .add_filter("CSV Files", &["csv"])
        .save_file(move |path| {
            let _ = tx.send(path);
        });

    let selected = rx
        .recv()
        .map_err(|_| "Save dialog was cancelled unexpectedly.".to_string())?;
    let Some(file_path) = selected else {
        return Ok(false);
    };
    let Some(path) = file_path.as_path() else {
        return Err("Selected destination is not a valid local path.".to_string());
    };

    let target_path = if path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.eq_ignore_ascii_case("csv"))
        .unwrap_or(false)
    {
        path.to_path_buf()
    } else {
        path.with_extension("csv")
    };

    std::fs::write(&target_path, content.as_bytes())
        .map_err(|e| format!("Failed to save CSV file: {e}"))?;
    Ok(true)
}

fn build_system_tray(app: &AppHandle) -> tauri::Result<()> {
    let autostart_enabled = app.autolaunch().is_enabled().unwrap_or(false);

    let open_item = MenuItem::with_id(app, "open", "Open Task Tracker", true, None::<&str>)?;
    let my_tasks_item = MenuItem::with_id(app, "my_tasks", "My Tasks", true, None::<&str>)?;
    let chat_item = MenuItem::with_id(app, "team_chat", "Team Chat", true, None::<&str>)?;
    let calendar_item = MenuItem::with_id(app, "calendar", "Calendar", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let updates_item =
        MenuItem::with_id(app, "check_updates", "Check for Updates", true, None::<&str>)?;
    let autostart_item = CheckMenuItem::with_id(
        app,
        "autostart",
        "Launch at Startup",
        true,
        autostart_enabled,
        None::<&str>,
    )?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;

    if let Some(state) = app.try_state::<DesktopState>() {
        if let Ok(mut guard) = state.autostart_item.lock() {
            *guard = Some(autostart_item.clone());
        }
    }

    let menu = Menu::with_items(
        app,
        &[
            &open_item,
            &my_tasks_item,
            &chat_item,
            &calendar_item,
            &sep1,
            &updates_item,
            &autostart_item,
            &sep2,
            &quit_item,
        ],
    )?;

    let mut tray_builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .tooltip("Task Tracker")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => restore_and_focus_window(app),
            "my_tasks" => navigate_main_window(app, "/today"),
            "team_chat" => navigate_main_window(app, "/chat"),
            "calendar" => navigate_main_window(app, "/calendar"),
            "check_updates" => {
                restore_and_focus_window(app);
                let _ = app.emit("desktop://check-updates", ());
            }
            "autostart" => {
                let manager = app.autolaunch();
                let currently_enabled = manager.is_enabled().unwrap_or(false);
                let target = !currently_enabled;
                let res = if target {
                    manager.enable()
                } else {
                    manager.disable()
                };
                let final_state = if res.is_ok() {
                    manager.is_enabled().unwrap_or(target)
                } else {
                    currently_enabled
                };
                if let Some(state) = app.try_state::<DesktopState>() {
                    if let Ok(guard) = state.autostart_item.lock() {
                        if let Some(item) = guard.as_ref() {
                            let _ = item.set_checked(final_state);
                        }
                    }
                }
                let _ = app.emit("desktop://autostart-changed", final_state);
            }
            "quit" => {
                if let Some(state) = app.try_state::<DesktopState>() {
                    state.is_quitting.store(true, Ordering::SeqCst);
                }
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                restore_and_focus_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        tray_builder = tray_builder.icon(icon);
    }

    tray_builder.build(app)?;
    Ok(())
}

fn configure_navigation_guard(app: &AppHandle) {
    let app_handle = app.clone();
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.on_window_event(move |event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let is_quitting = app_handle
                    .try_state::<DesktopState>()
                    .map(|s| s.is_quitting.load(Ordering::SeqCst))
                    .unwrap_or(false);
                let should_hide = app_handle
                    .try_state::<DesktopState>()
                    .map(|s| s.close_to_tray.load(Ordering::SeqCst))
                    .unwrap_or(true);
                if !is_quitting && should_hide {
                    // Minimize to system tray to keep Supabase Realtime active
                    api.prevent_close();
                    if let Some(win) = app_handle.get_webview_window("main") {
                        let _ = win.hide();
                    }
                }
            }
        });
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(DesktopState {
            is_quitting: AtomicBool::new(false),
            close_to_tray: AtomicBool::new(true),
            active_shortcut: Mutex::new(Some("CommandOrControl+Shift+T".to_string())),
            autostart_item: Mutex::new(None),
        })
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            restore_and_focus_window(app);
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--hidden"]),
        ))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        navigate_main_window(app, "/today");
                    }
                })
                .build(),
        )
        .setup(|app| {
            let launched_hidden = std::env::args().any(|arg| arg == "--hidden");
            let app_handle = app.handle().clone();

            let target_url = if cfg!(debug_assertions) {
                WebviewUrl::External(Url::parse(DEV_ORIGIN)?)
            } else {
                WebviewUrl::External(Url::parse(PROD_ORIGIN)?)
            };

            let nav_handle = app_handle.clone();
            tauri::WebviewWindowBuilder::new(app, "main", target_url)
                .title("Task Tracker")
                .inner_size(1280.0, 820.0)
                .min_inner_size(900.0, 600.0)
                .resizable(true)
                .center()
                .visible(!launched_hidden)
                .on_navigation(move |url| {
                    if is_trusted_app_url(url) {
                        return true;
                    }
                    if matches!(url.scheme(), "https" | "http") {
                        let _ = nav_handle
                            .opener()
                            .open_url(url.as_str(), None::<&str>);
                    }
                    false
                })
                .build()?;

            build_system_tray(app.handle())?;
            configure_navigation_guard(app.handle());

            // Register Ctrl+Shift+T global quick-access hotkey without crashing if already taken
            let quick_shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyT);
            if let Err(err) = app.global_shortcut().register(quick_shortcut) {
                eprintln!("Could not register global shortcut Ctrl+Shift+T: {err}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_desktop_info,
            show_main_window,
            set_tray_badge,
            set_close_behavior,
            set_global_shortcut,
            navigate_app,
            open_external_url,
            set_autostart_enabled,
            pick_and_read_attachments,
            save_csv_dialog
        ])
        .run(tauri::generate_context!())
        .expect("error while running Task Tracker desktop application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_trusted_origins() {
        let prod = Url::parse("https://task-tracker-phi-self.vercel.app/today").unwrap();
        assert!(origin_matches(&prod, PROD_ORIGIN));
        assert!(is_trusted_app_url(&prod));

        let spoofed = Url::parse("https://task-tracker-phi-self.vercel.app.evil.com/").unwrap();
        assert!(!origin_matches(&spoofed, PROD_ORIGIN));
        assert!(!is_trusted_app_url(&spoofed));

        let http_downgrade = Url::parse("http://task-tracker-phi-self.vercel.app/").unwrap();
        assert!(!origin_matches(&http_downgrade, PROD_ORIGIN));
    }

    #[test]
    fn validates_safe_external_urls() {
        assert!(is_safe_external_url("https://example.com/docs").is_some());
        assert!(is_safe_external_url("http://example.com").is_some());
        assert!(is_safe_external_url("javascript:alert(1)").is_none());
        assert!(is_safe_external_url("file:///C:/Windows/win.ini").is_none());
        assert!(is_safe_external_url("data:text/html,<script>alert(1)</script>").is_none());
    }

    #[test]
    fn validates_internal_routes() {
        assert_eq!(normalize_internal_route("/today").unwrap(), "/today");
        assert_eq!(normalize_internal_route("/admin/reports").unwrap(), "/admin/reports");
        assert!(normalize_internal_route("//evil.com").is_err());
        assert!(normalize_internal_route("https://evil.com").is_err());
        assert!(normalize_internal_route("/bad\\path").is_err());
        assert!(normalize_internal_route("/bad\npath").is_err());
    }

    #[test]
    fn maps_allowed_mime_types() {
        assert_eq!(mime_for_ext("jpg"), "image/jpeg");
        assert_eq!(mime_for_ext("jpeg"), "image/jpeg");
        assert_eq!(mime_for_ext("png"), "image/png");
        assert_eq!(mime_for_ext("webp"), "image/webp");
        assert_eq!(mime_for_ext("gif"), "image/gif");
        assert_eq!(mime_for_ext("pdf"), "application/pdf");
        assert_eq!(mime_for_ext("exe"), "application/octet-stream");
    }
}

