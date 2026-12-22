# Mirage

**Modified version of Freely and Pluely · 2026-12-22**

This fork changes branding and the bundle ID, removes license checks and updates CLI agents, screenshot handling, model selection and keyboard shortcuts. See [CHANGELOG](../CHANGELOG.md).

## Build on macOS

Use Node 22.12+, Rust 1.88+, Xcode command line tools and CMake 3.x. From the freely directory run `npm ci --legacy-peer-deps`, then `npm run tauri build`. Find Mirage.app in src-tauri/target/release/bundle/macos. The new bundle ID uses separate app storage.

## Lineage & Acknowledgments

Mirage is a modified version of [Freely](https://github.com/lambdaflows/freely) (GPL-3.0), based on [Pluely](https://github.com/iamsrikanthnani/pluely) by Srikanth Nani (GPL-3.0). [Agor](https://github.com/AgorLive) inspired the CLI agent integration. Original authors retain their copyrights. See LICENSE and CHANGELOG.md.
