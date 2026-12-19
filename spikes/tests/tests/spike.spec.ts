// One spec for both P5 variants: behaviour, keyboard, accessibility (axe), strict CSP and leaks.
// Every interaction goes through roles and accessible names, so both variants must expose the same.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";

const problems: string[] = [];

test.beforeEach(async ({ page }) => {
  problems.length = 0;
  page.on("console", (m) => {
    if (m.type() === "error" || /Content Security Policy|Refused to/i.test(m.text())) problems.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  // Net listener count on window and document, to find leaks after open/close cycles.
  await page.addInitScript(() => {
    const counts = { window: 0, document: 0 };
    (window as unknown as { __listeners: typeof counts }).__listeners = counts;
    for (const [name, target] of [["window", window], ["document", document]] as const) {
      const t = target as EventTarget;
      const add = t.addEventListener.bind(t);
      const remove = t.removeEventListener.bind(t);
      t.addEventListener = (type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) => {
        counts[name]++;
        add(type, listener, options);
      };
      t.removeEventListener = (type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) => {
        counts[name]--;
        remove(type, listener, options);
      };
    }
  });
});

test.afterEach(() => {
  expect(problems, "console errors or CSP violations").toEqual([]);
});

/**
 * Gaps a variant cannot close in its wrappers without forking the library. They are reported in
 * the output and in the write-up, and skipped so the rest of the spec still runs.
 */
const known: Record<string, string[]> = {
  b: [
    "aria-required-children: HSSelect puts its search field inside the role=listbox element",
    "option-groups: HSSelect renders group titles as siblings of the options, so there is no role=group",
  ],
};
const knownGaps = known[process.env.SPIKE ?? "a"] ?? [];
const isKnown = (text: string) => knownGaps.some((k) => text.startsWith(k.split(":")[0]!));

async function axe(page: Page, label: string) {
  const result = await new AxeBuilder({ page }).analyze();
  const serious = result.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .filter((v) => {
      if (!isKnown(v.id)) return true;
      console.log(`known gap (${label}): ${v.id}`);
      return false;
    });
  expect(serious.map((v) => `${label}: ${v.id} (${v.nodes.length}) ${v.nodes[0]?.target} ${v.nodes[0]?.failureSummary?.replace(/\s+/g, " ")}`)).toEqual([]);
}

/**
 * Types into a searchable select. Two ARIA patterns pass: an editable combobox (type into it), and
 * a select-only combobox (a button) whose popup has a search box with the same name.
 */
async function searchSelect(page: Page, scope: Locator, name: string, text: string) {
  const box = scope.getByRole("combobox", { name });
  if (await box.evaluate((el) => el.tagName === "INPUT")) return box.fill(text);
  if ((await box.getAttribute("aria-expanded")) !== "true") await box.click();
  await page.getByRole("searchbox", { name }).fill(text);
}

async function openFirstCustomer(page: Page) {
  const menuButton = page.getByRole("button", { name: /^Actions for / }).first();
  const name = (await menuButton.textContent())!.trim().replace("Actions for ", "");
  await menuButton.click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const sheet = page.getByRole("dialog", { name: `Edit ${name}` });
  await expect(sheet).toBeVisible();
  return { sheet, name, menuButton };
}

test("table: server-side sort and paging, aria-sort", async ({ page }) => {
  await page.goto("/");
  const table = page.getByRole("table", { name: "Customers" });
  await expect(table.getByRole("row")).toHaveCount(11);
  await expect(page.getByText("Page 1 of 14")).toBeVisible();
  const nameHeader = page.getByRole("columnheader", { name: /Name/ });
  await expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
  await nameHeader.getByRole("button").click();
  await expect(nameHeader).toHaveAttribute("aria-sort", "descending");
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText("Page 2 of 14")).toBeVisible();
  await axe(page, "table");
});

test("action menu by keyboard, tooltip on focus", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "About this page" }).focus();
  await expect(page.getByRole("tooltip")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toBeHidden();

  const menuButton = page.getByRole("button", { name: /^Actions for / }).first();
  await menuButton.focus();
  await page.keyboard.press("ArrowDown");
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Edit" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Copy ID" })).toBeFocused();
  await axe(page, "menu open");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(menuButton).toBeFocused();
  await page.keyboard.press("ArrowDown");
  // Wait for focus before the next key: a library may move focus in a timer.
  await expect(page.getByRole("menuitem", { name: "Edit" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: /^Edit / })).toBeVisible();
});

