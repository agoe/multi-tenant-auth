import type { AddressInfo } from "node:net";
import pg from "pg";
import { createApp, type AuthApp } from "../src/app.ts";
import { loadEnv, type Env } from "../src/env.ts";

/** The tests run against the throwaway database prepared by scripts/test.sh. */
export function testEnv(): Env {
  const env = loadEnv();
  if (!env.db.database.startsWith("saas_test_")) {
    throw new Error(`Tests must run against a saas_test_* database, not ${env.db.database}`);
  }
  return env;
}

export async function startApp(env: Env): Promise<{ app: AuthApp; url: string }> {
  const app = createApp(env);
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const { port } = app.server.address() as AddressInfo;
  return { app, url: `http://127.0.0.1:${port}` };
}

export function clientAs(env: Env, user: string, password: string): pg.Client {
  return new pg.Client({
    host: env.db.host,
    port: env.db.port,
    database: env.db.database,
    user,
    password,
  });
}
