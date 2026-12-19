import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

const domain = process.env.PUBLIC_DOMAIN ?? "saas.localhost";
const port = process.env.PUBLIC_PORT ?? "8443";
const origin = (app: string) => (port === "443" ? `https://${app}.${domain}` : `https://${app}.${domain}:${port}`);

export const ACCOUNT = origin("account");
export const DEMO = origin("demo");
export const MAILPIT = process.env.MAILPIT_URL ?? `http://127.0.0.1:${process.env.MAILPIT_UI_PORT ?? "8025"}`;

export const uniqueEmail = (tag: string) =>
  `e2e-${tag}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}@example.test`;

interface MailpitSummary {
  ID: string;
  Subject: string;
  To: { Address: string }[];
}

/**
 * Waits for the newest mail to `to` whose subject contains `subject` and returns the first link
 * in its text. Uses Mailpit's read API: GET /api/v1/messages and GET /api/v1/message/{ID}.
 */
export async function mailLink(to: string, subject: string): Promise<string> {
  let link: string | undefined;
  await expect
    .poll(
      async () => {
        const list = (await (await fetch(`${MAILPIT}/api/v1/messages?limit=200`)).json()) as {
          messages: MailpitSummary[];
        };
        const hit = list.messages.find(
          (m) => m.Subject.includes(subject) && m.To.some((t) => t.Address.toLowerCase() === to.toLowerCase()),
        );
        if (!hit) return undefined;
        const message = (await (await fetch(`${MAILPIT}/api/v1/message/${hit.ID}`)).json()) as { Text: string };
        link = message.Text.match(/https?:\/\/\S+/)?.[0];
        return link;
      },
      { message: `"${subject}" mail for ${to} in Mailpit`, timeout: 15_000 },
    )
    .toBeTruthy();
  return link!;
}

/** Users from scripts/dev-seed.sh (scripts/e2e.sh runs it first). */
export const SEED = {
  password: "correct horse battery staple",
  owner: "owner@example.test", // owner of test-org, member of second-org
  superadmin: "superadmin@example.test",
  viewer: "viewer@example.test", // superviewer
};

/** Opens an invitation link as a new user, creates the account and joins. */
export async function acceptAsNewUser(page: Page, inviteLink: string, password: string) {
  await page.goto(inviteLink);
  await expect(page.getByRole("heading", { name: /^Invitation to / })).toBeVisible();
  await page.getByLabel("Name").fill("E2E");
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account and join" }).click();
  await expect(page.getByText(/^You joined /)).toBeVisible();
}

export async function signOut(page: Page) {
  // An open sheet is modal and makes the header inert: close it first, as a user would.
  const sheet = page.getByRole("dialog");
  if (await sheet.count()) {
    await sheet.getByRole("button", { name: "Close", exact: true }).first().click();
    await expect(sheet).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
}

/**
 * Signs in with the sign-in form of the page's app (account or demo) and returns the HTTP status.
 * Better Auth allows 3 sign-ins per 10 s from one client address, and every test runs from the
 * same one. On 429 this waits out the window and submits again, so the rate limit stays on.
 */
export async function signIn(page: Page, email: string, password: string): Promise<number> {
  const emailField = page.getByLabel("Email");
  if (await emailField.isEditable()) await emailField.fill(email);
  else await expect(emailField).toHaveValue(email);
  await page.getByLabel("Password").fill(password);
  const submit = async () => {
    const response = page.waitForResponse((r) => r.url().endsWith("/api/auth/sign-in/email"));
    await page.getByRole("button", { name: "Sign in" }).click();
    return (await response).status();
  };
  let status = await submit();
  for (let retry = 0; status === 429 && retry < 3; retry++) {
    await page.waitForTimeout(10_500);
    status = await submit();
  }
  return status;
}

export const signedInAs = (page: Page, email: string) => page.getByText(`Signed in as ${email}`);

/** axe finds no WCAG 2.1 A/AA violations on the page as it is now. */
export async function axe(page: Page, label: string) {
  // Let CSS transitions finish (a button that just got enabled fades from its disabled colors).
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(
    result.violations.map((v) => `${label}: ${v.id} (${v.nodes.length}) ${v.nodes[0]?.target} ${v.nodes[0]?.failureSummary?.replace(/\s+/g, " ")}`),
  ).toEqual([]);
}
