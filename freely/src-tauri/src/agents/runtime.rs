use super::{cli_path, command, cursor, home, timeout, Duration, Value};
use serde::Serialize;
use std::{env, ffi::OsString, path::Path};

fn executable(path: &Path) -> bool {
    let Ok(meta) = path.metadata() else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if meta.permissions().mode() & 0o111 == 0 {
            return false;
        }
    }
    meta.is_file()
}

pub(super) async fn resolve_binary(name: &str) -> Result<String, String> {
    let paths = cli_path().await;
    let names = if name == "cursor-agent" {
        vec!["agent", "cursor-agent"]
    } else {
        vec![name]
    };
    for candidate in names {
        for dir in env::split_paths(paths) {
            for ext in if cfg!(windows) {
                &[".exe", ".cmd", ".bat"][..]
            } else {
                &[""][..]
            } {
                let path = dir.join(format!("{candidate}{ext}"));
                if executable(&path) {
                    return Ok(path.to_string_lossy().into_owned());
                }
            }
        }
    }
    Err(format!("{name} CLI not found on PATH"))
}

pub(super) async fn child_path(bin: &str) -> OsString {
    let base = cli_path().await;
    let parent = Path::new(bin).parent();
    env::join_paths(
        parent
            .into_iter()
            .map(Path::to_owned)
            .chain(env::split_paths(base).filter(|p| Some(p.as_path()) != parent)),
    )
    .unwrap_or_else(|_| base.clone())
}

pub(super) fn settings(path: &str) -> Value {
    std::fs::read(home().join(path))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

pub(super) fn codex_models(cache: &Value) -> Vec<String> {
    cache
        .as_array()
        .or_else(|| cache["models"].as_array())
        .into_iter()
        .flatten()
        .filter(|m| m["visibility"] != "hide")
        .filter_map(|m| m["slug"].as_str())
        .filter(|id| *id != "codex-auto-review")
        .map(str::to_owned)
        .collect()
}

pub(super) async fn output(name: &str, args: &[&str], seconds: u64) -> Option<(bool, String)> {
    let bin = resolve_binary(name).await.ok()?;
    let out = timeout(
        Duration::from_secs(seconds),
        command(&bin).await.args(args).output(),
    )
    .await
    .ok()?
    .ok()?;
    let mut raw = String::from_utf8_lossy(&out.stdout).into_owned();
    if name != "claude" && (raw.trim().is_empty() || args != ["--list-models"]) {
        raw.push('\n');
        raw.push_str(&String::from_utf8_lossy(&out.stderr));
    }
    Some((out.status.success(), cursor::clean(&raw)))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Auth {
    pub installed: bool,
    pub logged_in: bool,
    detail: String,
}

async fn status(name: &str) -> Auth {
    if resolve_binary(name).await.is_err() {
        return Auth {
            installed: false,
            logged_in: false,
            detail: "CLI not found".into(),
        };
    }
    let signed = |detail: String| Auth {
        installed: true,
        logged_in: true,
        detail,
    };
    let missing = |detail: &str| Auth {
        installed: true,
        logged_in: false,
        detail: detail.into(),
    };
    let args = match name {
        "codex" => &["login", "status"][..],
        "claude" => &["auth", "status"][..],
        "cursor-agent" => &["status"][..],
        _ => {
            let accounts = settings(".gemini/google_accounts.json");
            if let Some(account) = accounts["active"].as_str().filter(|s| !s.is_empty()) {
                return signed(account.into());
            }
            if home().join(".gemini/oauth_creds.json").is_file() {
                return signed("Google OAuth".into());
            }
            if env::var("GEMINI_API_KEY").is_ok_and(|s| !s.trim().is_empty()) {
                return signed("API key".into());
            }
            return missing("Not signed in");
        }
    };
    let Some((ok, raw)) = output(name, args, 12).await else {
        return missing("Status unavailable");
    };
    let lower = raw.to_lowercase();
    match name {
        "codex" if ok && lower.contains("logged in") && !lower.contains("not logged") => signed(
            if lower.contains("chatgpt") {
                "ChatGPT"
            } else {
                "OpenAI"
            }
            .into(),
        ),
        "claude" => {
            let v: Value = serde_json::from_str(raw.trim()).unwrap_or_default();
            if v["loggedIn"] == true {
                return signed(
                    ["email", "subscriptionType"]
                        .iter()
                        .filter_map(|k| v[*k].as_str())
                        .collect::<Vec<_>>()
                        .join(" · "),
                );
            }
            missing("Not signed in")
        }
        "cursor-agent" if ok && !lower.contains("not logged") && !lower.contains("not signed") => {
            signed(
                raw.split_whitespace()
                    .find(|word| word.contains('@'))
                    .unwrap_or("Cursor")
                    .into(),
            )
        }
        _ => missing("Not signed in"),
    }
}

#[tauri::command]
pub async fn auth_status() -> std::collections::HashMap<String, Auth> {
    let (a, b, c, d) = tokio::join!(
        status("claude"),
        status("codex"),
        status("cursor-agent"),
        status("gemini")
    );
    [
        ("claude-code".into(), a),
        ("codex".into(), b),
        ("cursor-agent".into(), c),
        ("gemini-sdk".into(), d),
    ]
    .into()
}

#[tauri::command]
pub async fn open_login(tool: String) -> Result<(), String> {
    let (name, args) = match tool.as_str() {
        "claude-code" => ("claude", "auth login"),
        "codex" => ("codex", "login"),
        "cursor-agent" => ("cursor-agent", "login"),
        "gemini-sdk" => ("gemini", ""),
        _ => return Err("Unknown CLI".into()),
    };
    let bin = resolve_binary(name).await?;
    if !cfg!(target_os = "macos") {
        return Err(format!("Run {name} {args} in a terminal"));
    }
    let quote = |s: &str| format!("'{}'", s.replace('\'', "'\"'\"'"));
    let line = format!(
        "cd ~ && PATH={} {} {args}",
        quote(&child_path(&bin).await.to_string_lossy()),
        quote(&bin)
    );
    let out=tokio::process::Command::new("/usr/bin/osascript")
        .args(["-e","on run argv\ntell application \"Terminal\"\nactivate\ndo script (item 1 of argv)\nend tell\nend run",&line])
        .output().await.map_err(|e|e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        Err(format!(
            "Unable to open Terminal. Run {name} {args} manually."
        ))
    }
}
