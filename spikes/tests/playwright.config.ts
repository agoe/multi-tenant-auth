import { defineConfig, devices } from "@playwright/test";

// The same spec runs against both variants, each served by `vite preview` with the production CSP.
// SPIKE=a|b selects the variant (see spikes/README.md).
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;
const variant = process.env.SPIKE ?? "a";
const port = variant === "a" ? 5291 : 5292;
const dir = variant === "a" ? "a-daisy" : "b-preline";

export default defineConfig({
  testDir: "tests",
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 5_000 },
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${port}`, trace: "retain-on-failure" },
  webServer: { command: `pnpm --dir ../${dir} build && pnpm --dir ../${dir} preview`, url: `http://127.0.0.1:${port}`, reuseExistingServer: false, timeout: 120_000 },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], launchOptions: { executablePath } } }],
});
