mod cursor;
pub mod runtime;
use crate::claude_config;
use base64::Engine;
use runtime::resolve_binary;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::{path::PathBuf, sync::OnceLock, time::Duration};
use tauri::Manager;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::{sync::oneshot, time::timeout};

#[derive(Default, Clone)]
pub struct AgentProcessRegistry(Arc<Mutex<HashMap<String, oneshot::Sender<()>>>>);

#[tauri::command]
pub fn kill_agent_process(registry: tauri::State<'_, AgentProcessRegistry>, session_id: String) {
    if let Some(cancel) = registry.0.lock().unwrap().remove(&session_id) {
        let _ = cancel.send(());
    }
}

fn home() -> PathBuf {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .unwrap_or_default()
        .into()
}

static CLI_PATH: tokio::sync::OnceCell<std::ffi::OsString> = tokio::sync::OnceCell::const_new();

pub async fn cli_path() -> &'static std::ffi::OsString {
    CLI_PATH
        .get_or_init(|| async {
            let inherited = std::env::var_os("PATH").unwrap_or_default();
            let mut paths = Vec::new();
            #[cfg(target_os = "macos")]
            {
                let login = Command::new("/bin/zsh")
                    .args(["-lc", "print -r -- $PATH"])
                    .stdin(Stdio::null())
                    .kill_on_drop(true)
                    .output();
                if let Ok(Ok(out)) = timeout(Duration::from_secs(5), login).await {
                    if out.status.success() {
                        if let Some(line) = String::from_utf8_lossy(&out.stdout).lines().last() {
                            paths.extend(std::env::split_paths(line));
                        }
                    }
                }
                paths.extend([
                    home().join(".local/bin"),
                    home().join(".npm-global/bin"),
                    home().join(".bun/bin"),
                    home().join(".volta/bin"),
                    PathBuf::from("/opt/homebrew/bin"),
                    PathBuf::from("/usr/local/bin"),
                ]);
                let mut versions: Vec<_> = std::fs::read_dir(home().join(".nvm/versions/node"))
                    .into_iter()
                    .flatten()
                    .flatten()
                    .map(|d| d.path().join("bin"))
                    .collect();
                versions.sort_by_cached_key(|p| {
                    std::cmp::Reverse(
                        p.parent()
                            .unwrap()
                            .file_name()
                            .unwrap()
                            .to_string_lossy()
                            .trim_start_matches('v')
                            .split('.')
                            .filter_map(|s| s.parse::<u32>().ok())
                            .collect::<Vec<_>>(),
                    )
                });
                // Finder often gets Homebrew's older CLI without interactive NVM setup.
                paths.splice(0..0, versions);
                paths.insert(
                    0,
                    PathBuf::from("/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin"),
                );
            }
            paths.extend(std::env::split_paths(&inherited));
            let mut seen = std::collections::HashSet::new();
            paths.retain(|p| p.is_absolute() && seen.insert(p.clone()));
            std::env::join_paths(paths).unwrap_or(inherited)
        })
        .await
}

