<div align="center">

<img src="freely/src-tauri/icons/128x128@2x.png" alt="Mirage logo" width="96" height="96" />

# Mirage

**A fast, stealth macOS AI overlay powered by your local CLI agents — no extra subscriptions, no API-key lock-in.**

[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE)
[![Platform: macOS Apple Silicon](https://img.shields.io/badge/macOS-Apple%20Silicon-black?logo=apple)](https://github.com/orangutangent/mirage/releases/latest)
[![Built with Tauri v2](https://img.shields.io/badge/Tauri-v2%20%2B%20Rust-orange?logo=tauri)](https://tauri.app)

[Download Latest Release](https://github.com/orangutangent/mirage/releases/latest) · [Features](#why-mirage) · [Local CLI Setup](#local-cli-agents) · [Shortcuts](#keyboard-shortcuts) · [Build from Source](#build-from-source)

<br />

<img src="docs/mirage-preview.jpg" alt="Mirage floating overlay preview" width="880" />

</div>

---

## Why Mirage?

Most desktop AI overlays either charge monthly subscriptions on top of your existing AI plans, run bloated Electron wrappers, or break stealth by stealing focus and spawning native OS popups.

**Mirage** is a lightweight (~24 MB) native **Rust + Tauri v2** overlay designed to stay out of the way and plug directly into the CLI agents already installed and authenticated on your Mac:

- **Invisible on screen shares & recordings** — macOS window content protection (`content_protected(true)` / `NSWindowSharingNone`) keeps Mirage hidden from Zoom, Google Meet, Teams, Discord, and OBS.
- **Zero-focus-steal workflow** — toggle the overlay, snap a screenshot, scroll long answers, move the window, or send clipboard text without pulling focus away from your IDE or browser. Optional auto-return focus right after sending from the input box.
- **4 Local CLI Agents out of the box** — **Claude Code**, **OpenAI Codex**, **Gemini CLI**, and **Cursor CLI** using your existing terminal OAuth/subscription logins (optional API keys are never required).
- **Tuned for speed (`Effort` + `⚡ Turbo`)** — switch reasoning effort (`Low` / `Medium` / `High`) right from the overlay bar, resume sessions per chat (`--resume`), and auto-compress Retina screenshots to `1440px` before sending.
- **Zero native `<select>` popups** — custom frosted-glass DOM dropdowns with search and live CLI sign-in indicators, so menus never leak as separate macOS popups on screen shares.
- **Local Whisper dictation** — built-in `whisper.cpp` GGML support with bundled VAD/ONNX assets for offline voice-to-draft dictation.
- **100% open source, zero paywalls** — every feature (window movement, custom shortcuts, prompts, CLI routing) is unlocked and local-first.

---

## Install (macOS Apple Silicon)

1. Download **`Mirage_0.1.0_aarch64.dmg`** from the [Releases page](https://github.com/orangutangent/mirage/releases/latest).
2. Open the `.dmg` and drag **Mirage.app** into **Applications**.
3. Since this open-source build is ad-hoc signed (not Apple-notarized), clear the macOS quarantine flag on first launch if prompted:
   ```bash
   xattr -cr /Applications/Mirage.app
   ```
4. Launch **Mirage**, open **Dev space → Local CLI agents**, verify sign-in status, and click **Test CLI**.

---

## Local CLI Agents

Mirage automatically resolves your login shell `PATH` (`nvm`, Homebrew, `~/.local/bin`, `~/.bun/bin`, ChatGPT's bundled Codex CLI) even when launched from Finder or Spotlight.

| Agent | Terminal Sign-In | Model Catalog | Screenshot Input |
| :--- | :--- | :--- | :--- |
| **Claude Code** | `claude auth login` | `sonnet`, `opus`, `haiku` + `~/.claude/settings.json` | Temp PNG via `--add-dir` |
| **OpenAI Codex** | `codex login` | `~/.codex/models_cache.json` (OAuth, no API key needed) | Native `-i <file>` flag |
| **Gemini CLI** | `gemini` (Google OAuth) | `gemini --list-models` + `~/.gemini/settings.json` | Temp PNG via `--include-directories` |
| **Cursor CLI** | `cursor-agent login` | `cursor-agent --list-models` | Temp PNG in `--mode ask` |

- **Effort control:** `Low` (default for fastest TTFT), `Medium`, or `High` for Codex, Claude, and explicit Cursor models.
- **Turbo (`⚡`):** sets `Low` effort and instructs the agent to respond directly and concisely.
- **Session continuity:** each CLI resumes its own conversation session inside a chat; start a new chat (`⌘⇧N`) for clean context.
- **Privacy:** temporary screenshots are resized (max `1440px` long edge) and automatically deleted as soon as the CLI process exits.

---

## Keyboard Shortcuts

Every global shortcut works **without focusing Mirage** and can be remapped in **Cursor & Shortcuts**:

| Shortcut (macOS) | Action |
| :--- | :--- |
| `⌘ ⇧ Space` | Show / hide overlay (without stealing focus) |
| `⌘ ⇧ I` | Focus input box (auto-returns focus after send / `Esc`) |
| `⌘ ⇧ S` | Capture screen & **send immediately** (with dedicated quick-shot prompt) |
| `⌘ ⇧ E` | Capture screen & **attach only** (without sending) |
| `⌘ ⇧ A` | Capture selected screen region |
| `⌘ ⇧ Return` | Send current draft (or clipboard text if draft is empty) without focus |
| `⌘ ⇧ ↑` / `⌘ ⇧ ↓` | Scroll AI response up / down without leaving your IDE |
| `⌘ ⌥ Arrows` | Move overlay window across the screen |
| `⌘ ⇧ C` | Copy the last code block from the response |
| `⌘ ⇧ N` | Start a new chat (reset context) |
| `⌘ ⇧ M` | Cycle active CLI agent (`Claude → Codex → Gemini → Cursor`) |
| `Esc` | Stop active generation or hide overlay |

---

## Local Whisper Dictation

In **Dev space → STT Providers**, select **Local Whisper**, point to any `whisper.cpp` GGML model file (e.g. `ggml-small.bin` or `ggml-large-v3-turbo.bin` for multilingual/Russian support), click **Load model**, and use the microphone button in the overlay. Recognized speech is inserted directly into the draft.

---

## Build from Source

Requires **Node.js 22.12+**, **Rust 1.88+**, **Xcode Command Line Tools**, and **CMake 3.x**.

```bash
git clone https://github.com/orangutangent/mirage.git
cd mirage/freely
npm ci --legacy-peer-deps
npm run tauri build
```

The built bundle will be at `freely/src-tauri/target/release/bundle/macos/Mirage.app`.

### Running Tests

```bash
# Frontend
cd freely && npm test && npm run build

# Rust backend
cd freely/src-tauri && cargo check && cargo test
```

---

## License, Lineage & Acknowledgments

**Modified version of Freely and Pluely · 2026-12-22**

Copyright (c) 2026 Denis (`orangutangent`) — Mirage modifications, CLI orchestration upgrades, custom UI controls, and branding (licensed under **GNU GPL-3.0**).

Mirage is a fork of **[Freely](https://github.com/lambdaflows/freely)** (GPL-3.0), which itself was built on **[Pluely](https://github.com/iamsrikanthnani/pluely)** by Srikanth Nani (GPL-3.0), with CLI agent integration originally inspired by **[Agor](https://github.com/AgorLive)**. Original authors retain their respective copyrights. See [LICENSE](LICENSE), [NOTICE.md](NOTICE.md), and [CHANGELOG.md](CHANGELOG.md) for full details.
