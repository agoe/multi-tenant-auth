import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPool } from "./auth.ts";
import { loadEnv } from "./env.ts";

/**
 * Applies the SQL the Better Auth CLI does not manage: db/auth-notify.sql (change notifications
 * of the authorization cache) and db/auth-org-code.sql (organization codes). Run by
 * scripts/db-migrate.sh auth after the CLI migration, with the migration role's environment
 * (auth_env auth_migrator). Safe to re-run.
 */
const pool = createPool(loadEnv());
try {
  for (const name of ["auth-org-code.sql", "auth-notify.sql"]) {
    await pool.query(readFileSync(fileURLToPath(new URL(`../../db/${name}`, import.meta.url)), "utf8"));
    console.log(`applied db/${name}`);
  }
} finally {
  await pool.end();
}