async fn command(name: &str) -> Command {
    let mut cmd = Command::new(name);
    cmd.env("PATH", runtime::child_path(name).await)
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .env_remove("CLAUDECODE")
        .env_remove("CLAUDE_CODE_ENTRYPOINT");
    cmd
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct StreamEvent {
    #[serde(rename = "type")]
    pub event_type: String, // "partial" | "complete" | "error" | "stopped"
    #[serde(rename = "textChunk", skip_serializing_if = "Option::is_none")]
    pub text_chunk: Option<String>,
    #[serde(rename = "resolvedModel", skip_serializing_if = "Option::is_none")]
    pub resolved_model: Option<String>,
    #[serde(rename = "agentSessionId", skip_serializing_if = "Option::is_none")]
    pub agent_session_id: Option<String>,
    #[serde(rename = "tokenUsage", skip_serializing_if = "Option::is_none")]
    pub token_usage: Option<TokenUsage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct TokenUsage {
    pub input_tokens: u64,
    pub output_tokens: u64,
}

#[derive(Debug, Deserialize)]
pub struct AgentPayload {
    #[serde(rename = "sessionId")]
    pub session_id: String,
    pub prompt: String,
    #[serde(default, rename = "imagesBase64")]
    pub images: Vec<String>,
    #[serde(default, rename = "trustTemporaryWorkspace")]
    pub trust_temporary_workspace: bool,
    #[serde(rename = "taskId")]
    #[allow(dead_code)]
    pub task_id: Option<String>,

    #[serde(rename = "apiKey")]
    pub api_key: Option<String>,
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
    #[serde(rename = "agentSessionId")]
    pub agent_session_id: Option<String>,
    /// Optional system prompt injected by the frontend for per-conversation context.
    /// When set, it is prepended to the user prompt before passing to the CLI.
    #[serde(rename = "systemPrompt")]
    pub system_prompt: Option<String>,
}

// ============================================================================
// Tool installation check
// ============================================================================

#[derive(Debug, Serialize)]
pub struct ToolInstalledResult {
    pub installed: bool,
}

#[tauri::command]
pub async fn check_tool_installed(tool: String) -> Result<ToolInstalledResult, String> {
    let binary = match tool.as_str() {
        "claude" => "claude",
        "codex" => "codex",
        "gemini" => "gemini",
        "cursor-agent" => "cursor-agent",
        other => return Err(format!("Unknown tool: {}", other)),
    };

    let installed = resolve_binary(binary).await.is_ok();
    Ok(ToolInstalledResult { installed })
}

// .env file loading
// ============================================================================

/// Load environment variables from a `.env` file in the app's config directory.
/// Returns a HashMap of key-value pairs. Missing file is not an error (returns empty map).
///
/// Search order:
/// 1. CWD (for development: `freely/.env`)
/// 2. Platform config dir: `~/.config/mirage/.env` (Linux/macOS) or `%APPDATA%/mirage/.env` (Windows)
#[tauri::command]
pub async fn load_env_file() -> Result<HashMap<String, String>, String> {
    let mut vars = HashMap::new();

    // Candidate paths
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();

    // 1. CWD/.env (developer convenience)
    candidates.push(std::path::PathBuf::from(".env"));
    // Also check parent dir (Tauri CWD is src-tauri/, .env lives in project root)
    candidates.push(std::path::PathBuf::from("../.env"));

    // 2. Platform config dir
    if let Some(home) = std::env::var("HOME")
        .ok()
        .or_else(|| std::env::var("USERPROFILE").ok())
    {
        #[cfg(target_os = "windows")]
        if let Ok(appdata) = std::env::var("APPDATA") {
            candidates.push(std::path::PathBuf::from(format!("{}/mirage/.env", appdata)));
        }
        #[cfg(not(target_os = "windows"))]
        {
            candidates.push(std::path::PathBuf::from(format!(
                "{}/.config/mirage/.env",
                home
            )));
        }
    }

    // Find first existing file and parse it
    for path in candidates {
        if path.exists() {
            let content = std::fs::read_to_string(&path)
                .map_err(|e| format!("Failed to read {}: {}", path.display(), e))?;

            for line in content.lines() {
                let trimmed = line.trim();
                // Skip empty lines and comments
                if trimmed.is_empty() || trimmed.starts_with('#') {
                    continue;
                }
                // Parse KEY=VALUE (with optional quotes)
                if let Some((key, value)) = trimmed.split_once('=') {
                    let key = key.trim().to_string();
                    let raw = value.trim();
                    // Strip surrounding quotes safely (handles edge cases like KEY=")
                    let value = raw
                        .strip_prefix('"')
                        .and_then(|v| v.strip_suffix('"'))
                        .or_else(|| raw.strip_prefix('\'').and_then(|v| v.strip_suffix('\'')))
                        .unwrap_or(raw)
                        .to_string();
                    vars.insert(key, value);
                }
            }
            break; // Use only the first file found
        }
    }

    Ok(vars)
}

// ============================================================================
type ModelCache = Mutex<HashMap<String, Vec<String>>>;
static MODELS: OnceLock<ModelCache> = OnceLock::new();

fn parse_models(text: &str, gemini: bool) -> Vec<String> {
    if !gemini {
        return cursor::models(text)
            .into_iter()
            .filter_map(|m| m["id"].as_str().map(str::to_owned))
            .collect();
    }
    cursor::clean(text)
        .lines()
        .filter_map(|line| {
            let id = line
                .trim_start_matches(|c: char| c.is_whitespace() || "-*•".contains(c))
                .split_whitespace()
                .next()?
                .trim_start_matches("models/");
            (id == "auto"
                || id.starts_with("gemini-")
                    && id
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)))
            .then(|| id.to_owned())
        })
        .collect()
}

