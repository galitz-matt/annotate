use std::fs;
use std::path::PathBuf;

use std::collections::HashMap;
use std::process::Stdio;
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::ipc::{Channel, Response};
use tauri::{AppHandle, Manager, State};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::oneshot;

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Write via a temp file + rename so a crash never leaves a half-written store.
fn atomic_write(path: &PathBuf, data: &str, private: bool) -> Result<(), String> {
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, data).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    if private {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600)).map_err(|e| e.to_string())?;
    }
    #[cfg(not(unix))]
    let _ = private;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// Read a document the user picked. Returned as raw bytes (no JSON encoding).
#[tauri::command]
fn read_file(path: String) -> Result<Response, String> {
    fs::read(&path).map(Response::new).map_err(|e| format!("{path}: {e}"))
}

#[tauri::command]
fn load_doc_store(app: AppHandle, doc_id: String) -> Result<Option<String>, String> {
    if !valid_id(&doc_id) {
        return Err("invalid document id".into());
    }
    let path = data_dir(&app)?.join("annotations").join(format!("{doc_id}.json"));
    match fs::read_to_string(&path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn save_doc_store(app: AppHandle, doc_id: String, data: String) -> Result<(), String> {
    if !valid_id(&doc_id) {
        return Err("invalid document id".into());
    }
    let dir = data_dir(&app)?.join("annotations");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    atomic_write(&dir.join(format!("{doc_id}.json")), &data, false)
}

#[tauri::command]
fn load_settings(app: AppHandle) -> Result<Option<String>, String> {
    let path = data_dir(&app)?.join("settings.json");
    match fs::read_to_string(&path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn save_settings(app: AppHandle, data: String) -> Result<(), String> {
    // Contains the API key, so keep it readable by the owner only.
    atomic_write(&data_dir(&app)?.join("settings.json"), &data, true)
}

/* ---------------------------------------------------------------- Claude CLI */

/// GUI apps on macOS don't inherit the shell PATH, so look in the usual install spots too.
fn find_claude(custom: Option<&str>) -> Option<PathBuf> {
    if let Some(c) = custom.filter(|c| !c.trim().is_empty()) {
        let p = PathBuf::from(c.trim());
        return p.is_file().then_some(p);
    }
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        dirs.push(home.join(".local/bin"));
        dirs.push(home.join(".claude/local"));
        dirs.push(home.join(".npm-global/bin"));
        dirs.push(home.join(".bun/bin"));
        dirs.push(home.join(".nix-profile/bin"));
    }
    for d in ["/opt/homebrew/bin", "/usr/local/bin"] {
        dirs.push(PathBuf::from(d));
    }
    dirs.into_iter().map(|d| d.join("claude")).find(|p| p.is_file())
}

/// Returns the CLI version string, or None if the CLI can't be found/run.
#[tauri::command]
async fn claude_status(custom_path: Option<String>) -> Option<String> {
    let bin = find_claude(custom_path.as_deref())?;
    let out = tokio::time::timeout(
        Duration::from_secs(5),
        Command::new(bin).arg("--version").kill_on_drop(true).output(),
    )
    .await
    .ok()?
    .ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum ChatEvent {
    Text { text: String },
    Done,
    Error { message: String },
}

#[derive(Default)]
struct ChatJobs(Mutex<HashMap<String, oneshot::Sender<()>>>);

/// Runs one stateless `claude -p` turn (no tools, no session persistence) and streams text deltas.
#[tauri::command]
async fn claude_chat(
    jobs: State<'_, ChatJobs>,
    request_id: String,
    custom_path: Option<String>,
    model: String,
    system: String,
    prompt: String,
    on_event: Channel<ChatEvent>,
) -> Result<(), String> {
    let Some(bin) = find_claude(custom_path.as_deref()) else {
        let _ = on_event.send(ChatEvent::Error {
            message: "Claude Code CLI not found. Install it and sign in (see Settings).".into(),
        });
        return Ok(());
    };

    // Empty, throwaway working dir: the CLI has nothing to read even if a tool were enabled.
    let cwd = std::env::temp_dir().join(format!("annotate-claude-{request_id}"));
    std::fs::create_dir_all(&cwd).map_err(|e| e.to_string())?;

    let mut cmd = Command::new(bin);
    cmd.args([
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--tools",
        "",
        "--strict-mcp-config",
        "--no-session-persistence",
        "--setting-sources",
        "",
        "--disable-slash-commands",
    ])
    .args(["--model", &model, "--system-prompt", &system])
    .current_dir(&cwd)
    .env("CLAUDE_CODE_DISABLE_CLAUDE_MDS", "1")
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .kill_on_drop(true);

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            let _ = std::fs::remove_dir_all(&cwd);
            let _ = on_event.send(ChatEvent::Error { message: format!("Could not start claude: {e}") });
            return Ok(());
        }
    };

    let (cancel_tx, mut cancel_rx) = oneshot::channel();
    jobs.0.lock().unwrap().insert(request_id.clone(), cancel_tx);

    // Prompt goes over stdin so large passages never hit argv limits.
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(prompt.as_bytes()).await;
        drop(stdin);
    }
    let stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    let stderr_task = tokio::spawn(async move {
        let mut buf = String::new();
        let _ = (&mut stderr).take(8192).read_to_string(&mut buf).await;
        buf
    });

    let mut lines = BufReader::new(stdout).lines();
    let mut failure: Option<String> = None;
    let mut streamed = false;
    let mut cancelled = false;

    loop {
        tokio::select! {
            _ = &mut cancel_rx => { cancelled = true; break; }
            line = lines.next_line() => {
                let Ok(Some(line)) = line else { break };
                let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
                match v["type"].as_str() {
                    Some("stream_event") => {
                        let d = &v["event"]["delta"];
                        if v["event"]["type"] == "content_block_delta" && d["type"] == "text_delta" {
                            if let Some(t) = d["text"].as_str() {
                                streamed = true;
                                let _ = on_event.send(ChatEvent::Text { text: t.to_string() });
                            }
                        }
                    }
                    Some("result") => {
                        if v["is_error"].as_bool().unwrap_or(false) {
                            failure = Some(v["result"].as_str().unwrap_or("Claude returned an error").to_string());
                        } else if !streamed {
                            if let Some(t) = v["result"].as_str() {
                                let _ = on_event.send(ChatEvent::Text { text: t.to_string() });
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
    }

    jobs.0.lock().unwrap().remove(&request_id);
    if cancelled {
        let _ = child.kill().await;
    } else {
        let status = child.wait().await.ok();
        if failure.is_none() && !status.map(|s| s.success()).unwrap_or(false) {
            let err = stderr_task.await.unwrap_or_default();
            failure = Some(if err.trim().is_empty() {
                "Claude exited unexpectedly. Check that you're signed in (run `claude` in a terminal).".into()
            } else {
                err.trim().to_string()
            });
        }
    }
    let _ = std::fs::remove_dir_all(&cwd);
    let _ = on_event.send(match failure {
        Some(message) => ChatEvent::Error { message },
        None => ChatEvent::Done,
    });
    Ok(())
}

#[tauri::command]
fn claude_cancel(jobs: State<'_, ChatJobs>, request_id: String) {
    if let Some(tx) = jobs.0.lock().unwrap().remove(&request_id) {
        let _ = tx.send(());
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(ChatJobs::default())
        .invoke_handler(tauri::generate_handler![
            read_file,
            load_doc_store,
            save_doc_store,
            load_settings,
            save_settings,
            claude_status,
            claude_chat,
            claude_cancel
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
