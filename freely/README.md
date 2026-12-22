# Mirage

**Modified version of Freely and Pluely · 2026-12-22**

This fork changes branding and the bundle ID, removes license checks and updates CLI agents, screenshot handling, model selection and keyboard shortcuts. See [CHANGELOG](../CHANGELOG.md).

## Build on macOS

Use Node 22.12+, Rust 1.88+, Xcode command line tools and CMake 3.x. From the freely directory run `npm ci --legacy-peer-deps`, then `npm run tauri build`. Find Mirage.app in src-tauri/target/release/bundle/macos. The new bundle ID uses separate app storage.

## Local agents

Open Dev space, select the CLI, click Refresh models and run Test CLI. The test sends a one-word request to your chosen provider. The default option leaves model selection to the installed CLI. An optional API key is stored locally in the selected provider settings. Leave it empty for CLI login.

| Provider | Sign in from Terminal | Image input |
| --- | --- | --- |
| Claude | Start `claude` and use `/login` | Read a temporary PNG through an added directory |
| Codex | `codex login` | One native image argument per file |
| Gemini | Start `gemini` and choose your login | Read PNGs in the included directory |
| Cursor | `cursor-agent login` | Read PNGs in ask mode |

Gemini and Cursor can require a trusted directory. Dev space offers an opt-in per agent for a new temporary directory containing only the attachments for that request. It is removed when the CLI finishes. CLI providers can transmit prompts and images to their services.

## Keyboard and audio

On macOS use Command Shift Space to toggle Mirage, Command Shift I to edit and Command Shift M to cycle agents. Command Shift S immediately sends a screenshot. Command Shift E attaches it. Command Shift A selects a region. Command Shift Return sends the current draft or, if empty, the clipboard. Review or disable bindings under Cursor & Shortcuts.

Choose Local Whisper in Dev space, load an absolute path to a whisper.cpp GGML model and enable the microphone. Recognized speech is inserted into the draft. The model is supplied separately. The microphone activity detector and ONNX runtime assets are bundled from npm dependencies.

## Checks

From the app directory run `npm test` and `npm run build`. In src-tauri run `cargo check` and `cargo test`. The two environment-specific tests can also be run explicitly.

```sh
cargo test --lib gui_path -- --ignored --nocapture
MIRAGE_TEST_MODEL=/path/to/ggml-tiny.en.bin MIRAGE_TEST_WAV=/path/to/speech.wav cargo test --lib synthetic_dictation -- --ignored --nocapture
```

The dictation fixture must be a mono 16 kHz PCM16 WAV containing the phrase “speech recognition”.

## Lineage & Acknowledgments

Mirage is a modified version of [Freely](https://github.com/lambdaflows/freely) (GPL-3.0), based on [Pluely](https://github.com/iamsrikanthnani/pluely) by Srikanth Nani (GPL-3.0). [Agor](https://github.com/AgorLive) inspired the CLI agent integration. Original authors retain their copyrights. See LICENSE and CHANGELOG.md.