#[tauri::command]
pub async fn list_cli_models(tool: String, refresh: Option<bool>) -> Result<Vec<String>, String> {
    let cache = MODELS.get_or_init(Default::default);
    if !refresh.unwrap_or(false) {
        if let Some(list) = cache.lock().unwrap().get(&tool) {
            return Ok(list.clone());
        }
    }
    let mut models = vec!["default".to_owned()];
    let read = |file: &str| std::fs::read_to_string(home().join(file)).unwrap_or_default();
    match tool.as_str() {
        "claude-code" | "claude" => {
            if let Ok(settings) = serde_json::from_str::<Value>(&read(".claude/settings.json")) {
                if let Some(model) = settings["model"].as_str() {
                    models.push(model.into());
                }
            }
            models.extend(["sonnet", "opus", "haiku"].map(str::to_owned));
        }
        "codex" => {
            models.extend(runtime::codex_models(&runtime::settings(
                ".codex/models_cache.json",
            )));
        }
        "cursor-agent" | "gemini" | "gemini-sdk" => {
            let gemini = tool.starts_with("gemini");
            if gemini {
                let settings = runtime::settings(".gemini/settings.json");
                if let Some(name) = settings["model"]["name"]
                    .as_str()
                    .or_else(|| settings["model"].as_str())
                {
                    models.push(name.into());
                }
            }
            let name = if gemini { "gemini" } else { "cursor-agent" };
            let list = match runtime::output(name, &["--list-models"], 25).await {
                Some((true, raw)) => parse_models(&raw, gemini),
                _ => Vec::new(),
            };
            if gemini && !list.iter().any(|id| id.starts_with("gemini-")) {
                models.extend(
                    [
                        "auto-gemini-3",
                        "gemini-3.8-flash",
                        "gemini-3.5-flash",
                        "gemini-3.1-pro",
                        "gemini-3.1-pro-preview",
                        "gemini-3.1-flash-lite",
                        "gemini-2.5-pro",
                        "gemini-2.5-flash",
                    ]
                    .map(str::to_owned),
                );
            } else if list.is_empty() {
                return Err("Cannot load Cursor models. Check login and refresh.".into());
            } else {
                models.extend(list);
            }
        }
        _ => return Err(format!("Unknown CLI: {tool}")),
    }
    let mut seen = std::collections::HashSet::new();
    models.retain(|id| !id.is_empty() && seen.insert(id.clone()));
    cache.lock().unwrap().insert(tool, models.clone());
    Ok(models)
}

// Keep the private directory alive until the process exits, including cancellation.
fn screenshots(images: &[String]) -> Result<Option<tempfile::TempDir>, String> {
    if images.is_empty() {
        return Ok(None);
    }
    if images.len() > 10 {
        return Err("At most 10 images per message".into());
    }
    let dir = tempfile::Builder::new()
        .prefix("mirage-shots-")
        .tempdir()
        .map_err(|e| e.to_string())?;
    for (i, image) in images.iter().enumerate() {
        let data = image.split_once(',').map_or(image.as_str(), |(_, s)| s);
        if data.len() > 32 * 1024 * 1024 {
            return Err("Image larger than 24 MiB".into());
        }
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(data)
            .map_err(|e| e.to_string())?;
        let mut reader = image::ImageReader::new(std::io::Cursor::new(&bytes))
            .with_guessed_format()
            .map_err(|e| e.to_string())?;
        let mut limits = image::Limits::default();
        limits.max_alloc = Some(256 * 1024 * 1024);
        reader.limits(limits);
        let png = reader.format() == Some(image::ImageFormat::Png);
        let decoded = reader.decode().map_err(|e| e.to_string())?;
        let data = if png && decoded.width().max(decoded.height()) <= 1440 {
            bytes
        } else {
            crate::capture::compact_png(decoded.into_rgba8())?
        };
        std::fs::write(dir.path().join(format!("{i}.png")), data).map_err(|e| e.to_string())?;
    }
    Ok(Some(dir))
}

