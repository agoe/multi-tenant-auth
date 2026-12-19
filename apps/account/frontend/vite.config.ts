import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// In development the browser uses the same HTTPS origin as production through the local nginx
// (https://<app>.<PUBLIC_DOMAIN>); nginx routes /api/* to Spring and everything else, HMR included, to Vite.
const publicHost = process.env.PUBLIC_HOST ?? "account.saas.localhost";
const publicPort = Number(process.env.PUBLIC_PORT ?? "8443");

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port: Number(process.env.VITE_PORT ?? "5174"),
    strictPort: true,
    allowedHosts: [publicHost],
    hmr: { protocol: "wss", host: publicHost, clientPort: publicPort },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
