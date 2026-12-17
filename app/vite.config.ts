import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Tauri expects a fixed port and doesn't want Vite clearing its output.
export default defineConfig({
  plugins: [react()],
  // Harper finds its WebAssembly next to its own module, which Vite's pre-bundling would break.
  optimizeDeps: { exclude: ["harper.js"] },
  clearScreen: false,
  server: { port: 5173, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  // The bundle loads from disk inside the app, so its size doesn't matter the way it would on the web.
  build: { chunkSizeWarningLimit: 2000 },
});
