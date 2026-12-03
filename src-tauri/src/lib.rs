mod vault;

#[cfg(desktop)]
use tauri::{
    menu::{MenuBuilder, MenuItemBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    WebviewWindow, WindowEvent, WebviewUrl, WebviewWindowBuilder,
};
#[cfg(desktop)]
use tauri::Manager;
use std::sync::Mutex;
use std::time::{Instant, Duration};
use tauri_plugin_notification::NotificationExt;

struct NotificationState(Mutex<Option<Instant>>);
#[cfg(windows)]
use windows_sys::Win32::UI::WindowsAndMessaging::{
    SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER,
};

/* ─── 悬挂窗口 ─── */
#[cfg(desktop)]
const PROGRESS_LABEL: &str = "popout-progress";
#[cfg(desktop)]
const PROGRESS_PANEL_LABEL: &str = "popout-progress-panel";
#[cfg(desktop)]
const PROGRESS_ROUTE: &str = "/popout/progress";
#[cfg(desktop)]
const PROGRESS_PANEL_ROUTE: &str = "/popout/progress-panel";
#[cfg(desktop)]
const PROGRESS_WIDTH: f64 = 420.0;
#[cfg(desktop)]
const PROGRESS_BAR_HEIGHT: f64 = 48.0;
#[cfg(desktop)]
const PROGRESS_PANEL_HEIGHT: f64 = 440.0;

#[cfg(desktop)]
fn build_popout_window(
    app: &tauri::AppHandle,
    label: &str,
    route: String,
    w: f64,
    h: f64,
    decorations: bool,
    resizable: bool,
    focused: bool,
    visible: bool,
    position: Option<(f64, f64)>,
) -> Result<WebviewWindow, String> {
    let url = WebviewUrl::App(format!("index.html?popout_route={}", route).into());
    let mut builder = WebviewWindowBuilder::new(app, label, url)
        .title("Ω Notes")
        .inner_size(w, h)
        .focused(focused)
        .visible(visible)
        .always_on_top(true)
        .resizable(resizable)
        .maximizable(resizable)
        .decorations(decorations)
        .transparent(true);

    if !decorations {
        builder = builder.shadow(false).skip_taskbar(true);
    }

    if let Some((x, y)) = position {
        builder = builder.position(x, y);
    }

    builder.build().map_err(|e| e.to_string())
}

#[cfg(desktop)]
fn ensure_progress_panel_window(
    app: &tauri::AppHandle,
    x: f64,
    y: f64,
) -> Result<(), String> {
    if app.get_webview_window(PROGRESS_PANEL_LABEL).is_some() {
        return Ok(());
    }

    build_popout_window(
        app,
        PROGRESS_PANEL_LABEL,
        PROGRESS_PANEL_ROUTE.to_string(),
        PROGRESS_WIDTH,
        PROGRESS_PANEL_HEIGHT,
        false,
        false,
        false,
        false,
        Some((x, y)),
    )?;

    Ok(())
}

#[cfg(desktop)]
fn apply_window_geometry(
    win: &WebviewWindow,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    order: Option<&str>,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        let _ = order;
        let hwnd = win.hwnd().map_err(|e| e.to_string())?;
        let scale_factor = win.scale_factor().map_err(|e| e.to_string())?;
        let width = ((w * scale_factor).round() as i32).max(1);
        let height = ((h * scale_factor).round() as i32).max(1);
        let x = x.round() as i32;
        let y = y.round() as i32;
        let result = unsafe {
            SetWindowPos(
                hwnd.0 as _,
                std::ptr::null_mut(),
                x,
                y,
                width,
                height,
                SWP_NOACTIVATE | SWP_NOZORDER,
            )
        };
        if result == 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        Ok(())
    }

    #[cfg(not(windows))]
    {
        let position = tauri::PhysicalPosition::new(x.round() as i32, y.round() as i32);
        let size = tauri::LogicalSize::new(w, h);

        match order {
            Some("size-first") => {
                win.set_size(size).map_err(|e| e.to_string())?;
                win.set_position(position).map_err(|e| e.to_string())?;
            }
            _ => {
                win.set_position(position).map_err(|e| e.to_string())?;
                win.set_size(size).map_err(|e| e.to_string())?;
            }
        }

        Ok(())
    }
}

