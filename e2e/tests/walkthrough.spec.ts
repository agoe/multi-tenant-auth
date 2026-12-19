import { expect, test } from "@playwright/test";
import { ACCOUNT, DEMO, SEED, signIn } from "./stack.ts";

/**
 * Every page as every seeded role: no error alerts, no failed requests, no browser errors and no
 * Content Security Policy violations. owner@example.test is owner of test-org and a plain member
 * of second-org. Run it against DEV_FRONTEND=built to check the strict CSP (see GETTING-STARTED).
 */
const pages = [
  `${ACCOUNT}/`,
  `${ACCOUNT}/o/test-org/members`,
  `${ACCOUNT}/o/test-org/roles`,
  `${ACCOUNT}/o/second-org/members`,
  `${ACCOUNT}/o/second-org/roles`,
  // Sheets over those pages; a user who may not use one gets a notice, not an error.
  `${ACCOUNT}/organizations/new`,
  `${ACCOUNT}/o/test-org/members/invite`,
  `${ACCOUNT}/o/test-org/roles/new`,
  `${DEMO}/`,
  `${DEMO}/o/test-org`,
  `${DEMO}/o/second-org`,
  `${DEMO}/o/test-org/customers`,
  `${DEMO}/o/second-org/customers`,
  `${DEMO}/o/test-org/projects`,
  `${DEMO}/o/second-org/projects`,
  `${DEMO}/o/test-org/customers/new`,
  `${DEMO}/o/test-org/projects/new`,
];

for (const email of [SEED.superadmin, SEED.viewer, SEED.owner]) {
  test(`every page works for ${email}`, async ({ page }) => {
    const problems: string[] = [];
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (e) => console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`));
    });
    page.on("console", (m) => {
      // A rate-limited sign-in (429) is retried by signIn and is not a problem of the page.
      if (m.type() === "error" && !m.text().includes("429")) problems.push(m.text());
    });
    page.on("pageerror", (e) => problems.push(String(e)));
    page.on("response", (r) => {
      if (r.status() >= 400 && r.status() !== 429) problems.push(`${r.status()} ${r.url()}`);
    });

    await page.goto(ACCOUNT);
    expect(await signIn(page, email, SEED.password)).toBe(200);
    await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();
    for (const url of pages) {
      const response = await page.goto(url);
      const csp = response?.headers()["content-security-policy"];
      if (csp) expect(csp, url).not.toContain("unsafe");
      await page.waitForLoadState("networkidle");
      await expect(page.getByRole("heading").first(), url).toBeVisible();
      expect(await page.getByRole("alert").allInnerTexts(), url).toEqual([]);
      if (/\/o\/[^/]+$/.test(url) && url.startsWith(DEMO)) {
        await page.getByRole("button", { name: "Ping" }).click();
        await expect(page.locator("output"), url).toHaveText("pong");
      }
    }
    expect(problems).toEqual([]);
  });
}
