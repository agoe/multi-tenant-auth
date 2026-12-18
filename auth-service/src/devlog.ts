import { AsyncLocalStorage } from "node:async_hooks";
import type { Pool, PoolClient } from "pg";

/**
 * Development SQL logging (DEV_LOG_SQL=true; GETTING-STARTED "Dev logging"): every statement
 * with its duration, SQL text only (never parameter values), and one summary line per request.
 */
interface Stats {
  statements: number;
  ms: number;
}
const current = new AsyncLocalStorage<Stats>();

const now = () => performance.now();
const fmt = (ms: number) => ms.toFixed(1);

/** Patches every client the pool hands out; call once after creating the pool. */
export function logSql(pool: Pool): void {
  const patched = new WeakSet<PoolClient>();
  pool.on("connect", (client) => {
    if (patched.has(client)) return;
    patched.add(client);
    const query = client.query.bind(client) as (...args: unknown[]) => unknown;
    (client as unknown as { query: (...args: unknown[]) => unknown }).query = (...args: unknown[]) => {
      const text = typeof args[0] === "string" ? args[0] : ((args[0] as { text?: string } | undefined)?.text ?? "?");
      const start = now();
      const done = () => {
        const ms = now() - start;
        const stats = current.getStore();
        if (stats) {
          stats.statements++;
          stats.ms += ms;
        }
        console.log(`[devlog] sql ${fmt(ms)} ms: ${text.replace(/\s+/g, " ").trim()}`);
      };
      const result = query(...args);
      if (result && typeof (result as Promise<unknown>).then === "function") {
        return (result as Promise<unknown>).finally(done);
      }
      done();
      return result;
    };
  });
}

/** Runs one request and logs its summary (method, path, status, SQL statements). */
export async function withRequestStats(describe: () => string, fn: () => Promise<void>): Promise<void> {
  const stats: Stats = { statements: 0, ms: 0 };
  const start = now();
  try {
    await current.run(stats, fn);
  } finally {
    console.log(`[devlog] request ${describe()} in ${fmt(now() - start)} ms: ${stats.statements} SQL statement(s) ${fmt(stats.ms)} ms`);
  }
}
