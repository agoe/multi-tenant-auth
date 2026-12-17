import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// In development the browser uses the same HTTPS origin as production through the local nginx
// (PUBLIC_BASE_URL); nginx routes /api/* to Spring and everything else, HMR included, to Vite.
const publicHost = process.env.PUBLIC_HOST ?? "app.localhost";
const publicPort = Number(process.env.PUBLIC_PORT ?? "8443");

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: Number(process.env.VITE_PORT ?? "5173"),
    strictPort: true,
    allowedHosts: [publicHost],
    hmr: { protocol: "wss", host: publicHost, clientPort: publicPort },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