fn configure(
    cmd: &mut Command,
    tool: &str,
    p: &AgentPayload,
    dir: Option<&tempfile::TempDir>,
    cwd: &std::path::Path,
) -> String {
    cmd.current_dir(cwd)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut prompt = match &p.system_prompt {
        Some(sys) => format!("{sys}\n\n{}", p.prompt),
        None => p.prompt.clone(),
    };
    let effort = match p.effort.as_deref() {
        Some("medium") => "medium",
        Some("high") => "high",
        _ => "low",
    };
    let sid = p
        .agent_session_id
        .as_deref()
        .filter(|s| !s.trim().is_empty());
    match tool {
        "claude" => {
            cmd.args([
                "-p",
                "--verbose",
                "--output-format",
                "stream-json",
                "--include-partial-messages",
                "--effort",
                effort,
                "--tools",
                if dir.is_some() { "Read" } else { "" },
            ]);
        }
        "codex" => {
            cmd.args([
                "exec",
                "-c",
                &format!("model_reasoning_effort={effort}"),
                "--sandbox",
                "read-only",
            ]);
            if sid.is_some() {
                cmd.arg("resume");
            }
            cmd.args(["--skip-git-repo-check", "--json"]);
        }
        "gemini" => {
            cmd.args([
                "--output-format",
                "stream-json",
                "--approval-mode",
                "plan",
                "-p",
                "Follow the instructions on stdin.",
            ]);
            if p.trust_temporary_workspace {
                cmd.arg("--skip-trust");
            }
        }
        "cursor-agent" => {
            cmd.args([
                "-p",
                "--output-format",
                "stream-json",
                "--stream-partial-output",
                "--trust",
                "--workspace",
            ])
            .arg(cwd)
            .args(["--mode", "ask", "--sandbox", "enabled"]);
        }
        _ => unreachable!(),
    }
    if let Some(key) = p.api_key.as_deref().filter(|s| !s.is_empty()) {
        if tool == "codex" {
            cmd.env("OPENAI_API_KEY", key);
        }
        if tool == "gemini" {
            cmd.env("GEMINI_API_KEY", key);
        }
    }
    if let Some(model) = p
        .model
        .as_deref()
        .map(str::trim)
        .filter(|m| !matches!(*m, "" | "default" | "auto"))
    {
        cmd.arg("--model");
        if tool == "cursor-agent" && !model.contains('[') {
            cmd.arg(format!("{model}[effort={effort}]"));
        } else {
            cmd.arg(model);
        }
    }
    if let Some(dir) = dir {
        if tool != "codex" {
            cmd.arg(if tool == "gemini" {
                "--include-directories"
            } else {
                "--add-dir"
            })
            .arg(dir.path());
            prompt.push_str("\n\nRead the attached PNG files before answering:");
        }
        for i in 0..p.images.len() {
            let path = dir.path().join(format!("{i}.png"));
            if tool == "codex" {
                cmd.arg("-i").arg(path);
            } else {
                prompt.push_str(&format!("\n{}", path.display()));
            }
        }
    }
    if let Some(id) = sid {
        if tool != "codex" {
            cmd.arg("--resume");
        }
        cmd.arg(id);
    }
    if tool == "codex" {
        cmd.arg("-");
    }
    if matches!(tool, "codex" | "gemini") {
        cmd.stdin(Stdio::piped());
        prompt
    } else {
        cmd.arg("--").arg(prompt);
        String::new()
    }
}

#[derive(Default)]
struct Stream {
    output: String,
    delta: bool,
    cursor_partial: String,
    explicit_final: bool,
    failure: Option<String>,
}

