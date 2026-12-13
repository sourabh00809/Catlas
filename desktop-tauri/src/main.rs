// Code Atlas desktop shell — Tauri 2 proof of concept.
//
// The shell deliberately reuses the existing Python/FastAPI backend and the
// built React frontend. It finds a free loopback port, starts
// `python -m app.main` from `backend/`, waits for the port to accept
// connections, then lets the loading page navigate to the backend origin.
// The child process is killed when the window/shell exits.
//
// What this proves (or disproves) for phase A:
//   * WebView2 can render the real app and switch graph views.
//   * Process supervision and startup sequencing can live in Rust.
//   * Desktop memory is dominated by the webview + Python, not by Electron's
//     Node main process and its helpers.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{Manager, RunEvent, State};

const STARTUP_TIMEOUT: Duration = Duration::from_secs(90);
const POLL_INTERVAL: Duration = Duration::from_millis(120);

#[derive(Clone, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
enum BackendStatus {
    Starting {
        url: String,
        port: u16,
        log_path: String,
    },
    Ready {
        url: String,
        port: u16,
        log_path: String,
        startup_ms: u64,
    },
    Failed {
        error: String,
        log_path: String,
        excerpt: String,
    },
}

struct Backend {
    port: u16,
    url: String,
    log_path: PathBuf,
    status: Mutex<BackendStatus>,
    child: Mutex<Option<Child>>,
}

impl Backend {
    fn launch(app: &tauri::AppHandle) -> Arc<Self> {
        let preferred = std::env::var("CODE_ATLAS_PORT")
            .ok()
            .and_then(|value| value.parse::<u16>().ok())
            .filter(|port| *port > 0)
            .unwrap_or(8756);
        let port = find_free_port(preferred);
        let url = format!("http://127.0.0.1:{port}");
        let log_path = log_file_path(app);

        // Development escape hatch: attach to an already-running backend instead
        // of spawning one. The loading page navigates to it exactly like a
        // spawned backend.
        if let Ok(existing) = std::env::var("CODE_ATLAS_BACKEND_URL") {
            let existing = existing.trim().trim_end_matches('/').to_string();
            if !existing.is_empty() {
                let port = existing
                    .rsplit(':')
                    .next()
                    .and_then(|value| value.parse::<u16>().ok())
                    .unwrap_or(port);
                return Arc::new(Self {
                    port,
                    url: existing.clone(),
                    log_path: log_path.clone(),
                    status: Mutex::new(BackendStatus::Ready {
                        url: existing,
                        port,
                        log_path: log_path.to_string_lossy().into_owned(),
                        startup_ms: 0,
                    }),
                    child: Mutex::new(None),
                });
            }
        }

        let backend = Arc::new(Self {
            port,
            url: url.clone(),
            log_path: log_path.clone(),
            status: Mutex::new(BackendStatus::Starting {
                url,
                port,
                log_path: log_path.to_string_lossy().into_owned(),
            }),
            child: Mutex::new(None),
        });

        match spawn_backend(port, &log_path) {
            Ok(child) => {
                *backend.child.lock().unwrap() = Some(child);
                let monitor = Arc::clone(&backend);
                thread::spawn(move || monitor.wait_until_ready());
            }
            Err(error) => backend.fail(error),
        }

        backend
    }

    fn wait_until_ready(self: Arc<Self>) {
        let started = Instant::now();
        let address = SocketAddr::from((Ipv4Addr::LOCALHOST, self.port));

        loop {
            if TcpStream::connect_timeout(&address, Duration::from_millis(250)).is_ok() {
                let startup_ms = started.elapsed().as_millis() as u64;
                *self.status.lock().unwrap() = BackendStatus::Ready {
                    url: self.url.clone(),
                    port: self.port,
                    log_path: self.log_path.to_string_lossy().into_owned(),
                    startup_ms,
                };
                return;
            }

            let exited = {
                let mut guard = self.child.lock().unwrap();
                match guard.as_mut() {
                    Some(child) => match child.try_wait() {
                        Ok(Some(status)) => Some(format!(
                            "The Python backend exited before it was ready ({status})."
                        )),
                        Ok(None) => None,
                        Err(error) => {
                            Some(format!("Could not query the backend process: {error}"))
                        }
                    },
                    None => Some("The Python backend is not running.".to_string()),
                }
            };
            if let Some(error) = exited {
                self.fail(error);
                return;
            }

            if started.elapsed() > STARTUP_TIMEOUT {
                self.fail(format!(
                    "Timed out after {}s waiting for the local analysis engine.",
                    STARTUP_TIMEOUT.as_secs()
                ));
                return;
            }
            thread::sleep(POLL_INTERVAL);
        }
    }

