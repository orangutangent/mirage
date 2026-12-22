use crate::claude_config;
use base64::Engine;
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
                if !paths.iter().any(|dir| dir.starts_with(home().join(".nvm"))) {
                    paths.splice(0..0, versions);
                }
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
    cmd.env("PATH", cli_path().await)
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
    /// Claude CLI session ID for `--resume` continuity.
    /// When set, the CLI resumes the existing conversation instead of starting fresh.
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

/// Check if a binary exists on $PATH using `which` (unix) or `where` (windows).
async fn which_exists(binary: &str) -> bool {
    #[cfg(target_os = "windows")]
    let check_cmd = "where";
    #[cfg(not(target_os = "windows"))]
    let check_cmd = "which";

    command(check_cmd)
        .await
        .arg(binary)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .await
        .map(|s| s.success())
        .unwrap_or(false)
}

// Claude authentication check
// ============================================================================

#[derive(Debug, Serialize)]
pub struct AuthResult {
    pub installed: bool,
    pub authenticated: bool,
    pub version: Option<String>,
    pub error: Option<String>,
}

#[tauri::command]
pub async fn check_claude_authenticated() -> Result<AuthResult, String> {
    let binary = match resolve_binary("claude").await {
        Ok(b) => b,
        Err(_) => {
            return Ok(AuthResult {
                installed: false,
                authenticated: false,
                version: None,
                error: None,
            });
        }
    };

    // Step 1: Get version to confirm installation works
    let version_output = command(&binary)
        .await
        .arg("--version")
        .env_remove("CLAUDECODE")
        .env_remove("CLAUDE_CODE_ENTRYPOINT")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .await;

    let version = match version_output {
        Ok(out) if out.status.success() => {
            let v = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if v.is_empty() {
                None
            } else {
                Some(v)
            }
        }
        Ok(out) => {
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Ok(AuthResult {
                installed: true,
                authenticated: false,
                version: None,
                error: if stderr.is_empty() {
                    None
                } else {
                    Some(stderr)
                },
            });
        }
        Err(e) => {
            return Ok(AuthResult {
                installed: true,
                authenticated: false,
                version: None,
                error: Some(e.to_string()),
            });
        }
    };

    // Step 2: Check authentication via `claude auth status`.
    // Returns JSON with {"loggedIn": true/false} — no API call needed.
    // `claude --version` always succeeds regardless of auth state, so we
    // need this separate check to verify the user is actually logged in.
    let auth_output = command(&binary)
        .await
        .arg("auth")
        .arg("status")
        .env_remove("CLAUDECODE")
        .env_remove("CLAUDE_CODE_ENTRYPOINT")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .await;

    let authenticated = match auth_output {
        Ok(out) if out.status.success() => {
            let stdout = String::from_utf8_lossy(&out.stdout);
            // Parse the JSON to check loggedIn field
            serde_json::from_str::<serde_json::Value>(&stdout)
                .ok()
                .and_then(|v| v.get("loggedIn")?.as_bool())
                .unwrap_or(false)
        }
        _ => false,
    };

    Ok(AuthResult {
        installed: true,
        authenticated,
        version,
        error: if !authenticated {
            Some(
                "Claude CLI is installed but not authenticated. Run `claude login` in a terminal."
                    .to_string(),
            )
        } else {
            None
        },
    })
}

// ============================================================================
// Open terminal for login
// ============================================================================

#[tauri::command]
pub async fn open_terminal_for_login() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg("-a")
            .arg("Terminal")
            .spawn()
            .map_err(|e| format!("Failed to open Terminal: {}", e))?;
        Ok(())
    }
    #[cfg(target_os = "linux")]
    {
        // Try common terminal emulators
        let terminals = ["x-terminal-emulator", "gnome-terminal", "xterm"];
        for term in &terminals {
            if Command::new(term).spawn().is_ok() {
                return Ok(());
            }
        }
        Err("Could not find a terminal emulator".to_string())
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .arg("/c")
            .arg("start")
            .arg("cmd")
            .spawn()
            .map_err(|e| format!("Failed to open terminal: {}", e))?;
        Ok(())
    }
}

