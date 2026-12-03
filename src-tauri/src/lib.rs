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

/* ------------------------------------------------------------ AI CLI providers */

#[derive(Clone, Copy, PartialEq)]
enum Provider {
    Claude,
    Codex,
}

impl Provider {
    fn parse(s: &str) -> Result<Self, String> {
        match s {
            "claude" => Ok(Self::Claude),
            "codex" => Ok(Self::Codex),
            other => Err(format!("unknown AI provider: {other}")),
        }
    }
    fn binary(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Codex => "codex",
        }
    }
    fn label(self) -> &'static str {
        match self {
            Self::Claude => "Claude Code",
            Self::Codex => "Codex",
        }
    }
}

/// GUI apps on macOS don't inherit the shell PATH, so look in the usual install spots too.
fn find_binary(provider: Provider, custom: Option<&str>) -> Option<PathBuf> {
    if let Some(c) = custom.filter(|c| !c.trim().is_empty()) {
        let p = PathBuf::from(c.trim());
        return p.is_file().then_some(p);
    }
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    let home = std::env::var_os("HOME").map(PathBuf::from);
    if let Some(home) = &home {
        for d in [".local/bin", ".claude/local", ".npm-global/bin", ".bun/bin", ".nix-profile/bin"] {
            dirs.push(home.join(d));
        }
    }
    for d in ["/opt/homebrew/bin", "/usr/local/bin"] {
        dirs.push(PathBuf::from(d));
    }
    // The ChatGPT desktop app ships its own Codex CLI that shares the user's ChatGPT sign-in.
    if provider == Provider::Codex {
        let rel = "ChatGPT.app/Contents/Resources/codex-cli/bin";
        dirs.push(PathBuf::from("/Applications").join(rel));
        if let Some(home) = &home {
            dirs.push(home.join("Applications").join(rel));
        }
    }
    dirs.into_iter().map(|d| d.join(provider.binary())).find(|p| p.is_file())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProviderStatus {
    /// CLI version string, or None if the CLI can't be found/run.
    version: Option<String>,
    /// Sign-in summary where the CLI can report it cheaply (Codex).
    login: Option<String>,
    /// False when the CLI reports it is not signed in.
    signed_in: Option<bool>,
}

async fn run_quick(bin: &PathBuf, args: &[&str]) -> Option<(bool, String)> {
    let out = tokio::time::timeout(
        Duration::from_secs(8),
        Command::new(bin).args(args).kill_on_drop(true).output(),
    )
    .await
    .ok()?
    .ok()?;
    let mut text = String::from_utf8_lossy(&out.stdout).to_string();
    text.push_str(&String::from_utf8_lossy(&out.stderr));
    Some((out.status.success(), text.trim().to_string()))
}

#[tauri::command]
async fn ai_status(provider: String, custom_path: Option<String>) -> Result<ProviderStatus, String> {
    let provider = Provider::parse(&provider)?;
    let none = ProviderStatus { version: None, login: None, signed_in: None };
    let Some(bin) = find_binary(provider, custom_path.as_deref()) else { return Ok(none) };
    let Some((ok, version)) = run_quick(&bin, &["--version"]).await else { return Ok(none) };
    if !ok {
        return Ok(none);
    }
    let (login, signed_in) = match provider {
        Provider::Codex => match run_quick(&bin, &["login", "status"]).await {
            // `codex login status` exits non-zero when signed out.
            Some((ok, text)) => (Some(text), Some(ok)),
            None => (None, None),
        },
        Provider::Claude => (None, None),
    };
    Ok(ProviderStatus { version: Some(version), login, signed_in })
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

/// Runs one stateless, tool-less CLI turn and streams the answer back.
#[tauri::command]
async fn ai_chat(
    jobs: State<'_, ChatJobs>,
    request_id: String,
    provider: String,
    custom_path: Option<String>,
    model: String,
    system: String,
    prompt: String,
    on_event: Channel<ChatEvent>,
) -> Result<(), String> {
    let provider = Provider::parse(&provider)?;
    let Some(bin) = find_binary(provider, custom_path.as_deref()) else {
        let _ = on_event.send(ChatEvent::Error {
            message: format!("{} CLI not found. Install it and sign in (see Settings).", provider.label()),
        });
        return Ok(());
    };

    // Empty, throwaway working dir: the CLI has nothing to read even if a tool were enabled.
    let cwd = std::env::temp_dir().join(format!("annotate-ai-{request_id}"));
    std::fs::create_dir_all(&cwd).map_err(|e| e.to_string())?;
    let cwd_str = cwd.to_string_lossy().to_string();

    let mut cmd = Command::new(bin);
    let stdin_text = match provider {
        Provider::Claude => {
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
            .env("CLAUDE_CODE_DISABLE_CLAUDE_MDS", "1");
            prompt
        }
        Provider::Codex => {
            cmd.args([
                "exec",
                "--json",
                "--ephemeral",
                "--skip-git-repo-check",
                "--ignore-user-config",
                "--ignore-rules",
                "-s",
                "read-only",
                "-C",
                &cwd_str,
            ]);
            for f in ["apps", "plugins", "hooks", "computer_use", "browser_use", "in_app_browser"] {
                cmd.args(["--disable", f]);
            }
            if !model.trim().is_empty() {
                cmd.args(["-m", model.trim()]);
            }
            cmd.arg("-");
            // Codex has no system-prompt flag, so the instructions lead the prompt.
            format!("{system}\n\nDo not run commands or use any tools; answer only from the text below.\n\n---\n\n{prompt}")
        }
    };
    cmd.current_dir(&cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            let _ = std::fs::remove_dir_all(&cwd);
            let _ = on_event.send(ChatEvent::Error { message: format!("Could not start {}: {e}", provider.label()) });
            return Ok(());
        }
    };

    let (cancel_tx, mut cancel_rx) = oneshot::channel();
    jobs.0.lock().unwrap().insert(request_id.clone(), cancel_tx);

    // Prompt goes over stdin so large passages never hit argv limits.
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(stdin_text.as_bytes()).await;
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
    let mut finished = false;

    loop {
        tokio::select! {
            _ = &mut cancel_rx => { cancelled = true; break; }
            line = lines.next_line() => {
                let Ok(Some(line)) = line else { break };
                let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
                match provider {
                    Provider::Claude => match v["type"].as_str() {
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
                    },
                    Provider::Codex => match v["type"].as_str() {
                        Some("item.started") | Some("item.completed") => {
                            let item = &v["item"];
                            match item["type"].as_str() {
                                Some("agent_message") if v["type"] == "item.completed" => {
                                    if let Some(t) = item["text"].as_str() {
                                        // Codex delivers whole messages; separate multiples.
                                        let text = if streamed { format!("\n\n{t}") } else { t.to_string() };
                                        streamed = true;
                                        let _ = on_event.send(ChatEvent::Text { text });
                                    }
                                }
                                // Reasoning summaries and plain messages are fine; anything that acts is not.
                                Some("agent_message") | Some("reasoning") | None => {}
                                Some(other) => {
                                    failure = Some(format!(
                                        "Codex tried to use a tool ({other}), which Annotate doesn't allow. Try asking again."
                                    ));
                                    break;
                                }
                            }
                        }
                        Some("turn.failed") => {
                            failure = Some(
                                v["error"]["message"].as_str().unwrap_or("Codex reported a failure").to_string(),
                            );
                        }
                        Some("error") => {
                            // Codex also emits transient "reconnecting" errors; only keep the latest.
                            failure = Some(v["message"].as_str().unwrap_or("Codex reported an error").to_string());
                        }
                        Some("turn.completed") => {
                            finished = true;
                            failure = None;
                        }
                        _ => {}
                    },
                }
            }
        }
    }

    jobs.0.lock().unwrap().remove(&request_id);
    if cancelled || (failure.is_some() && provider == Provider::Codex && !finished) {
        let _ = child.kill().await;
    } else {
        let status = child.wait().await.ok();
        if failure.is_none() && !status.map(|s| s.success()).unwrap_or(false) {
            let err = stderr_task.await.unwrap_or_default();
            failure = Some(if err.trim().is_empty() {
                format!(
                    "{} exited unexpectedly. Check that you're signed in (run `{}` in a terminal).",
                    provider.label(),
                    provider.binary()
                )
            } else {
                err.trim().to_string()
            });
        }
    }
    let _ = std::fs::remove_dir_all(&cwd);
    // Always finish the stream (also on cancel) so the frontend's promise settles.
    let _ = on_event.send(match failure {
        Some(message) => ChatEvent::Error { message },
        None => ChatEvent::Done,
    });
    Ok(())
}

#[tauri::command]
fn ai_cancel(jobs: State<'_, ChatJobs>, request_id: String) {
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
            ai_status,
            ai_chat,
            ai_cancel
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
