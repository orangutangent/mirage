import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";

// Keep microphone activation offline with the same assets in development and release.
const vadDir = path.resolve(__dirname, "public/vad");
mkdirSync(vadDir, {recursive:true});
for (const name of ["silero_vad_legacy.onnx", "vad.worklet.bundle.min.js"]) {
  copyFileSync(path.resolve(__dirname, "node_modules/@ricky0123/vad-web/dist", name), path.join(vadDir, name));
}
const ortDir = path.resolve(__dirname, "node_modules/onnxruntime-web/dist");
for (const name of readdirSync(ortDir).filter(name => name.endsWith(".wasm"))) {
  copyFileSync(path.join(ortDir, name), path.join(vadDir, name));
}
import tailwindcss from "@tailwindcss/vite";

const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