// ============================================================================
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
async fn resolve_binary(name: &str) -> Result<String, String> {
    if which_exists(name).await {
        return Ok(name.into());
    }
    if name == "cursor-agent" && which_exists("agent").await {
        return Ok("agent".into());
    }
    Err(format!("{name} CLI not found on PATH"))
}

type ModelCache = Mutex<HashMap<String, Vec<String>>>;
static MODELS: OnceLock<ModelCache> = OnceLock::new();

fn parse_models(text: &str, gemini: bool) -> Vec<String> {
    text.lines()
        .filter_map(|line| {
            let id = line
                .trim_start_matches(|c: char| c.is_whitespace() || "-*•".contains(c))
                .split_whitespace()
                .next()?;
            let id = id.trim_start_matches("models/");
            if gemini && id != "auto" && !id.starts_with("gemini-") {
                return None;
            }
            if !gemini && !id.contains('-') && !matches!(id, "auto" | "composer" | "default") {
                return None;
            }
            id.chars()
                .all(|c| c.is_ascii_alphanumeric() || "-_./:".contains(c))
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
            if let Ok(config) = read(".codex/config.toml").parse::<toml::Value>() {
                if let Some(model) = config.get("model").and_then(|v| v.as_str()) {
                    models.push(model.into());
                }
            }
            if let Ok(json) = serde_json::from_str::<Value>(&read(".codex/models_cache.json")) {
                for item in json["models"].as_array().into_iter().flatten() {
                    if item["visibility"] != "hide" {
                        if let Some(slug) = item["slug"].as_str() {
                            models.push(slug.to_owned());
                        }
                    }
                }
            }
        }
        "cursor-agent" | "gemini" | "gemini-sdk" => {
            let gemini = tool.starts_with("gemini");
            let bin = resolve_binary(if gemini { "gemini" } else { "cursor-agent" }).await?;
            let out = timeout(
                Duration::from_secs(25),
                command(&bin).await.arg("--list-models").output(),
            )
            .await
            .map_err(|_| format!("{bin} --list-models timed out"))?
            .map_err(|e| e.to_string())?;
            let stdout = String::from_utf8_lossy(&out.stdout);
            let stderr = String::from_utf8_lossy(&out.stderr);
            let list = parse_models(&stdout, gemini);
            if !out.status.success() || list.is_empty() {
                let hint = if gemini {
                    "Run gemini to sign in"
                } else {
                    "Run cursor-agent login"
                };
                return Err(format!("{hint}. {stderr} {stdout}"));
            }
            models.extend(list);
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
        let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes))
            .with_guessed_format()
            .map_err(|e| e.to_string())?;
        let mut limits = image::Limits::default();
        limits.max_alloc = Some(256 * 1024 * 1024);
        reader.limits(limits);
        reader
            .decode()
            .map_err(|e| e.to_string())?
            .save(dir.path().join(format!("{i}.png")))
            .map_err(|e| e.to_string())?;
    }
    Ok(Some(dir))
}