impl Stream {
    fn parse(&mut self, v: &Value) -> Option<StreamEvent> {
        let kind = v["type"].as_str()?;
        let session = ["thread_id", "session_id", "chat_id", "sessionId"]
            .iter()
            .find_map(|k| v[*k].as_str().filter(|s| !s.is_empty()))
            .map(str::to_owned);
        if kind == "turn.failed"
            || v["is_error"] == true
            || kind == "error"
            || v["status"] == "error"
        {
            self.failure = Some(
                [
                    &v["error"]["message"],
                    &v["message"],
                    &v["error"],
                    &v["result"],
                ]
                .iter()
                .find_map(|x| x.as_str())
                .unwrap_or("CLI error")
                .to_owned(),
            );
            return None;
        }
        let text = match kind {
            "stream_event" | "content_block_delta" => {
                let t = v["event"]["delta"]["text"]
                    .as_str()
                    .or_else(|| v["delta"]["text"].as_str())?;
                self.delta = true;
                t.to_owned()
            }
            "assistant" => {
                // Claude includes a final copy of a message after its deltas.
                if std::mem::take(&mut self.delta) {
                    return None;
                }
                cursor::delta(v, &mut self.cursor_partial)
            }
            "message"
                if v["role"] == "assistant" && v["thought"] != true && v["thinking"] != true =>
            {
                cursor::content(&v["content"])
            }
            "item.completed"
                if v["item"]["type"] == "agent_message"
                    && (v["item"]["phase"].is_null() || v["item"]["phase"] == "final_answer") =>
            {
                if self.explicit_final && v["item"]["phase"].is_null() {
                    return None;
                }
                self.explicit_final = v["item"]["phase"] == "final_answer";
                v["item"]["text"].as_str()?.to_owned()
            }
            "result" if self.output.is_empty() => v["result"].as_str().unwrap_or("").to_owned(),
            _ if session.is_some() => String::new(),
            _ => return None,
        };
        if !text.is_empty() {
            self.failure = None;
        }
        if text.is_empty() && session.is_none() {
            return None;
        }
        self.output.push_str(&text);
        Some(StreamEvent {
            event_type: "partial".into(),
            text_chunk: (!text.is_empty()).then_some(text),
            resolved_model: v["model"].as_str().map(str::to_owned),
            agent_session_id: session,
            token_usage: None,
            error: None,
        })
    }
}

async fn execute(app: AppHandle, tool: &str, p: AgentPayload) -> Result<Vec<StreamEvent>, String> {
    use tokio::io::AsyncReadExt;
    let bin = resolve_binary(tool).await?;
    let mut cmd = command(&bin).await;
    let cwd = if tool == "claude" {
        claude_config::init_claude_config(&app)?
    } else {
        let path = app
            .path()
            .app_local_data_dir()
            .map_err(|e| e.to_string())?
            .join("workspace");
        std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
        path
    };
    let dir = screenshots(&p.images)?;
    // A stable app-owned directory keeps CLI resume scoped to the same workspace.
    let input = configure(&mut cmd, tool, &p, dir.as_ref(), &cwd);
    let mut child = cmd.spawn().map_err(|e| format!("{bin}: {e}"))?;
    let stdin = child.stdin.take();
    let write = async move {
        use tokio::io::AsyncWriteExt;
        if let Some(mut pipe) = stdin {
            if let Err(e) = pipe.write_all(input.as_bytes()).await {
                if e.kind() != std::io::ErrorKind::BrokenPipe {
                    return Err(e);
                }
            }
        }
        Ok(())
    };
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let stderr = child.stderr.take().unwrap();
    let mut stream = Stream::default();
    let mut events = vec![];
    let event_name = format!("agent:stream:{}", p.session_id);
    let read = async {
        while let Some(line) = lines.next_line().await? {
            if let Ok(value) = serde_json::from_str::<Value>(&line) {
                if let Some(event) = stream.parse(&value) {
                    let _ = app.emit(&event_name, &event);
                    events.push(event);
                }
            }
        }
        child.wait().await
    };
    let errors = async {
        let mut bytes = Vec::new();
        let mut input = stderr;
        input.read_to_end(&mut bytes).await?;
        Ok::<_, std::io::Error>(String::from_utf8_lossy(&bytes).trim().to_owned())
    };
    let (status, stderr, ()) =
        tokio::try_join!(read, errors, write).map_err(|e| format!("{bin}: {e}"))?;
    if !status.success() || stream.output.is_empty() || stream.failure.is_some() {
        let mut reason = stream
            .failure
            .unwrap_or_else(|| format!("{bin}: no response ({status})"));
        if !stderr.is_empty() {
            reason.push_str("\n");
            reason.push_str(&stderr);
        }
        if tool == "gemini"
            && reason.to_lowercase().contains("trust")
            && !p.trust_temporary_workspace
        {
            reason.insert_str(
                0,
                "In Dev space, review the Gemini workspace trust setting.\n",
            );
        }
        return Err(cursor::clean(&reason));
    }
    Ok(events)
}

