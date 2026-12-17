import { expect, test } from "@playwright/test";
import { ACCOUNT, DEMO, acceptAsNewUser, mailLink, SEED, signedInAs, signIn, signOut, uniqueEmail } from "./stack.ts";

const PASSWORD = "correct horse battery staple";
const NEW_PASSWORD = "another long passphrase";

// One new tenant and its owner walk through the whole flow; each step depends on the one before.
test.describe.configure({ mode: "serial" });

const ownerEmail = uniqueEmail("owner");
const memberEmail = uniqueEmail("member");
const slug = `e2e-${Date.now().toString(36)}`;
const tenant = `E2E Tenant ${slug}`;

test("sign-up is invite-only: a superadmin creates an organization and the owner joins from the mail", async ({ page }) => {
  await page.goto(ACCOUNT);
  await expect(page.getByText("Accounts are created from an invitation.")).toBeVisible();
  expect(await signIn(page, SEED.superadmin, SEED.password)).toBe(200);
  await expect(page.getByTestId("platform-role")).toHaveText("Superadmin");
  await page.getByLabel("Name").fill(tenant);
  await page.getByLabel("Slug").fill(slug);
  await page.getByLabel("Owner email").fill(ownerEmail);
  await page.getByRole("button", { name: "Create organization" }).click();
  await expect(page.getByText("The owner invitation was sent.")).toBeVisible();
  await signOut(page);

  const link = await mailLink(ownerEmail, `Invitation to ${tenant}`);
  expect(new URL(link).origin, "invitation links open the account app").toBe(ACCOUNT);
  await acceptAsNewUser(page, link, PASSWORD);

  // Signed in by the account app: the shared session reaches the demo app, which opens the
  // owner's only organization at its slug.
  await page.goto(DEMO);
  await expect(page).toHaveURL(`${DEMO}/o/${slug}`);
  await expect(signedInAs(page, ownerEmail)).toBeVisible();
  await page.getByRole("button", { name: "Ping" }).click();
  await expect(page.locator("output")).toHaveText("pong");
});

test("the owner invites a member from the members page; the member joins and can open the organization", async ({ page }) => {
  await page.goto(ACCOUNT);
  expect(await signIn(page, ownerEmail, PASSWORD)).toBe(200);
  await page.getByRole("button", { name: tenant, exact: true }).click();
  await expect(page).toHaveURL(`${ACCOUNT}/o/${slug}/members`);
  await page.getByLabel("Email").fill(memberEmail);
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByText("Invitation sent.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Pending invitations" })).toContainText(memberEmail);

  // The link opened while the owner is still signed in: signing out stays on the invitation and
  // offers joining.
  await page.goto(await mailLink(memberEmail, `Invitation to ${tenant}`));
  await expect(page.getByRole("alert")).toContainText(`but this invitation is for ${memberEmail}`);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Create account and join" })).toBeVisible();
  await acceptAsNewUser(page, page.url(), PASSWORD);
  await page.goto(`${DEMO}/o/${slug}`);
  await expect(signedInAs(page, memberEmail)).toBeVisible();
  await page.getByRole("button", { name: "Ping" }).click();
  await expect(page.locator("output")).toHaveText("pong");

  // A deep link to an organization the member does not belong to.
  await page.goto(`${DEMO}/o/test-org`);
  await expect(page.getByRole("heading", { name: "No access" })).toBeVisible();

  // A plain member sees the members, read-only, and no errors.
  await page.goto(`${ACCOUNT}/o/${slug}/members`);
  await expect(page.getByText(`Only owners and admins of ${tenant} can invite or manage members.`)).toBeVisible();
  await expect(page.getByRole("cell", { name: memberEmail })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Send invitation" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Remove / })).toHaveCount(0);
});

