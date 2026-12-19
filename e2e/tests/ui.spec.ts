// P6 acceptance: the designed components in the demo and account apps. Keyboard use and focus,
// strict dirty navigation, Undo, one request per double-click, field arrays with server errors
// mapped to their fields and tabs, German money input, and axe on every page and sheet.
// Runs as owner@example.test (owner of test-org) against the running stack, Vite or built. Customers
// it creates are named "E2E …"; scripts/e2e-clean.sh removes them before the next run.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { ACCOUNT, DEMO, SEED, signIn } from "./stack.ts";

test.describe.configure({ mode: "serial" });

const run = Date.now().toString(36);
const ORG = `${DEMO}/o/test-org`;

async function axe(page: Page, label: string) {
  // Let CSS transitions finish (a button that just got enabled fades from its disabled colors).
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(
    result.violations.map((v) => `${label}: ${v.id} (${v.nodes.length}) ${v.nodes[0]?.target} ${v.nodes[0]?.failureSummary?.replace(/\s+/g, " ")}`),
  ).toEqual([]);
}

const focusIsInside = (page: Page, name: string) =>
  page.evaluate((title) => {
    const dialog = [...document.querySelectorAll('[role="dialog"]')].find((d) => d.getAttribute("aria-label") === title || d.querySelector("h2")?.textContent === title);
    return !!dialog && dialog.contains(document.activeElement);
  }, name);

test.beforeEach(async ({ page }) => {
  await page.goto(DEMO);
  expect(await signIn(page, SEED.owner, SEED.password)).toBe(200);
});

test("customer sheet: keyboard, focus return, strict dirty navigation and Undo", async ({ page }) => {
  await page.goto(`${ORG}/customers`);
  const newButton = page.getByRole("button", { name: "New customer" });
  await newButton.focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "New customer" });
  await expect(sheet).toBeVisible();
  await expect.poll(() => focusIsInside(page, "New customer")).toBe(true);

  // Clean: Escape closes, and the focus goes back to the button that opened the sheet.
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/\/o\/test-org\/customers$/);
  await expect(newButton).toBeFocused();

  // Dirty: Escape, the browser's back button and a link all ask first; Keep editing keeps the edits.
  await page.keyboard.press("Enter");
  await sheet.getByLabel("Name", { exact: true }).fill(`Draft ${run}`);
  await page.keyboard.press("Escape");
  const discard = page.getByRole("alertdialog", { name: "Discard changes?" });
  await expect(discard).toBeVisible();
  await expect(discard.getByRole("button", { name: "Keep editing" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(discard).toHaveCount(0);
  await expect(sheet.getByLabel("Name", { exact: true })).toHaveValue(`Draft ${run}`);
  await page.goBack();
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "Keep editing" }).click();
  await expect(page).toHaveURL(/\/customers\/new$/);
  await expect(sheet.getByLabel("Name", { exact: true })).toHaveValue(`Draft ${run}`);

  // Undo puts the form back to how it was opened.
  await sheet.getByRole("button", { name: "Undo changes" }).click();
  await expect(sheet.getByLabel("Name", { exact: true })).toHaveValue("");
  await expect(sheet.getByRole("button", { name: "Undo changes" })).toBeDisabled();
  await expect(sheet.getByLabel("Name", { exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  // Discard really discards: dirty again, close, confirm.
  await newButton.click();
  await sheet.getByLabel("Name", { exact: true }).fill("Thrown away");
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await discard.getByRole("button", { name: "Discard" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Thrown away" })).toHaveCount(0);
});

test("customer contacts: a field array, server errors on their field and tab, one request per double-click", async ({ page }) => {
  const name = `E2E Contacts ${run}`;
  await page.goto(`${ORG}/customers/new`);
  const sheet = page.getByRole("dialog", { name: "New customer" });
  await sheet.getByLabel("Name", { exact: true }).fill(name);
  await sheet.getByRole("combobox", { name: "Industry" }).click();
  await page.getByRole("listbox", { name: "Industry" }).getByRole("option").first().click();
  await sheet.getByRole("tab", { name: "Contacts" }).click();
  await sheet.getByRole("button", { name: "Add contact" }).click();
  await expect(sheet.getByLabel("Contact 1 name")).toBeFocused();
  await sheet.getByLabel("Contact 1 name").fill("Ada");
  await sheet.getByRole("button", { name: "Add contact" }).click();
  await sheet.getByLabel("Contact 2 name").fill("Grace");
  await sheet.getByLabel("Contact 2 email").fill("grace@example.test");
  await sheet.getByRole("button", { name: "Move contact 2 up" }).click();
  await expect(sheet.getByLabel("Contact 1 name")).toHaveValue("Grace");

  // A 422 from the server lands on its field; the field's tab shows the count.
  let posts = 0;
  await page.route("**/api/organizations/*/customers", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    posts++;
    if (posts === 1) return route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ errors: { "contacts.1.name": "too_long" } }) });
    return route.fallback();
  });
  await sheet.getByRole("tab", { name: "General" }).click();
  await sheet.getByRole("button", { name: "Create", exact: true }).click();
  await expect(sheet.getByRole("tab", { name: /Contacts.*1 error/ })).toBeVisible();
  await expect(sheet.getByRole("tab", { name: "Contacts" , exact: false })).toHaveAttribute("aria-selected", "true");
  await expect(sheet.getByLabel("Contact 2 name")).toHaveAttribute("aria-invalid", "true");
  await expect(sheet.getByRole("link", { name: /^Contact name:/ })).toBeVisible();

  // The edits survive the failed save. A double-click sends one request.
  await expect(sheet.getByLabel("Contact 2 name")).toHaveValue("Ada");
  await sheet.getByRole("button", { name: "Create", exact: true }).dblclick();
  const saved = page.getByRole("dialog", { name });
  await expect(saved).toBeVisible();
  expect(posts).toBe(2);
  await saved.getByRole("tab", { name: "Contacts" }).click();
  await expect(saved.getByLabel("Contact 1 name")).toHaveValue("Grace");
  await expect(saved.getByLabel("Contact 1 email")).toHaveValue("grace@example.test");
  await expect(saved.getByLabel("Contact 2 name")).toHaveValue("Ada");
  await page.unroute("**/api/organizations/*/customers");
});

