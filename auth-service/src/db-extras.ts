import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPool } from "./auth.ts";
import { loadEnv } from "./env.ts";

/**
 * Applies the SQL the Better Auth CLI does not manage (db/auth-notify.sql: the change
 * notifications of the authorization cache). Run by scripts/db-migrate.sh auth after the CLI
 * migration, with the migration role's environment (auth_env auth_migrator). Safe to re-run.
 */
const file = fileURLToPath(new URL("../../db/auth-notify.sql", import.meta.url));
const pool = createPool(loadEnv());
try {
  await pool.query(readFileSync(file, "utf8"));
  console.log("applied db/auth-notify.sql");
} finally {
  await pool.end();
}
