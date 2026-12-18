import { Client } from "pg";
import type { Env } from "./env.ts";

/**
 * Authorization cache (AUTH-SERVICE.md, "Authorization cache"). Holds what the authorization
 * context reads: sessions, memberships, organizations and custom role definitions. Entries are
 * evicted exactly when the database reports a change (db/auth-notify.sql, channel auth_cache),
 * and expire after a backstop lifetime. While the listening connection is down the cache is
 * empty and disabled, and the service reports not ready: nothing is served from a copy that
 * might have missed a change.
 */

/** Session and user as Better Auth's getSession returns them (only the fields we read). */
export interface CachedSession {
  session: { id: string; userId: string; expiresAt: Date };
  user: { id: string; email: string; name: string; platformRole?: unknown };
}

export interface MembershipRow {
  organizationId: string;
  slug: string;
  name: string;
  role: string;
}

export interface OrganizationRow {
  id: string;
  slug: string;
  name: string;
}

export interface RoleRow {
  role: string;
  permission: string;
}

type Change =
  | { t: "session"; id: string; user: string }
  | { t: "user"; user: string }
  | { t: "member"; user: string; org: string }
  | { t: "organization"; org: string }
  | { t: "organizationRole"; org: string }
  | { t: "all" };

const TTL_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 10_000;

/** A Map with a lifetime per entry and a size bound (oldest entries go first). */
class Store<K, V> {
  private readonly entries = new Map<K, { value: V; until: number }>();
  get(key: K): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.until <= Date.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }
  set(key: K, value: V): void {
    this.entries.delete(key);
    if (this.entries.size >= MAX_ENTRIES) this.entries.delete(this.entries.keys().next().value as K);
    this.entries.set(key, { value, until: Date.now() + TTL_MS });
  }
  delete(key: K): void {
    this.entries.delete(key);
  }
  deleteWhere(test: (key: K, value: V) => boolean): void {
    for (const [key, entry] of this.entries) if (test(key, entry.value)) this.entries.delete(key);
  }
  clear(): void {
    this.entries.clear();
  }
  get size(): number {
    return this.entries.size;
  }
}

export interface CacheStats {
  hits: number;
  misses: number;
  evictions: number;
}

export class AuthCache {
  /** Key: the signed session cookie value as the browser sent it. */
  readonly sessions = new Store<string, CachedSession | null>();
  /** Key: user ID. */
  readonly memberships = new Store<string, MembershipRow[]>();
  /** Key: organization ID; null = does not exist. */
  readonly organizations = new Store<string, OrganizationRow | null>();
  /** Every organization, for superusers; one entry. */
  readonly allOrganizations = new Store<"all", OrganizationRow[]>();
  /** Key: organization ID. */
  readonly roles = new Store<string, RoleRow[]>();
  readonly stats: CacheStats = { hits: 0, misses: 0, evictions: 0 };

  /** False while the change listener is not connected: callers must not use the cache. */
  enabled = false;

  /**
   * Waits until every change committed before this call has been applied. A notification
   * reaches the listener a moment after its commit, so a request could otherwise arrive first.
   * Postgres delivers pending notifications on a connection before it answers a query there,
   * so one SELECT 1 on the listening connection is the barrier. Concurrent requests share one
   * round trip; one that arrives while a round trip is under way waits for the next.
   */
  sync: () => Promise<void> = async () => undefined;

  /** Looks up a value, or loads and stores it. Loads are never stored while disabled. */
  async through<K, V>(store: Store<K, V>, key: K, load: () => Promise<V>, keep: (value: V) => boolean = () => true): Promise<V> {
    if (this.enabled) {
      const hit = store.get(key);
      if (hit !== undefined) {
        this.stats.hits++;
        return hit;
      }
    }
    this.stats.misses++;
    const generation = this.generation;
    const value = await load();
    // A change that arrived while loading may not be in the loaded value: do not keep it.
    if (this.enabled && generation === this.generation && keep(value)) store.set(key, value);
    return value;
  }