test("after a save the sheet stays open and guarded; a conflict can reload the other version", async ({ page }) => {
  const name = `E2E Follow ${run}`;
  await page.goto(`${ORG}/customers/new`);
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  const sheet = page.getByRole("dialog", { name });
  await expect(sheet).toBeVisible();

  // Save keeps the same sheet (no rebuild): the Save button is the same element afterwards.
  const save = sheet.getByRole("button", { name: "Save", exact: true });
  await save.evaluate((el) => ((window as unknown as { saveButton: Element }).saveButton = el));
  await sheet.getByLabel("Email", { exact: true }).fill("follow@example.test");
  await save.click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Undo changes" })).toBeDisabled();
  expect(await page.evaluate(() => document.contains((window as unknown as { saveButton: Element }).saveButton))).toBe(true);
  // ...and still asks before throwing away new edits.
  await sheet.getByLabel("Email", { exact: true }).fill("again@example.test");
  await page.keyboard.press("Escape");
  await page.getByRole("alertdialog", { name: "Discard changes?" }).getByRole("button", { name: "Keep editing" }).click();

  // Another tab saves first; this one reloads the other version instead of overwriting it.
  const other = await page.context().newPage();
  await other.goto(page.url());
  await other.getByLabel("Email", { exact: true }).fill("other@example.test");
  await other.getByRole("button", { name: "Save", exact: true }).click();
  await expect(other.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  await other.close();
  await save.click();
  await sheet.getByRole("button", { name: "Discard my edits and reload" }).click();
  await expect(sheet.getByLabel("Email", { exact: true })).toHaveValue("other@example.test");
  await expect(sheet.getByText(/Someone else changed this customer/)).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: "Undo changes" })).toBeDisabled();
});

