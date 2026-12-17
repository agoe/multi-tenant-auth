// Sets a user's platform role, creating the user if needed (scripts/platform-user.sh).
//   node src/platform-user.ts <email> <user|superadmin|superviewer>
// A new user's password is read from stdin (one line), never from the command line.
import { createInterface } from "node:readline";
import { createAuth, createPool, PLATFORM_ROLES, type PlatformRole } from "./auth.ts";
import { loadEnv } from "./env.ts";
import { provisionUser } from "./users.ts";

const [email, role] = process.argv.slice(2);
if (!email || !role || !(PLATFORM_ROLES as readonly string[]).includes(role)) {
  console.error(`usage: platform-user.ts <email> <${PLATFORM_ROLES.join("|")}>`);
  process.exit(2);
}
const env = loadEnv();
const pool = createPool(env);
const auth = createAuth(env, pool, async () => {});
try {
  const { adapter } = await auth.$context;
  const exists = (await adapter.findOne({ model: "user", where: [{ field: "email", value: email.toLowerCase() }] })) !== null;
  let password: string | undefined;
  if (!exists) {
    process.stderr.write(`${email} does not exist; password for the new account: `);
    for await (const line of createInterface({ input: process.stdin })) {
      password = line;
      break;
    }
    if (!password || password.length < 8) throw new Error("password of at least 8 characters required");
  }
  const result = await provisionUser(auth, { email, name: email.split("@")[0] ?? email, password, platformRole: role as PlatformRole });
  console.log(`${result.created ? "created" : "updated"} ${email}: platform role ${role}`);
} finally {
  await pool.end();
}
