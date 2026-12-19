// Mobile and touch (P6, EAA/BFSG): on a phone-sized touch screen the sheets fill the screen, the
// Base UI comboboxes, chips, tabs and menus work by tap, nothing scrolls sideways, and axe stays
// clean. Runs in the "mobile" Playwright project (Pixel 7 profile) as owner@example.test.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { DEMO, SEED, signIn } from "./stack.ts";

test.describe.configure({ mode: "serial" });

const run = Date.now().toString(36);
const ORG = `${DEMO}/o/test-org`;

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

async function axe(page: Page, label: string) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(result.violations.map((v) => `${label}: ${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
}

test.beforeEach(async ({ page }) => {
  await page.goto(DEMO);
  expect(await signIn(page, SEED.owner, SEED.password)).toBe(200);
});

test("phone: customer sheet fills the screen; select, tabs and close work by tap", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto(`${ORG}/customers`);
  await expect(page.getByRole("heading", { name: "Customers", level: 1 }).or(page.getByRole("heading", { name: "Customers" }).first())).toBeVisible();
  await noSidewaysScroll(page);

  await page.getByRole("button", { name: "New customer" }).tap();
  const sheet = page.getByRole("dialog", { name: "New customer" });
  await expect(sheet).toBeVisible();
  const box = (await sheet.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(Math.round(box.width)).toBe(viewport.width);
  expect(Math.round(box.height)).toBe(viewport.height);

  await sheet.getByLabel("Name", { exact: true }).tap();
  await sheet.getByLabel("Name", { exact: true }).fill(`E2E Mobile ${run}`);
  await sheet.getByRole("combobox", { name: "Industry" }).tap();
  const industry = page.getByRole("listbox", { name: "Industry" });
  await expect(industry).toBeVisible();
  const first = industry.getByRole("option").first();
  const chosen = (await first.innerText()).split("\n")[0]!.trim();
  await first.tap();
  await expect(industry).toBeHidden();
  await expect(sheet.getByRole("combobox", { name: "Industry" })).toHaveValue(chosen);

  await sheet.getByRole("tab", { name: "Contacts" }).tap();
  await expect(sheet.getByRole("tab", { name: "Contacts" })).toHaveAttribute("aria-selected", "true");
  await axe(page, "mobile new customer sheet");

  // Closing with edits asks first, also by tap.
  await sheet.getByRole("button", { name: "Close" }).tap();
  const discard = page.getByRole("alertdialog", { name: "Discard changes?" });
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "Keep editing" }).tap();
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Create", exact: true }).tap();
  const saved = page.getByRole("dialog", { name: `E2E Mobile ${run}` });
  await expect(saved).toBeVisible();
  await saved.getByRole("button", { name: "Close" }).tap();
  await expect(saved).toBeHidden();
  await noSidewaysScroll(page);
  expect(errors).toEqual([]);
});

test("phone: a project's labels are chosen and removed by tap, the nested sheet stacks", async ({ page }) => {
  await page.goto(`${ORG}/customers`);
  await page.getByRole("link", { name: `E2E Mobile ${run}` }).tap();
  const customer = page.getByRole("dialog", { name: `E2E Mobile ${run}` });
  await expect(customer).toBeVisible();
  await customer.getByRole("tab", { name: "Projects" }).tap();
  await customer.getByRole("button", { name: "New project" }).tap();
  const project = page.getByRole("dialog", { name: "New project" });
  await expect(project).toBeVisible();
  // Only the top sheet is exposed; the customer sheet below is hidden from assistive technology.
  await expect(customer).toBeHidden();

  await project.getByLabel("Name", { exact: true }).fill("Phone");
  await project.getByRole("combobox", { name: "Labels" }).tap();
  const labels = page.getByRole("listbox", { name: "Labels" });
  await labels.getByRole("option", { name: /^Audit/ }).tap();
  await labels.getByRole("option", { name: /^Urgent/ }).tap();
  // While the list is open on a touch screen, Base UI hides the rest from assistive technology, so
  // the finger taps the sheet's title by position to close it.
  await project.locator("h2").tap();
  await expect(labels).toBeHidden();
  await expect(project).toBeVisible();
  await project.getByRole("button", { name: "Remove Urgent" }).tap();
  await expect(project.getByRole("button", { name: "Remove Urgent" })).toHaveCount(0);
  await expect(project.getByRole("button", { name: "Remove Audit" })).toBeVisible();
  await axe(page, "mobile project sheet");

  await project.getByRole("button", { name: "Create", exact: true }).tap();
  const saved = page.getByRole("dialog", { name: "Phone" });
  await expect(saved).toBeVisible();
  await saved.getByRole("button", { name: "Close" }).tap();
  await expect(customer).toBeVisible();
  await expect(customer.getByRole("link", { name: "Phone" })).toBeVisible();
});
