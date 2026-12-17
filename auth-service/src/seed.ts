// Development seed: a verified user and an organization they own, so the demo app can be tried
// without the email round trip. Idempotent. Runs as the auth runtime role (scripts/dev-seed.sh).
//   SEED_EMAIL (default owner@example.test), SEED_PASSWORD (default "correct horse battery staple")
import { createAuth, createPool } from "./auth.ts";
import { loadEnv } from "./env.ts";

const env = loadEnv();
const pool = createPool(env);
// No mail on seeding: the seeded user is verified directly.
const auth = createAuth(env, pool, async () => {});

const email = process.env.SEED_EMAIL ?? "owner@example.test";
const password = process.env.SEED_PASSWORD ?? "correct horse battery staple";
const orgSlug = process.env.SEED_ORG_SLUG ?? "test-org";

try {
  const existing = await pool.query('SELECT id FROM "user" WHERE email = $1', [email]);
  if (existing.rowCount === 0) {
    await auth.api.signUpEmail({ body: { email, password, name: "Test Owner" } });
    console.log(`created user ${email}`);
  }
  await pool.query('UPDATE "user" SET "emailVerified" = true WHERE email = $1', [email]);

  const signIn = await auth.api.signInEmail({ body: { email, password }, returnHeaders: true });
  const cookie = (signIn.headers.getSetCookie?.() ?? [])
    .map((value) => value.split(";", 1)[0])
    .join("; ");
  const headers = new Headers({ cookie });

  const org = await pool.query("SELECT id FROM organization WHERE slug = $1", [orgSlug]);
  if (org.rowCount === 0) {
    const created = await auth.api.createOrganization({ headers, body: { name: "Test Organization", slug: orgSlug } });
    console.log(`created organization ${orgSlug} (${created?.id})`);
  } else {
    console.log(`organization ${orgSlug} exists (${org.rows[0].id})`);
  }
  await auth.api.signOut({ headers });
} finally {
  await pool.end();
}
