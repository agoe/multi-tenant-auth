import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadEnv } from "../src/env.ts";

const dir = mkdtempSync(join(tmpdir(), "auth-env-"));
const secret = join(dir, "secret");
const short = join(dir, "short");
writeFileSync(secret, "a".repeat(64));
writeFileSync(short, "abc");

const valid = {
  PUBLIC_BASE_URL: "https://app.localhost:8443",
  BETTER_AUTH_SECRET_FILE: secret,
  INTERNAL_SERVICE_TOKEN_FILE: secret,
  AUTH_DB_HOST: "127.0.0.1",
  AUTH_DB_PORT: "5432",
  AUTH_DB_NAME: "db",
  AUTH_DB_USER: "auth_runtime",
  AUTH_DB_PASSWORD_FILE: secret,
  AUTH_COOKIE_DOMAIN: "app.localhost",
  MAIL_SINK_URL: "http://127.0.0.1:8025",
};

test("accepts a complete configuration", () => {
  const env = loadEnv(valid);
  assert.equal(env.publicBaseUrl, "https://app.localhost:8443");
  assert.equal(env.host, "127.0.0.1");
  assert.equal(env.port, 3001);
});

for (const name of Object.keys(valid)) {
  test(`fails without ${name}`, () => {
    const { [name]: _removed, ...rest } = valid as Record<string, string>;
    assert.throws(() => loadEnv(rest), /Missing required configuration/);
  });
}

test("rejects unreadable and short secrets", () => {
  assert.throws(() => loadEnv({ ...valid, BETTER_AUTH_SECRET_FILE: join(dir, "missing") }), /Cannot read secret/);
  assert.throws(() => loadEnv({ ...valid, BETTER_AUTH_SECRET_FILE: short }), /shorter than/);
});

test("requires an https origin without a path", () => {
  assert.throws(() => loadEnv({ ...valid, PUBLIC_BASE_URL: "http://app.localhost" }), /https origin/);
  assert.throws(() => loadEnv({ ...valid, PUBLIC_BASE_URL: "https://app.localhost/x" }), /https origin/);
});

test("trusts the base URL plus every listed app origin", () => {
  const env = loadEnv({
    ...valid,
    AUTH_TRUSTED_ORIGINS: "https://demo.app.localhost:8443, https://app.localhost:8443",
  });
  assert.deepEqual(env.trustedOrigins, ["https://app.localhost:8443", "https://demo.app.localhost:8443"]);
  assert.throws(() => loadEnv({ ...valid, AUTH_TRUSTED_ORIGINS: "http://demo.app.localhost" }), /https origin/);
});

test("every origin must sit under the shared cookie domain", () => {
  assert.throws(
    () => loadEnv({ ...valid, AUTH_TRUSTED_ORIGINS: "https://demo.other.localhost" }),
    /not under AUTH_COOKIE_DOMAIN/,
  );
  assert.throws(() => loadEnv({ ...valid, AUTH_COOKIE_DOMAIN: "localhost" }), /domain name/);
});

test("rejects malformed ports", () => {
  assert.throws(() => loadEnv({ ...valid, AUTH_DB_PORT: "abc" }), /valid port/);
});