#[cfg(desktop)]
#[tauri::command]
async fn open_popout(app: tauri::AppHandle, kind: String, note_id: Option<String>) -> Result<(), String> {
    let (label, route, w, h, decorations, resizable) = match kind.as_str() {
        "progress" => (PROGRESS_LABEL, PROGRESS_ROUTE.to_string(), PROGRESS_WIDTH, PROGRESS_BAR_HEIGHT, false, false),
        "note"  => {
            let id = note_id.unwrap_or_default();
            ("popout-note", format!("/popout/note/{}", id), 520.0, 700.0, false, true)
        }
        _ => return Err("Unknown popout kind".into()),
    };

    // 如果窗口已存在 → 聚焦
    if let Some(win) = app.get_webview_window(label) {
        let _ = win.show();
        let _ = win.unminimize();
        if kind.as_str() != "progress" {
            let _ = win.set_focus();
        }
        return Ok(());
    }

    let mut position = None;
    if kind.as_str() == "progress" {
        if let Ok(Some(monitor)) = app.primary_monitor() {
            let scale_factor = monitor.scale_factor() as f64;
            let work_area = monitor.work_area();
            let target_x =
                (work_area.position.x as f64 / scale_factor) + (work_area.size.width as f64 / scale_factor) - w - 24.0;
            // 使用 work area，避免被 Windows 任务栏或多屏偏移坐标干扰
            let target_y =
                (work_area.position.y as f64 / scale_factor) + (work_area.size.height as f64 / scale_factor) - h - 12.0;
            position = Some((target_x, target_y));
        }
    }

    build_popout_window(
        &app,
        label,
        route,
        w,
        h,
        decorations,
        resizable,
        kind.as_str() != "progress",
        kind.as_str() != "progress",
        position,
    )?;

    if kind.as_str() == "progress" {
        if let Some((x, y)) = position {
            let panel_y = y - PROGRESS_PANEL_HEIGHT;
            let _ = ensure_progress_panel_window(&app, x, panel_y);
        }
    }
    Ok(())
}

#[cfg(desktop)]
#[tauri::command]
async fn show_progress_panel(app: tauri::AppHandle, x: f64, y: f64) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(PROGRESS_PANEL_LABEL) {
        apply_window_geometry(&win, x, y, PROGRESS_WIDTH, PROGRESS_PANEL_HEIGHT, Some("position-first"))?;
        let _ = win.unminimize();
        let _ = win.show();
        return Ok(());
    }

    build_popout_window(
        &app,
        PROGRESS_PANEL_LABEL,
        PROGRESS_PANEL_ROUTE.to_string(),
        PROGRESS_WIDTH,
        PROGRESS_PANEL_HEIGHT,
        false,
        false,
        false,
        true,
        Some((x, y)),
    )?;
    Ok(())
}