  /** Bumped on every change, so a load that raced a change is not stored. */
  private generation = 0;

  apply(change: Change): void {
    this.generation++;
    this.stats.evictions++;
    switch (change.t) {
      case "session":
        this.sessions.deleteWhere((_, v) => v?.session.id === change.id);
        break;
      case "user":
        this.sessions.deleteWhere((_, v) => v?.user.id === change.user);
        this.memberships.delete(change.user);
        break;
      case "member":
        this.memberships.delete(change.user);
        break;
      case "organization":
        this.organizations.delete(change.org);
        this.allOrganizations.clear();
        this.memberships.deleteWhere((_, rows) => rows.some((m) => m.organizationId === change.org));
        this.roles.delete(change.org);
        break;
      case "organizationRole":
        this.roles.delete(change.org);
        break;
      default:
        this.clear();
    }
  }

  clear(): void {
    this.generation++;
    this.sessions.clear();
    this.memberships.clear();
    this.organizations.clear();
    this.allOrganizations.clear();
    this.roles.clear();
  }
}

function parseChange(payload: string | undefined): Change {
  try {
    const value = JSON.parse(payload ?? "") as Change;
    if (value && typeof value === "object" && typeof value.t === "string") return value;
  } catch {
    // fall through: an unreadable change clears everything
  }
  return { t: "all" };
}

/**
 * Keeps a dedicated connection listening on auth_cache. It must reach Postgres directly: a
 * transaction-pooling proxy does not pass LISTEN through. On loss: clear, disable, reconnect.
 */
export function listenForChanges(env: Env, cache: AuthCache, log = console): { stop(): Promise<void> } {
  let client: Client | undefined;
  let stopped = false;
  let retry: NodeJS.Timeout | undefined;

  const down = () => {
    cache.enabled = false;
    cache.clear();
  };

  const connect = async () => {
    if (stopped) return;
    const c = new Client({
      host: env.db.host,
      port: env.db.port,
      database: env.db.database,
      user: env.db.user,
      password: env.db.password,
      connectionTimeoutMillis: 5_000,
      keepAlive: true,
    });
    client = c;
    c.on("notification", (message) => {
      if (message.channel === "auth_cache") cache.apply(parseChange(message.payload));
    });
    c.on("error", () => undefined); // "end" follows and handles it
    c.on("end", () => {
      if (client !== c) return;
      down();
      if (!stopped) {
        log.error("auth-service: cache listener lost its connection; cache disabled until it reconnects");
        retry = setTimeout(() => void connect(), 1_000);
      }
    });
    let inflight: Promise<void> | undefined;
    let queued: Promise<void> | undefined;
    const start = (): Promise<void> => {
      inflight = c.query("SELECT 1").then(
        () => undefined,
        () => down(), // the connection failed: "end" follows; nothing is served from the cache
      );
      const current = inflight;
      void current.finally(() => {
        if (inflight === current) inflight = undefined;
      });
      return current;
    };
    const sync = (): Promise<void> => {
      if (!cache.enabled || client !== c) return Promise.resolve();
      if (!inflight) return start();
      queued ??= inflight.then(() => {
        queued = undefined;
        return start();
      });
      return queued;
    };
    try {
      await c.connect();
      await c.query("LISTEN auth_cache");
      cache.sync = sync;
      // Anything cached before (re)connecting may have missed changes.
      cache.clear();
      cache.enabled = true;
    } catch {
      down();
      client = undefined; // the "end" handler then leaves the retry to us
      await c.end().catch(() => undefined);
      if (!stopped) retry = setTimeout(() => void connect(), 1_000);
    }
  };
  void connect();

  return {
    async stop() {
      stopped = true;
      if (retry) clearTimeout(retry);
      down();
      await client?.end().catch(() => undefined);
    },
  };
}
