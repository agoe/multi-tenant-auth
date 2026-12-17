import { expect, test } from "@playwright/test";
import { ACCOUNT, DEMO, mailLink, signedInAs, signIn, signUp, uniqueEmail } from "./stack.ts";

const PASSWORD = "correct horse battery staple";
const NEW_PASSWORD = "another long passphrase";

// One user walks through the whole flow; each step depends on the one before.
test.describe.configure({ mode: "serial" });

const email = uniqueEmail("flow");

test("sign-up sends a verification mail to Mailpit, and its link verifies the address", async ({ page }) => {
  await signUp(page, email, PASSWORD);

  // Not verified yet: the demo app refuses the sign-in.
  await page.goto(DEMO);
  expect(await signIn(page, email, PASSWORD)).toBe(403);
  await expect(page.getByText("Please verify your email address first.")).toBeVisible();

  const link = await mailLink(email, "Verify your email address");
  expect(new URL(link).origin, "verification links open the account app").toBe(ACCOUNT);
  await page.goto(link);
  await expect(page.getByText("Your email address is verified")).toBeVisible();
});

test("after sign-in the demo app shows the user as signed in, and Ping answers pong", async ({ page }) => {
  await page.goto(DEMO);
  await signIn(page, email, PASSWORD);
  await expect(signedInAs(page, email)).toBeVisible();

  // Ping needs an organization; the account app creates it, on the shared session.
  await page.goto(ACCOUNT);
  await expect(signedInAs(page, email)).toBeVisible();
  await page.getByLabel("New organization").fill("E2E Org");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByText("Created E2E Org.")).toBeVisible();

  await page.goto(DEMO);
  await expect(signedInAs(page, email)).toBeVisible();
  const org = page.getByRole("listitem").filter({ hasText: "E2E Org" });
  await org.getByRole("button", { name: "Ping" }).click();
  await expect(org.locator("output")).toHaveText("pong");
});

test("signing out in the demo app also signs out of the account app", async ({ page }) => {
  await page.goto(DEMO);
  await signIn(page, email, PASSWORD);
  await expect(signedInAs(page, email)).toBeVisible();
  await page.goto(ACCOUNT);
  await expect(signedInAs(page, email)).toBeVisible();

  await page.goto(DEMO);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();

  await page.goto(ACCOUNT);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(signedInAs(page, email)).toHaveCount(0);
});

test("forgot password: the Mailpit link sets a new password that works in the demo app", async ({ page }) => {
  await page.goto(DEMO);
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page).toHaveURL(`${ACCOUNT}/forgot-password`);
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText("a reset link is on its way")).toBeVisible();

  const link = await mailLink(email, "Reset your password");
  expect(new URL(link).origin, "reset links open the account app").toBe(ACCOUNT);
  await page.goto(link);
  await expect(page).toHaveURL(/\/reset-password\?token=/);
  await page.getByLabel("New password").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Password changed.")).toBeVisible();

  await page.goto(DEMO);
  expect(await signIn(page, email, PASSWORD), "the old password no longer works").toBe(401);
  await expect(page.getByRole("alert")).toHaveText("Sign-in failed.");
  expect(await signIn(page, email, NEW_PASSWORD)).toBe(200);
  await expect(signedInAs(page, email)).toBeVisible();
});
