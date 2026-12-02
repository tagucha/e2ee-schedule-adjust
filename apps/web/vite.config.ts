import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import { appTitle } from "./src/copy/index.ts"

export default defineConfig({
  plugins: [react(), tailwindcss(), { name: "application-title", transformIndexHtml: html => html.replace("__APP_TITLE__", appTitle) }],
  server: {
    host: "127.0.0.1",
    allowedHosts: [".trycloudflare.com"],
    fs: {
      deny: [".env", ".env.*", "*.{crt,pem,key,p12,pfx,cer,der}", ".npmrc", ".yarnrc.yml", "**/.git/**", ".dev.vars*"],
    },
    proxy: {
      "/api": "http://127.0.0.1:8787",
      "^/__turnstile/api\\.js$": {
        target: "http://127.0.0.1:8789",
        rewrite: () => "/api.js",
      },
    },
  },
})
