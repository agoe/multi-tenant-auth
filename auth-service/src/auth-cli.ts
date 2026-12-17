// Entry point for the Better Auth CLI (`pnpm migrate`, `pnpm generate`).
// Run it with the auth migration role (AUTH_DB_USER=auth_migrator); see scripts/db-migrate.sh.
import { createAuth } from "./auth.ts";
import { loadEnv } from "./env.ts";

export const auth = createAuth(loadEnv());