test("an invitation for an existing account asks to sign in with the invited address", async ({ page }) => {
  await page.goto(ACCOUNT);
  expect(await signIn(page, ownerEmail, PASSWORD)).toBe(200);
  await page.getByRole("button", { name: tenant, exact: true }).click();
  // The owner manages the others, not their own membership.
  await expect(page.getByRole("cell", { name: `${ownerEmail} (you)` })).toBeVisible();
  await expect(page.getByRole("button", { name: `Remove ${ownerEmail}` })).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Remove ${memberEmail}` })).toBeVisible();
  await page.getByLabel(`Role of ${memberEmail}`).selectOption("admin");
  await page.reload();
  await expect(page.getByLabel(`Role of ${memberEmail}`)).toHaveValue("admin");
  await page.getByLabel("Email").fill(SEED.owner);
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByText("Invitation sent.")).toBeVisible();
  await signOut(page);

  await page.goto(await mailLink(SEED.owner, `Invitation to ${tenant}`));
  await expect(page.getByText(`An account for ${SEED.owner} already exists.`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Create account and join" })).toHaveCount(0);
  const email = page.getByLabel("Email");
  await expect(email).toHaveValue(SEED.owner);
  await expect(email).not.toBeEditable();
  expect(await signIn(page, SEED.owner, SEED.password)).toBe(200);
  await page.getByRole("button", { name: "Accept invitation" }).click();
  await expect(page.getByText(`You joined ${tenant}`)).toBeVisible();
});

test("signing out in the demo app also signs out of the account app", async ({ page }) => {
  await page.goto(DEMO);
  expect(await signIn(page, ownerEmail, PASSWORD)).toBe(200);
  await expect(signedInAs(page, ownerEmail)).toBeVisible();
  await page.goto(ACCOUNT);
  await expect(signedInAs(page, ownerEmail)).toBeVisible();

  await page.goto(`${DEMO}/o/${slug}`);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();

  await page.goto(ACCOUNT);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(signedInAs(page, ownerEmail)).toHaveCount(0);
});

test("forgot password: the Mailpit link sets a new password that works in the demo app", async ({ page }) => {
  await page.goto(DEMO);
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page).toHaveURL(`${ACCOUNT}/forgot-password`);
  await page.getByLabel("Email").fill(ownerEmail);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText("a reset link is on its way")).toBeVisible();

  const link = await mailLink(ownerEmail, "Reset your password");
  expect(new URL(link).origin, "reset links open the account app").toBe(ACCOUNT);
  await page.goto(link);
  await expect(page).toHaveURL(/\/reset-password\?token=/);
  await page.getByLabel("New password").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Password changed.")).toBeVisible();

  await page.goto(DEMO);
  expect(await signIn(page, ownerEmail, PASSWORD), "the old password no longer works").toBe(401);
  await expect(page.getByRole("alert")).toHaveText("Sign-in failed.");
  expect(await signIn(page, ownerEmail, NEW_PASSWORD)).toBe(200);
  await expect(signedInAs(page, ownerEmail)).toBeVisible();
});

test("a member of several organizations picks one, and switches in the header", async ({ page }) => {
  await page.goto(DEMO);
  expect(await signIn(page, SEED.owner, SEED.password)).toBe(200);
  await expect(page.getByRole("heading", { name: "Choose an organization" })).toBeVisible();
  const picker = page.getByRole("list", { name: "Organizations" });
  // The seed guarantees these two; a dev database may hold more memberships of this user.
  await expect(picker.getByRole("button", { name: "Test Organization", exact: true })).toBeVisible();
  await picker.getByRole("button", { name: "Second Organization" }).click();
  await expect(page).toHaveURL(`${DEMO}/o/second-org`);
  await expect(page.getByRole("heading", { name: "Second Organization" })).toBeVisible();

  await page.getByLabel("Organization").selectOption("test-org");
  await expect(page).toHaveURL(`${DEMO}/o/test-org`);
  await page.getByRole("button", { name: "Ping" }).click();
  await expect(page.locator("output")).toHaveText("pong");
});

test("a superviewer sees every organization, read-only", async ({ page }) => {
  await page.goto(DEMO);
  expect(await signIn(page, SEED.viewer, SEED.password)).toBe(200);
  await expect(page.getByText("As superviewer you can open every organization.")).toBeVisible();
  await page.getByRole("list", { name: "Organizations" }).getByRole("button", { name: tenant, exact: true }).click();
  await expect(page.getByTestId("platform-role")).toHaveText("Superviewer (read-only)");
  await page.getByRole("button", { name: "Ping" }).click();
  await expect(page.locator("output")).toHaveText("pong");

  await page.goto(`${ACCOUNT}/o/${slug}/members`);
  await expect(page.getByText("Read-only view.")).toBeVisible();
  await expect(page.getByRole("cell", { name: ownerEmail })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send invitation" })).toHaveCount(0);
});