#[cfg(desktop)]
#[tauri::command]
async fn hide_progress_panel(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(PROGRESS_PANEL_LABEL) {
        win.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(desktop)]
#[tauri::command]
async fn resize_popout(app: tauri::AppHandle, label: String, w: f64, h: f64) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(&label) {
        let size = tauri::LogicalSize::new(w, h);
        win.set_size(size).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 原子化窗口几何操作：
/// - Windows: 通过单次 SetWindowPos 同时完成移动 + 缩放，并显式禁止激活窗口
/// - 其他平台: 退回原有的顺序型 size/position 更新
#[cfg(desktop)]
#[tauri::command]
async fn update_popout_geometry(
    app: tauri::AppHandle,
    label: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    _order: Option<String>,
) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(&label) {
        apply_window_geometry(&win, x, y, w, h, _order.as_deref())?;
    }
    Ok(())
}

#[cfg(desktop)]
#[tauri::command]
async fn close_popout(app: tauri::AppHandle, label: String) -> Result<(), String> {
    if label == PROGRESS_LABEL {
        if let Some(panel) = app.get_webview_window(PROGRESS_PANEL_LABEL) {
            panel.destroy().map_err(|e| e.to_string())?;
        }
    }
    if let Some(win) = app.get_webview_window(&label) {
        win.destroy().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn trigger_countdown_notification(
    app: tauri::AppHandle,
    state: tauri::State<'_, NotificationState>,
    title: String,
    body: String,
) -> Result<(), String> {
    let mut last_notify = state.0.lock().unwrap();
    let now = Instant::now();
    if let Some(last) = *last_notify {
        if now.duration_since(last) < Duration::from_secs(5) {
            return Ok(());
        }
    }
    *last_notify = Some(now);

    let _ = app
        .notification()
        .builder()
        .title(title)
        .body(body)
        .show();

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.center();
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![
            open_popout,
            resize_popout,
            close_popout,
            update_popout_geometry,
            hide_progress_panel,
            show_progress_panel,
            trigger_countdown_notification,
            vault::vault_read,
            vault::vault_commit,
            vault::vault_legacy_files,
        ]);

    #[cfg(mobile)]
    let builder = builder.invoke_handler(tauri::generate_handler![
        trigger_countdown_notification,
        vault::vault_read,
        vault::vault_commit,
        vault::vault_legacy_files,
    ]);

    let builder = builder
        .manage(NotificationState(Mutex::new(None)))
        .manage(vault::Vault::default())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            // 开发模式日志
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            // 全局快捷键 + 自启（仅桌面端）
            #[cfg(desktop)]
            {
                app.handle().plugin(
                    tauri_plugin_global_shortcut::Builder::new().build(),
                )?;
                app.handle().plugin(
                    tauri_plugin_autostart::init(
                        tauri_plugin_autostart::MacosLauncher::LaunchAgent,
                        None,
                    ),
                )?;
            }

            // ─── 系统托盘 ───
            #[cfg(desktop)]
            {
                let show = MenuItemBuilder::with_id("show", "显示 Ω Notes").build(app)?;
                let float_progress = MenuItemBuilder::with_id("float-progress", "🚀 桌面微件").build(app)?;
                let quit = MenuItemBuilder::with_id("quit", "退出").build(app)?;
                let menu = MenuBuilder::new(app)
                    .items(&[&show, &float_progress, &quit])
                    .build()?;

                TrayIconBuilder::new()
                    .icon(app.default_window_icon().unwrap().clone())
                    .tooltip("Ω Notes")
                    .menu(&menu)
                    .show_menu_on_left_click(false)
                    .on_menu_event(|app, event| match event.id().as_ref() {
                        "show" => {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.center();
                                let _ = window.show();
                                let _ = window.unminimize();
                                let _ = window.set_focus();
                            }
                        }
                        "float-progress" => {
                            let handle = app.clone();
                            tauri::async_runtime::spawn(async move {
                                let _ = open_popout(handle, "progress".into(), None).await;
                            });
                        }
                        "quit" => {
                            app.exit(0);
                        }
                        _ => {}
                    })
                    // 双击托盘图标 → 恢复窗口
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            let app = tray.app_handle();
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.center();
                                let _ = window.show();
                                let _ = window.unminimize();
                                let _ = window.set_focus();
                            }
                        }
                    })
                    .build(app)?;
            }

            Ok(())
        });

    #[cfg(desktop)]
    let builder = builder.on_window_event(|window, event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            if window.label() == "main" {
                api.prevent_close();
                let _ = window.hide();
            }
        }
    });

    builder
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

