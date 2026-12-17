import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { toNodeHandler } from "better-auth/node";
import type { Pool } from "pg";
import { createAuth, createPool } from "./auth.ts";
import type { Env } from "./env.ts";

function json(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
  });
  res.end(payload);
}

/** Constant-time comparison of the `Authorization: Bearer <token>` header. */
export function hasServiceToken(req: IncomingMessage, token: string): boolean {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return false;
  const presented = Buffer.from(header.slice("Bearer ".length));
  const expected = Buffer.from(token);
  return presented.length === expected.length && timingSafeEqual(presented, expected);
}

/** Ready when the database answers and the Better Auth tables exist (CLI migration was run). */
async function isReady(pool: Pool): Promise<boolean> {
  try {
    await pool.query('SELECT 1 FROM "user" LIMIT 0');
    await pool.query("SELECT 1 FROM organization LIMIT 0");
    return true;
  } catch {
    return false;
  }
}

export interface AuthApp {
  server: Server;
  pool: Pool;
  close(): Promise<void>;
}

export function createApp(env: Env): AuthApp {
  const pool = createPool(env);
  const auth = createAuth(env, pool);
  const authHandler = toNodeHandler(auth);

  const server = createServer(async (req, res) => {
    const path = (req.url ?? "/").split("?", 1)[0] ?? "/";
    try {
      if (path === "/health/live" && req.method === "GET") {
        json(res, 200, { status: "UP" });
      } else if (path === "/health/ready" && req.method === "GET") {
        const ready = await isReady(pool);
        json(res, ready ? 200 : 503, { status: ready ? "UP" : "DOWN" });
      } else if (path.startsWith("/api/auth/")) {
        await authHandler(req, res);
      } else if (path.startsWith("/internal/")) {
        if (!hasServiceToken(req, env.internalServiceToken)) {
          json(res, 401, { reason: "service_token" });
        } else {
          // /internal/authorize and /internal/permissions arrive in P1.
          json(res, 404, { reason: "not_found" });
        }
      } else {
        json(res, 404, { reason: "not_found" });
      }
    } catch {
      // Never log request details (cookies, bodies, tokens).
      console.error(`auth-service: unhandled error on ${req.method} ${path}`);
      if (!res.headersSent) json(res, 500, { reason: "internal_error" });
      else res.destroy();
    }
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;

  return {
    server,
    pool,
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await pool.end();
    },
  };
}
