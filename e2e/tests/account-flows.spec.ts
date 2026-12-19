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

test("the owner defines a custom role and assigns it; an admin sees roles read-only", async ({ page }) => {
  await page.goto(ACCOUNT);
  expect(await signIn(page, ownerEmail, PASSWORD)).toBe(200);
  await page.getByRole("button", { name: tenant, exact: true }).click();
  await page.getByRole("link", { name: "Roles" }).click();
  await expect(page.getByRole("heading", { name: `${tenant}: roles` })).toBeVisible();
  await page.getByLabel("Role name").fill("customer-editor");
  const create = page.getByRole("group", { name: "Permissions of the new role" });
  await create.getByRole("paragraph").filter({ hasText: /^customer:/ }).getByLabel("read").check();
  await create.getByRole("paragraph").filter({ hasText: /^customer:/ }).getByLabel("update").check();
  await page.getByRole("button", { name: "Create role" }).click();
  await expect(page.getByRole("row", { name: /customer-editor/ })).toContainText("customer: read, update");

  await page.getByRole("button", { name: "Edit customer-editor" }).click();
  const edit = page.getByRole("group", { name: "Permissions of customer-editor" });
  await edit.getByRole("paragraph").filter({ hasText: /^customer:/ }).getByLabel("update").uncheck();
  await page.getByRole("button", { name: "Save customer-editor" }).click();
  await expect(page.getByRole("row", { name: /customer-editor/ })).toContainText("customer: read");
  await expect(page.getByRole("alert")).toHaveCount(0);

  await page.getByRole("link", { name: "Members" }).click();
  await page.getByLabel(`Role of ${SEED.owner}`).selectOption("customer-editor");
  await page.reload();
  await expect(page.getByLabel(`Role of ${SEED.owner}`)).toHaveValue("customer-editor");
  await page.getByRole("link", { name: "Roles" }).click();
  await expect(page.getByRole("row", { name: /customer-editor/ })).toContainText("in use");
  await expect(page.getByRole("button", { name: "Delete customer-editor" })).toHaveCount(0);
  await signOut(page);

  // memberEmail is an admin by now: manages members, not roles, and cannot change the owner.
  expect(await signIn(page, memberEmail, PASSWORD)).toBe(200);
  await page.goto(`${ACCOUNT}/o/${slug}/roles`);
  await expect(page.getByText("Only owners can create or change roles.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create role" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Edit / })).toHaveCount(0);
  await page.getByRole("link", { name: "Members" }).click();
  await expect(page.getByLabel(`Role of ${ownerEmail}`)).toHaveCount(0);
  await expect(page.getByLabel(`Role of ${SEED.owner}`)).toHaveValue("customer-editor");
  await expect(page.getByLabel("Role", { exact: true }).locator("option", { hasText: "owner" })).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("customers: a custom role sees them read-only, and can edit once the owner grants update", async ({ page }) => {
  const customer = `Acme ${slug}`;
  // The owner creates and edits a customer in the demo app.
  await page.goto(DEMO);
  expect(await signIn(page, ownerEmail, PASSWORD)).toBe(200);
  await page.goto(`${DEMO}/o/${slug}`);
  await page.getByRole("link", { name: "Customers", exact: true }).click();
  await expect(page.getByText("No customers yet.")).toBeVisible();
  await page.getByRole("button", { name: "New customer" }).click();
  await page.getByLabel("Email", { exact: true }).fill("not an email");
  await page.getByLabel("Name", { exact: true }).fill(customer);
  await page.getByLabel("Email", { exact: true }).evaluate((el: HTMLInputElement) => (el.type = "text"));
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByText("Not a valid email address.", { exact: true })).toBeVisible();
  await page.getByLabel("Email", { exact: true }).fill("acme@example.test");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByRole("heading", { name: customer, exact: true })).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill(`${customer} Ltd`);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  await expect(page.getByRole("heading", { name: `${customer} Ltd`, exact: true })).toBeVisible();
  await signOut(page);

  // owner@example.test has customer-editor, which is customer:read by now: read-only.
  expect(await signIn(page, SEED.owner, SEED.password)).toBe(200);
  await page.goto(`${DEMO}/o/${slug}/customers`);
  await expect(page.getByText(/but not change them/)).toBeVisible();
  await expect(page.getByRole("button", { name: "New customer" })).toHaveCount(0);
  await page.getByRole("link", { name: `${customer} Ltd` }).click();
  await expect(page.getByText("Read-only: you can view this customer, but not change it.")).toBeVisible();
  await expect(page.getByLabel("Name", { exact: true })).not.toBeEditable();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete customer" })).toHaveCount(0);
  await signOut(page);

  // The owner grants customer:update to customer-editor in the account app.
  await page.goto(ACCOUNT);
  expect(await signIn(page, ownerEmail, PASSWORD)).toBe(200);
  await page.goto(`${ACCOUNT}/o/${slug}/roles`);
  await page.getByRole("button", { name: "Edit customer-editor" }).click();
  const edit = page.getByRole("group", { name: "Permissions of customer-editor" });
  await edit.getByRole("paragraph").filter({ hasText: /^customer:/ }).getByLabel("update").check();
  await page.getByRole("button", { name: "Save customer-editor" }).click();
  await expect(page.getByRole("row", { name: /customer-editor/ })).toContainText("customer: read, update");
  await signOut(page);

  // Now owner@example.test can edit, but still not create or delete. Two tabs edit the same
  // customer: the second save gets the conflict and keeps its edits.
  await page.goto(DEMO);
  expect(await signIn(page, SEED.owner, SEED.password)).toBe(200);
  await page.goto(`${DEMO}/o/${slug}/customers`);
  await expect(page.getByRole("button", { name: "New customer" })).toHaveCount(0);
  await page.getByRole("link", { name: `${customer} Ltd` }).click();
  await expect(page.getByRole("button", { name: "Delete customer" })).toHaveCount(0);
  const second = await page.context().newPage();
  await second.goto(page.url());
  await expect(second.getByLabel("Name", { exact: true })).toHaveValue(`${customer} Ltd`);
  await page.getByLabel("Name", { exact: true }).fill(`${customer} One`);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  await second.getByLabel("Name", { exact: true }).fill(`${customer} Two`);
  await second.getByRole("button", { name: "Save", exact: true }).click();
  await expect(second.getByText(/Someone else changed this customer/)).toBeVisible();
  await expect(second.getByLabel("Name", { exact: true })).toHaveValue(`${customer} Two`);
  await second.getByRole("button", { name: "Save my version anyway" }).click();
  await expect(second.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  await expect(second.getByRole("heading", { name: `${customer} Two`, exact: true })).toBeVisible();
  await second.close();
});