    fn fail(&self, error: String) {
        let log_path = self.log_path.to_string_lossy().into_owned();
        *self.status.lock().unwrap() = BackendStatus::Failed {
            error,
            log_path,
            excerpt: tail_of_log(&self.log_path, 15),
        };
    }

    /// Stop the backend and everything it started. `taskkill /T` is what the
    /// Electron shell uses; `Child::kill` alone would leave grandchildren
    /// (for example an in-flight TypeScript helper) running on Windows.
    fn shutdown(&self) {
        let child = self.child.lock().unwrap().take();
        let Some(mut child) = child else {
            return;
        };
        let pid = child.id().to_string();

        #[cfg(windows)]
        {
            let _ = command_for("taskkill")
                .args(["/PID", pid.as_str(), "/T", "/F"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }

        let _ = child.kill();
        let _ = child.wait();
    }
}

fn log_file_path(app: &tauri::AppHandle) -> PathBuf {
    let directory = app
        .path()
        .app_log_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("catlas"));
    let _ = std::fs::create_dir_all(&directory);
    directory.join("backend.log")
}

fn tail_of_log(path: &Path, lines: usize) -> String {
    let Ok(text) = std::fs::read_to_string(path) else {
        return String::new();
    };
    let collected: Vec<&str> = text.lines().filter(|line| !line.trim().is_empty()).collect();
    collected[collected.len().saturating_sub(lines)..].join("\n")
}

fn spawn_backend(port: u16, log_path: &Path) -> Result<Child, String> {
    let root = repo_root();
    let backend_dir = root.join("backend");
    if !backend_dir.is_dir() {
        return Err(format!(
            "Backend directory not found at {}. Set CODE_ATLAS_REPO_ROOT to the checkout.",
            backend_dir.display()
        ));
    }

    let python = find_python(&backend_dir);
    // Truncate per launch: a stale log would make failure excerpts misleading.
    let log = std::fs::OpenOptions::new()
        .create(true)
        .truncate(true)
        .write(true)
        .open(log_path)
        .map_err(|error| format!("Could not open {}: {error}", log_path.display()))?;
    let log_err = log
        .try_clone()
        .map_err(|error| format!("Could not open {}: {error}", log_path.display()))?;

    command_for(&python)
        .args(["-m", "app.main"])
        .current_dir(&backend_dir)
        .env("CODE_ATLAS_HOST", "127.0.0.1")
        .env("CODE_ATLAS_PORT", port.to_string())
        .stdin(Stdio::null())
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(log_err))
        .spawn()
        .map_err(|error| format!("Could not start {python}: {error}"))
}

fn find_python(backend_dir: &Path) -> String {
    if let Some(value) = std::env::var_os("CODE_ATLAS_PYTHON") {
        let value = value.to_string_lossy().trim().to_string();
        if !value.is_empty() {
            return value;
        }
    }

    let candidates = if cfg!(windows) {
        vec![backend_dir.join(".venv").join("Scripts").join("python.exe")]
    } else {
        vec![
            backend_dir.join(".venv").join("bin").join("python"),
            backend_dir.join(".venv").join("bin").join("python3"),
        ]
    };
    for candidate in candidates {
        if candidate.is_file() {
            return candidate.to_string_lossy().into_owned();
        }
    }

    if cfg!(windows) {
        "python".to_string()
    } else {
        "python3".to_string()
    }
}

fn repo_root() -> PathBuf {
    if let Some(value) = std::env::var_os("CODE_ATLAS_REPO_ROOT") {
        return PathBuf::from(value);
    }
    // The development build lives in <repo>/desktop-tauri; the POC runs from
    // the checkout, not from an installed bundle.
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."))
}

fn find_free_port(preferred: u16) -> u16 {
    if let Ok(listener) = TcpListener::bind(("127.0.0.1", preferred)) {
        let port = listener
            .local_addr()
            .map(|address| address.port())
            .unwrap_or(preferred);
        drop(listener);
        return port;
    }
    TcpListener::bind(("127.0.0.1", 0))
        .and_then(|listener| listener.local_addr())
        .map(|address| address.port())
        .unwrap_or(preferred)
}

fn command_for(program: &str) -> Command {
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

#[tauri::command]
fn backend_status(backend: State<'_, Arc<Backend>>) -> BackendStatus {
    backend.status.lock().unwrap().clone()
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let backend = Backend::launch(app.handle());
            app.manage(backend);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![backend_status])
        .build(tauri::generate_context!())
        .expect("failed to build the Code Atlas window")
        .run(|app, event| {
            if matches!(event, RunEvent::Exit) {
                app.state::<Arc<Backend>>().shutdown();
            }
        });
}