test("sheet: tabs, single and grouped multi select, field array, validation counts, toast", async ({ page }) => {
  await page.goto("/");
  const { sheet } = await openFirstCustomer(page);
  await axe(page, "sheet");

  // Searchable single select by keyboard.
  const manager = sheet.getByRole("combobox", { name: "Account manager" });
  await searchSelect(page, sheet, "Account manager", "Key Acc");
  await expect(page.getByRole("listbox", { name: "Account manager" })).toBeVisible();
  await axe(page, "combobox open");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect.poll(() => manager.evaluate((el) => (el instanceof HTMLInputElement ? el.value : el.textContent) ?? "")).toMatch(/\d/);
  // Escape in an open list closes the list, not the sheet.
  await searchSelect(page, sheet, "Account manager", "x");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeVisible();

  // Tabs by arrow keys.
  await sheet.getByRole("tab", { name: "General" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(sheet.getByRole("tab", { name: "Contacts" })).toHaveAttribute("aria-selected", "true");

  // Field array.
  await sheet.getByRole("button", { name: "Add contact" }).click();
  await sheet.getByRole("button", { name: "Add contact" }).click();
  await expect(sheet.getByRole("group", { name: /Contact \d/ })).toHaveCount(2);
  await sheet.getByRole("button", { name: "Remove contact 2" }).click();
  await expect(sheet.getByRole("group", { name: /Contact \d/ })).toHaveCount(1);
  await sheet.getByLabel("Contact 1 email").fill("not-an-email");

  // Submit with errors: the counts show on the tabs, and the first tab with an error opens.
  await sheet.getByRole("tab", { name: /General/ }).click();
  await sheet.getByLabel("Name", { exact: true }).fill("");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet.getByRole("tab", { name: /General.*1 error/ })).toHaveAttribute("aria-selected", "true");
  await expect(sheet.getByRole("tab", { name: /Contacts.*2 errors/ })).toBeVisible();
  await expect(sheet.getByRole("tab", { name: /Access.*1 error/ })).toBeVisible();
  await axe(page, "validation errors");

  // Fix everything; grouped multi-select by keyboard and mouse.
  await sheet.getByLabel("Name", { exact: true }).fill("Renamed GmbH");
  await sheet.getByRole("tab", { name: /Contacts/ }).click();
  await sheet.getByLabel("Contact 1 name").fill("Anna");
  await sheet.getByLabel("Contact 1 email").fill("anna@example.test");
  await sheet.getByRole("tab", { name: /Access/ }).click();
  const rolesBox = sheet.getByRole("combobox", { name: "Roles for the invitation" });
  await rolesBox.fill("custom");
  const list = page.getByRole("listbox", { name: "Roles for the invitation" });
  if (isKnown("option-groups")) console.log("known gap: option-groups");
  else await expect(list.getByRole("group", { name: "Custom" })).toBeVisible();
  await list.getByRole("option", { name: /Customer editor/ }).click();
  await rolesBox.fill("view");
  // The list filters before the next key (a library may debounce the search).
  await expect(list.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(sheet.getByRole("button", { name: /Customer editor/ })).toBeVisible();
  await expect(sheet.getByRole("button", { name: /Customer viewer/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toContainText("Saved Renamed GmbH");
});

test("stacked sheets, dirty-guard, focus restoration, URL state", async ({ page }) => {
  await page.goto("/");
  const { sheet, menuButton } = await openFirstCustomer(page);
  expect(page.url()).toContain("customer=");

  await sheet.getByRole("button", { name: "Add project" }).click();
  const project = page.getByRole("dialog", { name: "New project" });
  await expect(project).toBeVisible();
  expect(page.url()).toContain("sheet=project");
  await axe(page, "stacked sheets");
  // Browser Back closes the top sheet only.
  await page.goBack();
  await expect(project).toBeHidden();
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Add project" })).toBeFocused();

  // Dirty-guard on Escape.
  await sheet.getByLabel("City").fill("Somewhere else");
  await page.keyboard.press("Escape");
  const confirm = page.getByRole("alertdialog", { name: "Discard changes?" });
  await expect(confirm).toBeVisible();
  await expect(confirm.getByRole("button", { name: "Keep editing" })).toBeFocused();
  await axe(page, "confirm dialog");
  await page.keyboard.press("Enter");
  await expect(confirm).toBeHidden();
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel("City")).toHaveValue("Somewhere else");
  // A second Escape must ask again (Chrome lets a dialog cancel Escape only once per user activation).
  await sheet.getByLabel("City").focus();
  await page.keyboard.press("Escape");
  await expect(confirm).toBeVisible();
  await expect(confirm.getByRole("button", { name: "Keep editing" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(confirm).toBeHidden();
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Close" }).click();
  await confirm.getByRole("button", { name: "Discard" }).click();
  await expect(sheet).toBeHidden();
  await expect(menuButton).toBeFocused();
  expect(page.url()).not.toContain("customer=");

  // Deep link: the sheet opens from the URL.
  const id = await page.evaluate(() => "6b25a113af8d6f0158000003");
  await page.goto(`/?customer=${id}`);
  await expect(page.getByRole("dialog", { name: /^Edit / })).toBeVisible();
});

test("no leaks: 15 open/close cycles of sheet, list and menu", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("table", { name: "Customers" }).getByRole("row")).toHaveCount(11);
  const snapshot = () =>
    page.evaluate(() => ({
      listeners: { ...(window as unknown as { __listeners: Record<string, number> }).__listeners },
      nodes: document.getElementsByTagName("*").length,
    }));
  const cycle = async () => {
    const { sheet } = await openFirstCustomer(page);
    await searchSelect(page, sheet, "Account manager", "a");
    await page.keyboard.press("Escape");
    await sheet.getByRole("button", { name: "Close" }).click();
    await expect(sheet).toBeHidden();
  };
  await cycle();
  const before = await snapshot();
  for (let i = 0; i < 15; i++) await cycle();
  const after = await snapshot();
  console.log(`leak check ${process.env.SPIKE ?? "a"}: before ${JSON.stringify(before)} after ${JSON.stringify(after)}`);
  expect(after.listeners).toEqual(before.listeners);
  expect(after.nodes).toBeLessThanOrEqual(before.nodes + 5);
});