test("projects: created from their customer, nested links fall back level by level, and keep the customer", async ({ page }) => {
  const customer = `Globex ${slug}`;
  await page.goto(DEMO);
  expect(await signIn(page, ownerEmail, PASSWORD)).toBe(200);
  await page.goto(`${DEMO}/o/${slug}/customers/new`);
  await page.getByLabel("Name", { exact: true }).fill(customer);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByRole("heading", { name: customer, exact: true })).toBeVisible();
  const customerId = /\/customers\/([0-9a-f]{24})$/.exec(page.url())![1]!;

  // The customer's Projects tab lists its projects; a new project starts from there.
  await page.getByRole("tab", { name: "Projects" }).click();
  await expect(page.getByRole("dialog", { name: customer }).getByRole("region", { name: "Projects" })).toBeVisible();
  await expect(page.getByText("No projects yet.")).toBeVisible();
  await page.getByRole("button", { name: "New project" }).click();
  await expect(page).toHaveURL(new RegExp(`/customers/${customerId}/projects/new$`));
  const newProject = page.getByRole("dialog", { name: "New project" });
  await expect(newProject.getByText(`Customer: ${customer}`)).toBeVisible();
  await newProject.getByRole("button", { name: "Create", exact: true }).click(); // name missing
  await expect(newProject.getByLabel("Name", { exact: true })).toHaveAttribute("aria-invalid", "true");
  // The error summary takes the focus; its link leads to the field.
  await expect(newProject.getByRole("group", { name: "1 field needs attention" })).toBeFocused();
  await newProject.getByRole("link", { name: "Name: Required." }).click();
  await expect(newProject.getByLabel("Name", { exact: true })).toBeFocused();
  await newProject.getByLabel("Name", { exact: true }).fill("Launch");
  await newProject.getByLabel("Description").fill("First phase");
  await newProject.getByRole("button", { name: "Create", exact: true }).click();
  const launch = page.getByRole("dialog", { name: "Launch" });
  await expect(launch.getByRole("heading", { name: "Launch" })).toBeVisible();
  const projectId = new RegExp(`/customers/${customerId}/projects/([0-9a-f]{24})$`).exec(page.url())![1]!;
  await launch.getByRole("combobox", { name: "Status" }).click();
  // Option lists open in a portal outside the sheet, tied to the combobox by aria-controls.
  await page.getByRole("listbox", { name: "Status" }).getByRole("option", { name: "Archived" }).click();
  await launch.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();

  // Back on the customer: the project is listed; the customer cannot be deleted while it has one.
  await launch.getByRole("link", { name: customer }).click();
  await expect(page.getByRole("dialog", { name: "Launch" })).toHaveCount(0);
  await page.getByRole("tab", { name: "Projects" }).click();
  await expect(page.getByRole("table", { name: `Projects of ${customer}` }).getByRole("row", { name: /Launch/ })).toContainText("Archived");
  await page.getByRole("button", { name: "Delete customer" }).click();
  await page.getByRole("button", { name: "Yes, delete" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "This customer still has 1 project(s). Delete them first." })).toBeVisible();

  // Nested deep links are checked level by level and fall back to the nearest valid page.
  await page.goto(`${DEMO}/o/${slug}/customers/${customerId}/projects/${"0".repeat(24)}`);
  await expect(page).toHaveURL(new RegExp(`/o/${slug}/customers/${customerId}\\?notice=project_not_found$`));
  await expect(page.getByRole("status").filter({ hasText: "That project does not exist here" })).toBeVisible();
  await page.goto(`${DEMO}/o/${slug}/customers/${"f".repeat(24)}/projects/${projectId}`);
  await expect(page).toHaveURL(new RegExp(`/o/${slug}/customers\\?notice=customer_not_found$`));
  await expect(page.getByRole("status").filter({ hasText: "That customer does not exist here" })).toBeVisible();
  // The same project under another organization's slug does not exist there.
  await page.goto(`${DEMO}/o/test-org/projects/${projectId}`);
  await expect(page.getByRole("alert")).toHaveText("This organization does not exist, or you are not a member.");

  // The projects page finds it by name; the flat link opens it with its customer.
  await page.goto(`${DEMO}/o/${slug}/projects`);
  await page.getByLabel("Search projects by name").fill("laun");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("link", { name: "Launch" }).click();
  await expect(page).toHaveURL(new RegExp(`/o/${slug}/projects/${projectId}\\?q=laun$`));
  await expect(page.getByRole("dialog", { name: "Launch" }).getByText(`Customer: ${customer}`)).toBeVisible();
  await page.getByRole("button", { name: "Delete project" }).click();
  await page.getByRole("button", { name: "Yes, delete" }).click();
  await expect(page).toHaveURL(new RegExp(`/o/${slug}/projects(\\?.*)?$`));
  await expect(page.getByText(/^No project/)).toBeVisible();
});

