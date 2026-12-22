# Mirage

**Modified version of Freely and Pluely · 2026-12-22**

This fork changes branding and the bundle ID, removes license checks and updates CLI agents, screenshot handling, model selection and keyboard shortcuts. See [CHANGELOG](../CHANGELOG.md).

## Build on macOS

Use Node 22.12+, Rust 1.88+, Xcode command line tools and CMake 3.x. From the freely directory run `npm ci --legacy-peer-deps`, then `npm run tauri build`. Find Mirage.app in src-tauri/target/release/bundle/macos. The new bundle ID uses separate app storage.

## Local agents

Open Dev space → Local CLI agents. Check the sign-in indicator, use Login to open Terminal, then click Check sign-in. Refresh models updates the catalog. Test CLI sends a short request to your chosen provider and shows elapsed time to first text. The default option leaves model selection to the installed CLI. An optional API key is stored locally in the selected provider settings. Leave it empty for CLI login.

| Provider | Sign in from Terminal | Image input |
| --- | --- | --- |
| Claude | `claude auth login` | Read a temporary PNG through an added directory |
| Codex | `codex login` | One native image argument per file |
| Gemini | Start `gemini` and choose your login | Read PNGs in the included directory |
| Cursor | `agent login` or `cursor-agent login` | Read PNGs in ask mode |

The overlay remembers a model per agent. Choose Low (the default), Medium or High for Codex, Claude and explicit Cursor models. Turbo selects Low and requests a brief answer. Gemini and automatic Cursor model selection have no effort flag. If Codex rejects your default model, pick a different entry in the model menu. Mirage marks the rejected entry and leaves your CLI configuration intact.

Each provider resumes its own session within a chat. Start a new chat for independent context. Cursor runs in ask mode with sandboxing and trusts the dedicated Mirage workspace. Trust for Gemini is opt-in. Screenshots are reduced to a maximum long edge of 1440 pixels. Temporary image files are removed after the process exits. CLI providers can transmit prompts and images to their services.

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
