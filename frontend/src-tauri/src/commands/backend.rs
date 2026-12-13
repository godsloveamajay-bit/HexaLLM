use tauri::{command, AppHandle, Emitter, Manager};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;
use tokio::time::sleep;
use reqwest::Client;

static BACKEND_CHILD: Mutex<Option<CommandChild>> = Mutex::new(None);
static BACKEND_PORT: Mutex<Option<u16>> = Mutex::new(None);
// Serializes backend_start: the setup hook and the frontend both call it, and
// without this they can each spawn a sidecar on a different port.
static START_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

async fn check_backend_health(port: u16) -> bool {
    let client = Client::new();
    let url = format!("http://127.0.0.1:{}/api/v1/health", port);
    match client.get(&url).timeout(Duration::from_secs(2)).send().await {
        Ok(resp) => resp.status().is_success(),
        Err(_) => false,
    }
}

async fn find_free_port() -> Result<u16, String> {
    for port in 8080..9000 {
        if tokio::net::TcpListener::bind(format!("127.0.0.1:{}", port)).await.is_ok() {
            return Ok(port);
        }
    }
    Err("No free port found".to_string())
}

fn set_backend_port(port: u16) {
    *BACKEND_PORT.lock().unwrap() = Some(port);
}

fn get_backend_port() -> Option<u16> {
    *BACKEND_PORT.lock().unwrap()
}

fn clear_backend_port() {
    *BACKEND_PORT.lock().unwrap() = None;
}

fn take_child() -> Option<CommandChild> {
    BACKEND_CHILD.lock().unwrap().take()
}

/// Kill the embedded backend without needing an async runtime. Safe to call
/// from Tauri's exit handler.
pub fn stop_blocking() {
    if let Some(child) = take_child() {
        let _ = child.kill();
    }
    clear_backend_port();
}

fn app_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Cannot resolve app data dir: {e}"))?;
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Cannot create app data dir {}: {e}", dir.display()))?;
    Ok(dir)
}

fn forward_logs(mut rx: tauri::async_runtime::Receiver<CommandEvent>) {
    tauri::async_runtime::spawn(async move {
        while let Some(event) = rx.recv().await {
            match event {
                CommandEvent::Stdout(line) => {
                    log::info!("[backend] {}", String::from_utf8_lossy(&line).trim_end());
                }
                CommandEvent::Stderr(line) => {
                    log::warn!("[backend] {}", String::from_utf8_lossy(&line).trim_end());
                }
                CommandEvent::Terminated(status) => {
                    log::warn!("[backend] exited: {:?}", status.code);
                }
                _ => {}
            }
        }
    });
}

/// Spawn the bundled `hexallm-backend` sidecar. In debug builds, fall back to
/// the in-repo Python venv so `tauri dev` works before the sidecar is built.
fn spawn_backend(app: &AppHandle, port: u16, data_dir: &PathBuf) -> Result<CommandChild, String> {
    let data_dir_str = data_dir.to_string_lossy().to_string();
    let args = vec![
        "--host".to_string(),
        "127.0.0.1".to_string(),
        "--port".to_string(),
        port.to_string(),
        "--data-dir".to_string(),
        data_dir_str.clone(),
    ];

    match app.shell().sidecar("hexallm-backend") {
        Ok(cmd) => {
            let (rx, child) = cmd
                .args(args)
                .env("HEXALLM_DATA_DIR", &data_dir_str)
                .env("PYTHONUNBUFFERED", "1")
                .spawn()
                .map_err(|e| format!("Failed to start embedded backend: {e}"))?;
            forward_logs(rx);
            Ok(child)
        }
        Err(sidecar_err) => spawn_dev_python(app, port, data_dir, sidecar_err.to_string()),
    }
}

#[cfg(debug_assertions)]
fn spawn_dev_python(
    app: &AppHandle,
    port: u16,
    data_dir: &PathBuf,
    sidecar_err: String,
) -> Result<CommandChild, String> {
    // frontend/src-tauri -> repo root -> backend
    let repo_root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(|p| p.parent())
        .ok_or_else(|| "Cannot resolve repo root".to_string())?
        .to_path_buf();
    let backend_dir = repo_root.join("backend");
    let venv_py = if cfg!(windows) {
        backend_dir.join("venv").join("Scripts").join("python.exe")
    } else {
        backend_dir.join("venv").join("bin").join("python")
    };
    let python = if venv_py.exists() {
        venv_py.to_string_lossy().to_string()
    } else if cfg!(windows) {
        "python".to_string()
    } else {
        "python3".to_string()
    };

    log::warn!(
        "embedded backend unavailable ({sidecar_err}); falling back to dev python at {}",
        backend_dir.display()
    );

    let (rx, child) = app
        .shell()
        .command(python)
        .args([
            "desktop_entry.py",
            "--host",
            "127.0.0.1",
            "--port",
            &port.to_string(),
            "--data-dir",
            &data_dir.to_string_lossy().to_string(),
        ])
        .current_dir(backend_dir)
        .env("HEXALLM_DATA_DIR", data_dir.to_string_lossy().to_string())
        .env("PYTHONUNBUFFERED", "1")
        .spawn()
        .map_err(|e| format!("Failed to start dev backend: {e}"))?;
    forward_logs(rx);
    Ok(child)
}

#[cfg(not(debug_assertions))]
fn spawn_dev_python(
    _app: &AppHandle,
    _port: u16,
    _data_dir: &PathBuf,
    sidecar_err: String,
) -> Result<CommandChild, String> {
    Err(format!(
        "The bundled backend could not be launched ({sidecar_err}). Reinstall HexaLLM."
    ))
}

async fn stop_backend_internal() {
    if let Some(child) = take_child() {
        let _ = child.kill();
    }
    clear_backend_port();
}

#[command]
pub async fn backend_start(app_handle: AppHandle) -> Result<u16, String> {
    let _guard = START_LOCK.lock().await;

    if let Some(port) = get_backend_port() {
        if check_backend_health(port).await {
            return Ok(port);
        }
    }

    // A previous child may be alive but unhealthy; make sure only one runs.
    stop_backend_internal().await;

    let port = find_free_port().await?;
    let data_dir = app_data_dir(&app_handle)?;

    let child = spawn_backend(&app_handle, port, &data_dir)?;
    *BACKEND_CHILD.lock().unwrap() = Some(child);

    let mut retries = 60;
    while retries > 0 {
        if check_backend_health(port).await {
            set_backend_port(port);
            let _ = app_handle.emit("backend:ready", port);
            return Ok(port);
        }
        sleep(Duration::from_millis(500)).await;
        retries -= 1;
    }

    stop_backend_internal().await;
    Err("Backend failed to start within timeout".to_string())
}

#[command]
pub async fn backend_stop() -> Result<(), String> {
    stop_backend_internal().await;
    Ok(())
}

#[command]
pub async fn backend_status() -> Result<BackendStatus, String> {
    if let Some(port) = get_backend_port() {
        let healthy = check_backend_health(port).await;
        Ok(BackendStatus {
            running: healthy,
            port: Some(port),
            url: if healthy { Some(format!("http://127.0.0.1:{}", port)) } else { None },
        })
    } else {
        Ok(BackendStatus {
            running: false,
            port: None,
            url: None,
        })
    }
}

#[command]
pub async fn backend_health(port: u16) -> Result<bool, String> {
    Ok(check_backend_health(port).await)
}

#[derive(serde::Serialize, serde::Deserialize)]
pub struct BackendStatus {
    pub running: bool,
    pub port: Option<u16>,
    pub url: Option<String>,
}