test("invitations can be declined from the home page and from the invitation page", async ({ page }) => {
  const declined = [`${tenant} B`, `${tenant} C`];
  await page.goto(ACCOUNT);
  expect(await signIn(page, SEED.superadmin, SEED.password)).toBe(200);
  for (const [i, name] of declined.entries()) {
    await page.getByLabel("Name").fill(name);
    await page.getByLabel("Slug").fill(`${slug}-${"bc"[i]}`);
    await page.getByLabel("Owner email").fill(ownerEmail);
    await page.getByRole("button", { name: "Create organization" }).click();
    await expect(page.getByText(`Created ${name} (`)).toBeVisible();
  }
  await signOut(page);

  expect(await signIn(page, ownerEmail, PASSWORD)).toBe(200);
  const mine = page.getByRole("list", { name: "Your invitations" });
  await expect(mine.getByRole("listitem")).toHaveCount(2);
  await mine.getByRole("button", { name: `Decline invitation to ${declined[0]}` }).click();
  await expect(mine.getByRole("listitem")).toHaveCount(1);

  await mine.getByRole("link", { name: `Open invitation to ${declined[1]}` }).click();
  await page.getByRole("button", { name: "Decline" }).click();
  await expect(page.getByText(`You declined the invitation to ${declined[1]}.`)).toBeVisible();
  await page.getByRole("link", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Your invitations" })).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Organizations" })).not.toContainText(declined[0]!);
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