fn configure(cmd: &mut Command, tool: &str, p: &AgentPayload, dir: Option<&tempfile::TempDir>) {
    let mut prompt = match &p.system_prompt {
        Some(sys) => format!("{sys}\n\n{}", p.prompt),
        None => p.prompt.clone(),
    };
    match tool {
        "claude" => {
            cmd.args([
                "-p",
                "--verbose",
                "--output-format",
                "stream-json",
                "--include-partial-messages",
            ]);
        }
        "codex" => {
            cmd.args(["exec", "--json", "--skip-git-repo-check"]);
        }
        "gemini" => {
            cmd.args(["-o", "stream-json"]);
        }
        "cursor-agent" => {
            cmd.args([
                "-p",
                "--mode",
                "ask",
                "--output-format",
                "stream-json",
                "--stream-partial-output",
            ]);
        }
        _ => unreachable!(),
    }
    if let Some(key) = p.api_key.as_deref().filter(|s| !s.is_empty()) {
        if tool == "codex" {
            cmd.env("OPENAI_API_KEY", key);
        }
        if tool == "gemini" {
            cmd.env("GOOGLE_API_KEY", key);
        }
    }
    if let Some(model) = p
        .model
        .as_deref()
        .filter(|s| !s.is_empty() && *s != "default")
    {
        cmd.arg(if matches!(tool, "claude" | "cursor-agent") {
            "--model"
        } else {
            "-m"
        })
        .arg(model);
    }
    if matches!(tool, "claude" | "cursor-agent") {
        if let Some(id) = &p.agent_session_id {
            cmd.arg("--resume").arg(id);
        }
    }
    if let Some(dir) = dir {
        if tool != "codex" && !p.trust_temporary_workspace {
            cmd.arg(if tool == "gemini" {
                "--include-directories"
            } else {
                "--add-dir"
            })
            .arg(dir.path());
        }
        if tool != "codex" {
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
    if tool == "gemini" {
        cmd.arg(format!("--prompt={prompt}"));
    } else {
        cmd.arg("--").arg(prompt);
    }
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
}

#[derive(Default)]
struct Stream {
    output: String,
    delta: bool,
    failure: Option<String>,
}

impl Stream {
    fn parse(&mut self, v: &Value) -> Option<StreamEvent> {
        let kind = v["type"].as_str()?;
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
                let content = &v["message"]["content"];
                let t: String = content
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|b| b["text"].as_str())
                    .collect();
                if t == self.output && !t.is_empty() && v.get("timestamp_ms").is_some() {
                    return None;
                }
                t
            }
            "message" if v["role"] == "assistant" => v["content"].as_str()?.to_owned(),
            "item.completed" if v["item"]["type"] == "agent_message" => {
                v["item"]["text"].as_str()?.to_owned()
            }
            "result" if self.output.is_empty() => v["result"].as_str().unwrap_or("").to_owned(),
            "system" | "init" | "result" => String::new(),
            _ => return None,
        };
        let session = v["session_id"].as_str().map(str::to_owned);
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
    // Only the fresh, private directory may be trusted. Never pass a project,
    // a user-provided path, or the caller's working directory to these flags.
    let scratch;
    if p.trust_temporary_workspace && matches!(tool, "gemini" | "cursor-agent") {
        scratch = tempfile::Builder::new()
            .prefix("mirage-cli-")
            .tempdir()
            .map_err(|e| e.to_string())?;
        cmd.current_dir(dir.as_ref().unwrap_or(&scratch).path());
        if tool == "cursor-agent" {
            cmd.args(["--sandbox", "enabled", "--trust"]);
        } else {
            cmd.arg("--skip-trust");
        }
    } else {
        cmd.current_dir(cwd);
    }
    configure(&mut cmd, tool, &p, dir.as_ref());
    let mut child = cmd.spawn().map_err(|e| format!("{bin}: {e}"))?;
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
    let (status, stderr) = tokio::try_join!(read, errors).map_err(|e| format!("{bin}: {e}"))?;
    if !status.success() || stream.output.is_empty() || stream.failure.is_some() {
        let mut reason = stream
            .failure
            .unwrap_or_else(|| format!("{bin}: no response ({status})"));
        if !stderr.is_empty() {
            reason.push_str("\n");
            reason.push_str(&stderr);
        }
        if reason.to_lowercase().contains("trust") && !p.trust_temporary_workspace {
            reason.insert_str(
                0,
                "In Dev space, review the setting for a temporary CLI workspace.\n",
            );
        }
        return Err(reason);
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
            configure(&mut cmd, tool, &p, Some(&dir));
            let args = format!("{cmd:?}");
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
