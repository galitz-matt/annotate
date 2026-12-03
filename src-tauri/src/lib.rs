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
    /// Human-readable sign-in summary ("Signed in with Claude Pro").
    login: Option<String>,
    /// False when the CLI reports it is not signed in; None when it can't tell.
    signed_in: Option<bool>,
    /// "notSignedIn" or "noSubscription" when the CLI is installed but can't be used yet.
    problem: Option<String>,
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

fn capitalize(s: &str) -> String {
    let mut c = s.chars();
    c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
}

#[tauri::command]
async fn ai_status(provider: String, custom_path: Option<String>) -> Result<ProviderStatus, String> {
    let provider = Provider::parse(&provider)?;
    let mut st = ProviderStatus { version: None, login: None, signed_in: None, problem: None };
    let Some(bin) = find_binary(provider, custom_path.as_deref()) else { return Ok(st) };
    let Some((ok, version)) = run_quick(&bin, &["--version"]).await else { return Ok(st) };
    if !ok {
        return Ok(st);
    }
    st.version = Some(version);
    match provider {
        Provider::Codex => {
            // `codex login status` exits non-zero when signed out.
            if let Some((ok, text)) = run_quick(&bin, &["login", "status"]).await {
                st.signed_in = Some(ok);
                st.login = ok.then_some(text);
                if !ok {
                    st.problem = Some("notSignedIn".into());
                }
            }
        }
        Provider::Claude => {
            // JSON also contains the account email; only the fields below are read and none is passed on.
            if let Some((_, text)) = run_quick(&bin, &["auth", "status"]).await {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) {
                    let logged_in = v["loggedIn"].as_bool().unwrap_or(false);
                    st.signed_in = Some(logged_in);
                    if !logged_in {
                        st.problem = Some("notSignedIn".into());
                    } else if v["authMethod"] == "claude.ai" {
                        let plan = v["subscriptionType"].as_str().unwrap_or("");
                        if plan.eq_ignore_ascii_case("free") {
                            st.problem = Some("noSubscription".into());
                            st.login = Some("Signed in with a free Claude account".into());
                        } else if !plan.is_empty() {
                            st.login = Some(format!("Signed in with Claude {}", capitalize(plan)));
                        } else {
                            st.login = Some("Signed in with Claude".into());
                        }
                    } else {
                        st.login = Some("Signed in with an API key".into());
                    }
                }
            }
        }
    }
    Ok(st)
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum ChatEvent {
    Text { text: String },
    Done,
    Error {
        message: String,
        /// notInstalled | notSignedIn | noSubscription | usageLimit | other
        kind: &'static str,
        /// Epoch seconds when a usage limit resets, when the CLI says so.
        resets_at: Option<i64>,
    },
}

/// Sorts a CLI failure into something the UI can explain. `code` is the CLI's own structured error
/// category where it gives one; the text patterns cover the rest.
fn classify(text: &str, code: Option<&str>, rate_limited: bool) -> &'static str {
    let t = text.to_lowercase();
    let has = |needles: &[&str]| needles.iter().any(|n| t.contains(n));
    if rate_limited
        || code == Some("rate_limit")
        || has(&["usage limit", "limit reached", "reached your", "hit your", "rate limit", "rate_limit", "too many requests", "quota", "resets at", "try again at"])
    {
        "usageLimit"
    } else if code == Some("billing_error")
        || has(&[
            "subscription", "credit balance", "seat type", "upgrade to", "paid plan", "not eligible",
            "not supported when using codex with a chatgpt account", "plan does not include", "billing",
        ])
    {
        "noSubscription"
    } else if code == Some("authentication_failed")
        || has(&[
            "not logged in", "/login", "codex login", "not signed in", "invalid api key", "session expired",
            "sign in again", "log out and sign in", "refresh token", "unauthorized", "401", "authentication",
        ])
    {
        "notSignedIn"
    } else {
        "other"
    }
}

fn error_event(message: String, kind: &'static str, resets_at: Option<i64>) -> ChatEvent {
    ChatEvent::Error { message, kind, resets_at }
}

#[derive(Default)]
struct ChatJobs(Mutex<HashMap<String, oneshot::Sender<()>>>);

