use crate::AppState;
use tauri::{AppHandle, Manager, State, Url};
use tauri::{LogicalPosition, LogicalSize, WebviewUrl};

const BROWSER_LABEL: &str = "wmux_browser";

fn parse_url(url: &str) -> Result<Url, String> {
    Url::parse(url).map_err(|e| format!("invalid url '{url}': {e}"))
}

/// Create the child webview if it does not exist, then navigate + position it.
#[tauri::command]
pub async fn browser_open(
    app: AppHandle,
    state: State<'_, AppState>,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    let parsed = parse_url(&url)?;

    if let Some(webview) = app.get_webview(BROWSER_LABEL) {
        webview.set_position(LogicalPosition::new(x, y)).map_err(|e| e.to_string())?;
        webview.set_size(LogicalSize::new(width, height)).map_err(|e| e.to_string())?;
        webview.navigate(parsed).map_err(|e| e.to_string())?;
        let _ = webview.show();
        return Ok(());
    }

    let window = app
        .get_window("main")
        .ok_or_else(|| "main window not found".to_string())?;

    let builder = tauri::webview::WebviewBuilder::new(
        BROWSER_LABEL,
        WebviewUrl::External(parsed),
    );
    window
        .add_child(
            builder,
            LogicalPosition::new(x, y),
            LogicalSize::new(width, height),
        )
        .map_err(|e| format!("failed to create browser webview: {e}"))?;

    state.browser_open.store(true, std::sync::atomic::Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub async fn browser_navigate(app: AppHandle, url: String) -> Result<(), String> {
    let parsed = parse_url(&url)?;
    let webview = app
        .get_webview(BROWSER_LABEL)
        .ok_or_else(|| "browser webview not open".to_string())?;
    webview.navigate(parsed).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn browser_set_bounds(
    app: AppHandle,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    if let Some(webview) = app.get_webview(BROWSER_LABEL) {
        webview.set_position(LogicalPosition::new(x, y)).map_err(|e| e.to_string())?;
        webview.set_size(LogicalSize::new(width, height)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn browser_show(app: AppHandle) -> Result<(), String> {
    if let Some(webview) = app.get_webview(BROWSER_LABEL) {
        webview.show().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn browser_hide(app: AppHandle) -> Result<(), String> {
    if let Some(webview) = app.get_webview(BROWSER_LABEL) {
        webview.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn browser_close(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    if let Some(webview) = app.get_webview(BROWSER_LABEL) {
        webview.close().map_err(|e| e.to_string())?;
    }
    state.browser_open.store(false, std::sync::atomic::Ordering::SeqCst);
    Ok(())
}

fn eval_browser(app: &AppHandle, js: &str) -> Result<(), String> {
    let webview = app
        .get_webview(BROWSER_LABEL)
        .ok_or_else(|| "browser webview not open".to_string())?;
    webview.eval(js).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn browser_back(app: AppHandle) -> Result<(), String> {
    eval_browser(&app, "window.history.back()")
}

#[tauri::command]
pub async fn browser_forward(app: AppHandle) -> Result<(), String> {
    eval_browser(&app, "window.history.forward()")
}

#[tauri::command]
pub async fn browser_reload(app: AppHandle) -> Result<(), String> {
    eval_browser(&app, "window.location.reload()")
}
