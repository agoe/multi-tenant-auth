import { defineConfig, devices } from "@playwright/test";

// End-to-end tests against the running dev stack (scripts/dev-start.sh): the real browser path
// through nginx, Spring and the auth service, with mail read from Mailpit. See scripts/e2e.sh.
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;

export default defineConfig({
  testDir: "tests",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  use: {
    // The local certificate is mkcert or self-signed; TLS itself is not under test here.
    ignoreHTTPSErrors: true,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "chromium", testIgnore: /mobile\.spec\.ts/, use: { ...devices["Desktop Chrome"], launchOptions: { executablePath } } },
    // Touch and a phone-sized viewport (Pixel 7 profile; iPhone profiles need WebKit).
    { name: "mobile", testMatch: /mobile\.spec\.ts/, use: { ...devices["Pixel 7"], launchOptions: { executablePath } } },
  ],
});