test("project: German money input, labels, and the values after a reload", async ({ page }) => {
  const customer = `E2E Money ${run}`;
  await page.goto(`${ORG}/customers/new`);
  await page.getByLabel("Name", { exact: true }).fill(customer);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  const customerSheet = page.getByRole("dialog", { name: customer });
  await customerSheet.getByRole("tab", { name: "Projects" }).click();
  await customerSheet.getByRole("button", { name: "New project" }).click();
  const sheet = page.getByRole("dialog", { name: "New project" });
  await sheet.getByLabel("Name", { exact: true }).fill("Budgeted");
  await sheet.getByLabel("Budget (€)").fill("12.500,5");
  await sheet.getByLabel("Budget (€)").blur();
  await expect(sheet.getByLabel("Budget (€)")).toHaveValue("12.500,50");
  await sheet.getByRole("combobox", { name: "Labels" }).click();
  const labels = page.getByRole("listbox", { name: "Labels" });
  await labels.getByRole("option", { name: /^Audit/ }).click();
  await labels.getByRole("option", { name: /^Urgent/ }).click();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Create", exact: true }).click();
  const saved = page.getByRole("dialog", { name: "Budgeted" });
  await expect(saved).toBeVisible();

  await page.reload();
  await expect(saved.getByLabel("Budget (€)")).toHaveValue("12.500,50");
  for (const label of ["Audit", "Urgent"]) await expect(saved.getByRole("button", { name: `Remove ${label}` })).toBeVisible();

  // Malformed amounts are refused before anything is sent.
  await saved.getByLabel("Budget (€)").fill("12,5,5");
  await saved.getByRole("button", { name: "Save", exact: true }).click();
  await expect(saved.getByText("Not a valid amount.", { exact: true })).toBeVisible();
});

test("axe finds no WCAG A/AA violations on the pages and sheets", async ({ page }) => {
  const check = async (url: string, label: string, ready: () => Promise<void>) => {
    await page.goto(url);
    await ready();
    await axe(page, label);
  };
  await check(ORG, "organization home", () => expect(page.getByRole("button", { name: "Ping" })).toBeVisible());
  await check(`${ORG}/customers`, "customers", () => expect(page.getByRole("table", { name: "Customers" })).toBeVisible());
  await check(`${ORG}/customers/new`, "new customer", () => expect(page.getByRole("dialog", { name: "New customer" })).toBeVisible());
  const sheet = page.getByRole("dialog", { name: "New customer" });
  await sheet.getByRole("button", { name: "Create", exact: true }).click();
  await expect(sheet.getByRole("group", { name: /field needs attention/ })).toBeFocused();
  await axe(page, "new customer with errors");
  await sheet.getByRole("tab", { name: "Contacts" }).click();
  await sheet.getByRole("button", { name: "Add contact" }).click();
  await axe(page, "contacts tab");
  await check(`${ORG}/projects`, "projects", () => expect(page.getByRole("heading", { name: "Projects", level: 2 })).toBeVisible());
  await check(`${ORG}/projects/new`, "new project", () => expect(page.getByRole("dialog", { name: "New project" })).toBeVisible());
  await page.getByRole("dialog", { name: "New project" }).getByRole("combobox", { name: "Labels" }).click();
  await axe(page, "labels open");

  await page.goto(`${DEMO}/catalogue`);
  if (await page.getByRole("heading", { name: "Component catalogue" }).isVisible()) await axe(page, "catalogue");

  // The account app shares the session.
  for (const [path, label] of [
    ["/", "account home"],
    ["/o/test-org/members", "account members"],
    ["/o/test-org/roles", "account roles"],
  ] as const) {
    await page.goto(`${ACCOUNT}${path}`);
    await expect(page.getByRole("heading", { level: 2 }).first()).toBeVisible();
    await axe(page, label);
  }
});