/// Codex reports API failures as a JSON string such as
/// `{"error":{"type":"usage_limit_reached","message":"...","resets_in_seconds":3600}}`; unwrap it.
fn parse_codex_error(raw: &str) -> (String, Option<String>, Option<i64>) {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(raw) else { return (raw.to_string(), None, None) };
    let e = if v["error"].is_object() { &v["error"] } else { &v };
    let text = e["message"].as_str().unwrap_or(raw).to_string();
    let code = e["type"].as_str().or_else(|| e["code"].as_str()).map(str::to_string);
    let resets = e["resets_at"].as_i64().or_else(|| {
        e["resets_in_seconds"].as_i64().map(|s| {
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs() as i64 + s)
                .unwrap_or(0)
        })
    });
    (text, code, resets)
}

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
        let _ = on_event.send(error_event(
            format!("{} CLI not found.", provider.label()),
            "notInstalled",
            None,
        ));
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
            let _ = on_event.send(error_event(format!("Could not start {}: {e}", provider.label()), "other", None));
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
    // Structured signals the CLIs give alongside error text.
    let mut error_code: Option<String> = None;
    let mut rate_limited = false;
    let mut resets_at: Option<i64> = None;
    let mut tool_blocked = false;

    loop {
        tokio::select! {
            _ = &mut cancel_rx => { cancelled = true; break; }
            line = lines.next_line() => {
                let Ok(Some(line)) = line else { break };
                let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
                match provider {
                    Provider::Claude => match v["type"].as_str() {
                        Some("assistant") => {
                            if let Some(c) = v["error"].as_str() {
                                error_code = Some(c.to_string());
                            }
                        }
                        Some("rate_limit_event") => {
                            let info = &v["rate_limit_info"];
                            let status = info["status"].as_str().unwrap_or("allowed");
                            rate_limited = status.starts_with("rejected") || status == "blocked";
                            if rate_limited {
                                resets_at = info["resetsAt"].as_i64();
                            }
                        }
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
                                    tool_blocked = true;
                                    break;
                                }
                            }
                        }
                        Some("turn.failed") | Some("error") => {
                            // Codex also emits transient "reconnecting" errors; only keep the latest.
                            let raw = if v["type"] == "turn.failed" {
                                v["error"]["message"].as_str()
                            } else {
                                v["message"].as_str()
                            }
                            .unwrap_or("Codex reported an error");
                            let (text, code, resets) = parse_codex_error(raw);
                            failure = Some(text);
                            error_code = code;
                            resets_at = resets;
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
        Some(message) => {
            let kind = if tool_blocked {
                "other"
            } else if error_code.as_deref() == Some("usage_limit_reached") {
                "usageLimit"
            } else {
                classify(&message, error_code.as_deref(), rate_limited)
            };
            error_event(message, kind, if kind == "usageLimit" { resets_at } else { None })
        }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_signed_out() {
        assert_eq!(classify("Not logged in · Please run /login", None, false), "notSignedIn");
        assert_eq!(classify("Session expired. Please run /login to sign in again.", None, false), "notSignedIn");
        assert_eq!(classify("API Error: 401 Invalid API key · Please run /login", None, false), "notSignedIn");
        assert_eq!(
            classify("Your access token could not be refreshed because your refresh token has expired. Please log out and sign in again.", None, false),
            "notSignedIn"
        );
        assert_eq!(classify("whatever", Some("authentication_failed"), false), "notSignedIn");
    }

    #[test]
    fn classifies_usage_limits() {
        assert_eq!(classify("5-hour limit reached ∙ resets 3pm", None, false), "usageLimit");
        assert_eq!(classify("You have reached your weekly usage limit", None, false), "usageLimit");
        // Mentions an upgrade, but it is still a limit, not a missing subscription.
        assert_eq!(
            classify("You've hit your usage limit. Upgrade to Plus to continue using Codex, or try again at 3:42 PM.", None, false),
            "usageLimit"
        );
        assert_eq!(classify("anything", None, true), "usageLimit");
        assert_eq!(classify("anything", Some("rate_limit"), false), "usageLimit");
    }

    #[test]
    fn classifies_missing_subscription() {
        assert_eq!(classify("Credit balance is too low", None, false), "noSubscription");
        assert_eq!(classify("Claude subscription required.", None, false), "noSubscription");
        assert_eq!(classify("Your seat type doesn't include Claude Code", None, false), "noSubscription");
        assert_eq!(
            classify("The 'o3' model is not supported when using Codex with a ChatGPT account.", None, false),
            "noSubscription"
        );
        assert_eq!(classify("x", Some("billing_error"), false), "noSubscription");
    }

    #[test]
    fn leaves_other_errors_alone() {
        assert_eq!(classify("connection reset by peer", None, false), "other");
        assert_eq!(classify("Codex tried to use a tool (command_execution)", None, false), "other");
    }

    #[test]
    fn error_events_use_the_field_names_the_frontend_reads() {
        let v = serde_json::to_value(error_event("m".into(), "usageLimit", Some(5))).unwrap();
        assert_eq!(v["type"], "error");
        assert_eq!(v["kind"], "usageLimit");
        assert_eq!(v["resetsAt"], 5, "frontend reads resetsAt, got: {v}");
    }

    #[test]
    fn unwraps_codex_json_errors() {
        let (text, code, resets) = parse_codex_error(
            r#"{"error":{"type":"usage_limit_reached","message":"You've hit your usage limit.","resets_at":1796300000}}"#,
        );
        assert_eq!(text, "You've hit your usage limit.");
        assert_eq!(code.as_deref(), Some("usage_limit_reached"));
        assert_eq!(resets, Some(1796300000));
        let (text, code, resets) = parse_codex_error("plain failure");
        assert_eq!((text.as_str(), code, resets), ("plain failure", None, None));
    }
}
