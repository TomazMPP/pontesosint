/// <reference types="vitest/config" />
import { fileURLToPath, URL } from "node:url";
import process from "node:process";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
const host = process.env.TAURI_DEV_HOST;
// https://vite.dev/config/
export default defineConfig(() => ({
    plugins: [react(), tailwindcss()],
    resolve: {
        alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    },
    // The dev-only browser preview loads SQLite as WASM; Vite must not prebundle it.
    optimizeDeps: { exclude: ["@sqlite.org/sqlite-wasm"] },
    // Tauri: keep Rust errors visible and use a fixed port.
    clearScreen: false,
    server: {
        port: 1420,
        strictPort: true,
        host: host || false,
        hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
        // Rust build output churns constantly; migrations stay watched (the
        // browser preview imports them).
        watch: { ignored: ["**/src-tauri/target/**", "**/src-tauri/gen/**"] },
    },
    build: {
        target: "es2022",
        chunkSizeWarningLimit: 1500,
    },
    test: {
        environment: "node",
        include: ["src/**/*.test.ts"],
    },
}));
