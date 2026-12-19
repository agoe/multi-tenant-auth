import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { toNodeHandler } from "better-auth/node";
import type { Pool } from "pg";
import { createAuth, createPool, type Auth } from "./auth.ts";
import type { Env } from "./env.ts";
import { withRequestStats } from "./devlog.ts";
import { authorize, context, organizationAdmin, permissions, type InternalHandler, type Reply } from "./internal.ts";
import { AuthCache, listenForChanges } from "./cache.ts";
import { AuthorizationContext } from "./context.ts";
import type { Mailer } from "./mailer.ts";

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

/**
 * Ready when the database answers, the Better Auth tables exist (CLI migration was run) and the
 * cache's change listener is connected.
 */
async function isReady(pool: Pool, cache: AuthCache): Promise<boolean> {
  if (!cache.enabled) return false;
  try {
    await pool.query('SELECT 1 FROM "user" LIMIT 0');
    await pool.query("SELECT 1 FROM organization LIMIT 0");
    return true;
  } catch {
    return false;
  }
}

const MAX_INTERNAL_BODY = 16 * 1024;
/** Same bound as the gateway's saas.auth-gateway.max-body-bytes. */
const MAX_AUTH_BODY = 64 * 1024;

/** Reads a small JSON body; undefined when it is missing, too large or malformed. */
async function readJson(req: IncomingMessage): Promise<unknown> {
  if (!(req.headers["content-type"] ?? "").startsWith("application/json")) return undefined;
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_INTERNAL_BODY) return undefined;
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return undefined;
  }
}

const internalRoutes: Record<string, InternalHandler> = {
  "/internal/authorize": authorize,
  "/internal/permissions": permissions,
  "/internal/context": context,
  "/internal/organization-admin": organizationAdmin,
};

export interface AuthApp {
  server: Server;
  pool: Pool;
  auth: Auth;
  cache: AuthCache;
  close(): Promise<void>;
}

export function createApp(env: Env, mailer?: Mailer): AuthApp {
  const pool = createPool(env);
  const auth = createAuth(env, pool, mailer);
  const authHandler = toNodeHandler(auth);
  const cache = new AuthCache();
  const listener = listenForChanges(env, cache);
  const authorization = new AuthorizationContext(auth, pool, cache);

  const server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?", 1)[0] ?? "/";
    if (env.devLogSql && !path.startsWith("/health/")) {
      void withRequestStats(() => `${req.method} ${path} ${res.statusCode}`, () => handle(req, res, path));
    } else {
      void handle(req, res, path);
    }
  });

  async function handle(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    try {
      if (path === "/health/live" && req.method === "GET") {
        json(res, 200, { status: "UP" });
      } else if (path === "/health/ready" && req.method === "GET") {
        const ready = await isReady(pool, cache);
        json(res, ready ? 200 : 503, { status: ready ? "UP" : "DOWN" });
      } else if (path.startsWith("/api/auth/")) {
        // Spring sends a declared length (AuthGatewayController); anything else is refused
        // before Better Auth reads the body.
        const length = Number(req.headers["content-length"] ?? 0);
        if (req.headers["transfer-encoding"]) json(res, 411, { reason: "length_required" });
        else if (!Number.isFinite(length) || length > MAX_AUTH_BODY) json(res, 413, { reason: "too_large" });
        else await authHandler(req, res);
      } else if (path.startsWith("/internal/")) {
        if (!hasServiceToken(req, env.internalServiceToken)) {
          json(res, 401, { reason: "service_token" });
        } else {
          const handler = req.method === "POST" ? internalRoutes[path] : undefined;
          if (!handler) {
            json(res, 404, { reason: "not_found" });
          } else {
            const body = await readJson(req);
            const reply: Reply =
              body === undefined ? { status: 400, body: { reason: "bad_request" } } : await handler(authorization, req, body);
            json(res, reply.status, reply.body);
          }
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
  }
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;

  return {
    server,
    pool,
    auth,
    cache,
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await listener.stop();
      await pool.end();
    },
  };
}
