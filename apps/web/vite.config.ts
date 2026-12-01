import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import { appTitle } from "./src/copy/index.ts"

export default defineConfig({
  plugins: [react(), { name: "application-title", transformIndexHtml: html => html.replace("__APP_TITLE__", appTitle) }],
  server: { proxy: { "/api": "http://127.0.0.1:8787" } },
})
