import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The production CSP of the Spring apps (SecurityConfig.kt), enforced on `vite preview` so the
// spike is measured under it. Violations are reported in the browser console.
const csp =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; " +
  "connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { host: "127.0.0.1", port: 5281, strictPort: true },
  preview: { host: "127.0.0.1", port: 5291, strictPort: true, headers: { "Content-Security-Policy": csp } },
  build: { outDir: "dist", emptyOutDir: true },
});