macro_rules! agent {
    ($name:ident,$tool:literal) => {
        #[tauri::command]
        pub async fn $name(
            app: AppHandle,
            payload: AgentPayload,
            registry: tauri::State<'_, AgentProcessRegistry>,
        ) -> Result<Vec<StreamEvent>, String> {
            let id = payload.session_id.clone();
            let (send, stop) = oneshot::channel();
            registry.0.lock().unwrap().insert(id.clone(), send);
            let result = tokio::select! {
                _=stop => return Err("Stopped".into()),
                result=timeout(Duration::from_secs(180),execute(app,$tool,payload)) =>
                    result.unwrap_or_else(|_|Err(format!("{} timed out after 180s",$tool)))
            };
            registry.0.lock().unwrap().remove(&id);
            result
        }
    };
}
agent!(run_claude, "claude");
agent!(run_cursor, "cursor-agent");
agent!(run_codex, "codex");
agent!(run_gemini, "gemini");

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn cli_model_lists_ignore_headings_and_descriptions() {
        assert_eq!(
            parse_models(
                "Available models\nauto - Auto (default)\ngpt-5.3-codex - Codex",
                false
            ),
            ["auto", "gpt-5.3-codex"]
        );
        assert_eq!(
            parse_models(
                "Available Gemini Models:\nauto (Auto)\n  Description: gemini-x\ngemini-x (Gemini)",
                true
            ),
            ["auto", "gemini-x"]
        );
    }

    #[test]
    fn catalog_filters_internal_models() {
        let list = json!([{"slug":"good"},{"slug":"internal","visibility":"hide"},{"slug":"codex-auto-review"}]);
        assert_eq!(runtime::codex_models(&list), ["good"]);
        assert_eq!(runtime::codex_models(&json!({"models":list})), ["good"]);
        assert_eq!(
            parse_models("\x1b[32mfoo\x1b[0m - Fancy (current)\nTip: do this", false),
            ["auto", "foo"]
        );
    }

    #[test]
    fn session_and_final_answer_only() {
        let mut stream = Stream::default();
        for (field, kind) in [
            ("thread_id", "thread.started"),
            ("session_id", "init"),
            ("chat_id", "system"),
        ] {
            let event = stream.parse(&json!({"type":kind, (field):"abc"})).unwrap();
            assert_eq!(event.agent_session_id.as_deref(), Some("abc"));
            assert!(event.text_chunk.is_none());
        }
        stream.parse(&json!({"type":"item.completed","item":{"type":"agent_message","phase":"commentary","text":"ignore"}}));
        stream.parse(&json!({"type":"item.completed","item":{"type":"agent_message","phase":"final_answer","text":"OK"}}));
        stream.parse(&json!({"type":"assistant","message":{"content":"!"}}));
        stream.parse(&json!({"type":"message","role":"assistant","content":[{"text":"."}]}));
        assert_eq!(stream.output, "OK!.");
    }

    #[test]
    fn flags_and_session_continuity() {
        for tool in ["codex", "claude", "cursor-agent", "gemini"] {
            for model in ["default", "auto", "", "foo"] {
                let payload:AgentPayload=serde_json::from_value(json!({"sessionId":"req","agentSessionId":"sid","prompt":"test","model":model,"effort":"medium"})).unwrap();
                let mut cmd = Command::new(tool);
                let input = configure(
                    &mut cmd,
                    tool,
                    &payload,
                    None,
                    std::path::Path::new("/private/mirage"),
                );
                let args: Vec<_> = cmd
                    .as_std()
                    .get_args()
                    .map(|s| s.to_str().unwrap())
                    .collect();
                assert_eq!(args.contains(&"--model"), model == "foo");
                assert!(args.contains(&"sid"));
                assert_eq!(args.contains(&"--resume"), tool != "codex");
                assert_eq!(input == "test", matches!(tool, "codex" | "gemini"));
                match tool {
                    "codex" => {
                        assert!(args
                            .windows(3)
                            .any(|w| w == ["--sandbox", "read-only", "resume"]));
                        assert!(args.contains(&"model_reasoning_effort=medium"));
                        assert!(args.ends_with(&["sid", "-"]));
                    }
                    "claude" => {
                        assert!(args.windows(2).any(|w| w == ["--tools", ""]));
                        assert!(args.windows(2).any(|w| w == ["--effort", "medium"]));
                    }
                    "gemini" => assert!(args.contains(&"plan")),
                    _ => {
                        assert!(args.contains(&"--trust"));
                        assert_eq!(args.contains(&"foo[effort=medium]"), model == "foo");
                    }
                }
            }
        }
    }

    #[test]
    fn limits_screenshot_long_edge_without_upscaling() {
        for (w, h, expected) in [
            (2400, 1200, (1440, 720)),
            (12, 48, (12, 48)),
            (100, 2000, (72, 1440)),
        ] {
            let png = crate::capture::compact_png(image::RgbaImage::new(w, h)).unwrap();
            let decoded = image::load_from_memory(&png).unwrap();
            assert_eq!((decoded.width(), decoded.height()), expected);
        }
    }

    #[test]
    fn cursor_sends_a_final_snapshot_after_deltas() {
        let mut stream = Stream::default();
        for word in ["Yes", "!"] {
            stream.parse(&json!({"type":"assistant","timestamp_ms":1,"message":{"content":word}}));
        }
        stream.parse(&json!({"type":"assistant","message":{"content":"Yes!"}}));
        assert_eq!(stream.output, "Yes!");
    }

    #[test]
    fn streaming_formats() {
        let mut stream = Stream::default();
        for v in [
            json!({"type":"stream_event","event":{"delta":{"text":"Hello"}}}),
            json!({"type":"assistant","message":{"content":[{"text":"Hello"}]}}),
            json!({"type":"result","result":"Hello"}),
            json!({"type":"message","role":"user","content":"ignored"}),
            json!({"type":"message","role":"assistant","content":" Gemini"}),
            json!({"type":"item.completed","item":{"type":"agent_message","text":" Codex"}}),
            json!({"type":"assistant","message":{"content":[{"text":" Cursor"}]}}),
        ] {
            stream.parse(&v);
        }
        assert_eq!(stream.output, "Hello Gemini Codex Cursor");
    }

    #[tokio::test]
    async fn private_images_and_arguments() {
        let png =
            base64::engine::general_purpose::STANDARD.encode(include_bytes!("../icons/32x32.png"));
        let p:AgentPayload=serde_json::from_value(json!({"sessionId":"abc","prompt":"Describe","imagesBase64":[png,png],"model":"default"})).unwrap();
        let dir = screenshots(&p.images).unwrap().unwrap();
        let path = dir.path().to_owned();
        assert!(path.join("1.png").exists());
        for tool in ["codex", "gemini", "claude", "cursor-agent"] {
            let mut cmd = Command::new(tool);
            let stdin = configure(&mut cmd, tool, &p, Some(&dir), dir.path());
            let args = format!("{cmd:?} {stdin}");
            assert!(args.contains("0.png") && args.contains("1.png"));
            assert!(!args.contains("default"));
            if tool == "codex" {
                assert_eq!(args.matches("\"-i\"").count(), 2);
            }
        }
        drop(dir);
        assert!(!path.exists());
    }

    #[tokio::test]
    #[ignore = "requires local CLI installations"]
    async fn gui_path() {
        for name in ["node", "claude", "codex", "gemini", "cursor-agent"] {
            let bin = resolve_binary(name).await.unwrap();
            let output = command(&bin).await.arg("--version").output().await.unwrap();
            println!("{bin}: {}", String::from_utf8_lossy(&output.stdout));
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
        }
    }
}
