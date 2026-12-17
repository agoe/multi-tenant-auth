import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AuthApp } from "../src/app.ts";
import { randomIp, startApp, testEnv } from "./helpers.ts";

const env = testEnv();
let app: AuthApp;
let url: string;

before(async () => {
  ({ app, url } = await startApp(env));
});
after(async () => {
  await app.close();
});

test("liveness is up", async () => {
  const res = await fetch(`${url}/health/live`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: "UP" });
});

test("readiness is up once the CLI migration has run", async () => {
  const res = await fetch(`${url}/health/ready`);
  assert.equal(res.status, 200);
});

test("Better Auth answers under /api/auth", async () => {
  // Spring sets X-Real-IP on every /api/auth request (AuthGatewayController).
  const res = await fetch(`${url}/api/auth/ok`, { headers: { "x-real-ip": randomIp() } });
  assert.equal(res.status, 200);
});

test("/internal/* requires the service token", async () => {
  assert.equal((await fetch(`${url}/internal/authorize`, { method: "POST" })).status, 401);
  const wrong = await fetch(`${url}/internal/authorize`, {
    method: "POST",
    headers: { authorization: `Bearer ${"x".repeat(env.internalServiceToken.length)}` },
  });
  assert.equal(wrong.status, 401);
  const right = await fetch(`${url}/internal/authorize`, {
    method: "POST",
    headers: { authorization: `Bearer ${env.internalServiceToken}` },
  });
  assert.equal(right.status, 400, "a malformed request with a valid token is a 400");
  const unknown = await fetch(`${url}/internal/other`, {
    method: "POST",
    headers: { authorization: `Bearer ${env.internalServiceToken}` },
  });
  assert.equal(unknown.status, 404);
});

test("unknown paths are 404", async () => {
  assert.equal((await fetch(`${url}/`)).status, 404);
  assert.equal((await fetch(`${url}/api/other`)).status, 404);
});
