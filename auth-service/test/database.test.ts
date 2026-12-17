import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { startApp, clientAs, testEnv } from "./helpers.ts";

const env = testEnv();
const secretsDir = process.env.SECRETS_DIR ?? "";

async function expectDenied(sql: string) {
  const client = clientAs(env, "auth_runtime", env.db.password);
  await client.connect();
  try {
    await assert.rejects(client.query(sql), (err: { code?: string }) => err.code === "42501", sql);
  } finally {
    await client.end();
  }
}

for (const sql of [
  "CREATE TABLE auth.ddl_probe (id int)",
  "CREATE TABLE public.ddl_probe (id int)",
  "CREATE TEMP TABLE ddl_probe (id int)",
  "CREATE SCHEMA ddl_probe",
  'ALTER TABLE auth."user" ADD COLUMN ddl_probe int',
  'DROP TABLE auth."user"',
  "TRUNCATE auth.session",
  "SELECT 1 FROM demo.probe_record",
]) {
  test(`auth_runtime is denied: ${sql}`, () => expectDenied(sql));
}

test("auth_runtime has no elevated role attributes", async () => {
  const client = clientAs(env, "auth_runtime", env.db.password);
  await client.connect();
  const { rows } = await client.query(
    "SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls FROM pg_roles WHERE rolname = current_user",
  );
  await client.end();
  assert.deepEqual(Object.values(rows[0]), [false, false, false, false, false]);
});

const origin = env.publicBaseUrl;
const user = { email: `p0-${Date.now()}@example.test`, password: "correct horse battery staple", name: "P0" };

async function signIn(url: string): Promise<number> {
  const res = await fetch(`${url}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ email: user.email, password: user.password }),
  });
  return res.status;
}

test("restart and re-running the CLI migration preserve auth data", async () => {
  let { app, url } = await startApp(env);
  const signUp = await fetch(`${url}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify(user),
  });
  assert.equal(signUp.status, 200, await signUp.text());
  await app.close();

  // Re-run the migration exactly as scripts/db-migrate.sh does, with the migration role.
  const out = execFileSync("node_modules/.bin/auth", ["migrate", "--config", "src/auth-cli.ts", "--yes"], {
    env: {
      ...process.env,
      AUTH_DB_USER: "auth_migrator",
      AUTH_DB_PASSWORD_FILE: `${secretsDir}/auth_migrator_password`,
    },
    encoding: "utf8",
  });
  assert.match(out, /No migrations needed/);

  ({ app, url } = await startApp(env));
  try {
    assert.equal(await signIn(url), 200);
  } finally {
    await app.close();
  }
});
