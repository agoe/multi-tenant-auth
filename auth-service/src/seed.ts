// Development seed, idempotent. Runs as the auth runtime role (scripts/dev-seed.sh). No mail: the
// seeded users start verified. All share SEED_PASSWORD (default "correct horse battery staple").
//   owner@example.test       owner of test-org, member of second-org (so the organization picker shows)
//   superadmin@example.test  platform role superadmin (owner rights in every organization)
//   viewer@example.test      platform role superviewer (read-only in every organization)
import { createAuth, createPool } from "./auth.ts";
import { loadEnv } from "./env.ts";
import { addMember, ensureOrganization, provisionUser } from "./users.ts";

const env = loadEnv();
const pool = createPool(env);
const auth = createAuth(env, pool, async () => {});
const password = process.env.SEED_PASSWORD ?? "correct horse battery staple";

try {
  const owner = await provisionUser(auth, { email: "owner@example.test", name: "Test Owner", password });
  await provisionUser(auth, { email: "superadmin@example.test", name: "Super Admin", password, platformRole: "superadmin" });
  await provisionUser(auth, { email: "viewer@example.test", name: "Super Viewer", password, platformRole: "superviewer" });

  const testOrg = await ensureOrganization(auth, "Test Organization", "test-org");
  const secondOrg = await ensureOrganization(auth, "Second Organization", "second-org");
  await addMember(auth, testOrg.id, owner.id, "owner");
  await addMember(auth, secondOrg.id, owner.id, "member");
  console.log(`seeded: owner@example.test, superadmin@example.test, viewer@example.test; test-org (${testOrg.id}), second-org (${secondOrg.id})`);
} finally {
  await pool.end();
}
