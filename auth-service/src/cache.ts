import { LRUCache } from "lru-cache";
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
  code: string;
  name: string;
  role: string;
}

export interface OrganizationRow {
  id: string;
  slug: string;
  code: string;
  name: string;
}

/** An open invitation as the account app lists it; expiry is checked when it is read. */
export interface InvitationRow {
  id: string;
  role: string | null;
  organizationName: string;
  expiresAt: Date;
}

export interface RoleRow {
  role: string;
  permission: string;
}

/** A member of one organization, for the account app's members page. */
export interface OrganizationMemberRow {
  id: string;
  userId: string;
  role: string;
  email: string;
  name: string;
}

/** A pending invitation of one organization; expiry is checked when it is read. */
export interface OrganizationInvitationRow {
  id: string;
  email: string;
  role: string | null;
  expiresAt: Date;
}

type Change =
  | { t: "session"; id: string; user: string }
  | { t: "user"; user: string }
  | { t: "member"; user: string; org: string }
  | { t: "organization"; org: string }
  | { t: "organizationRole"; org: string }
  | { t: "invitation"; email: string; org?: string }
  | { t: "all" };

const TTL_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 10_000;
/** How long a request waits for the barrier before it goes on without the cache. */
const SYNC_TIMEOUT_MS = 2_000;
/** Size budget per store, in rows: a list of 500 memberships weighs 500, a session 1. */
const MAX_ROWS = 100_000;

/**
 * One kind of cached value: least-recently-used order, a lifetime per entry, and a bound on
 * entries and on rows (lru-cache). It also knows which loads may still be stored: a load
 * remembers the store's epoch and its key's version before it starts, and is dropped if
 * either moved, that is, if a change touched this key or this store while it ran.
 */
export class Store<K extends {}, V extends {}> {
  private readonly lru: LRUCache<K, V>;
  private readonly versions = new Map<K, number>();
  private epoch = 0;
  private readonly onRemove?: (key: K, value: V) => void;

  constructor(onRemove?: (key: K, value: V) => void) {
    this.onRemove = onRemove;
    this.lru = new LRUCache<K, V>({
      max: MAX_ENTRIES,
      ttl: TTL_MS,
      maxSize: MAX_ROWS,
      sizeCalculation: (value) => (Array.isArray(value) ? Math.max(1, value.length) : 1),
      dispose: (value, key) => this.onRemove?.(key, value),
    });
  }
  get(key: K): V | undefined {
    return this.lru.get(key);
  }
  /** Marks the start of a load; pass the result to `fresh` when it ends. */
  mark(key: K): [number, number] {
    return [this.epoch, this.versions.get(key) ?? 0];
  }
  fresh(key: K, [epoch, version]: [number, number]): boolean {
    return epoch === this.epoch && version === (this.versions.get(key) ?? 0);
  }
  set(key: K, value: V): void {
    this.versions.delete(key); // only loads still running need it, and they see the bumped epoch or version
    this.lru.set(key, value);
  }
  /** Evicts one key, and stops loads of that key that are running now from being stored. */
  delete(key: K): void {
    this.versions.set(key, (this.versions.get(key) ?? 0) + 1);
    if (this.versions.size > MAX_ENTRIES) {
      // Only running loads read versions; bumping the epoch drops them all, and the map with them.
      this.epoch++;
      this.versions.clear();
    }
    this.lru.delete(key);
  }
  /** Evicts everything, and stops every running load of this store from being stored. */
  clear(): void {
    this.epoch++;
    this.versions.clear();
    this.lru.clear();
  }
  /** Stops every running load of this store from being stored, without evicting anything. */
  invalidateLoads(): void {
    this.epoch++;
    this.versions.clear();
  }
  keys(): K[] {
    return [...this.lru.keys()];
  }
  get size(): number {
    return this.lru.size;
  }
}

export interface CacheStats {
  hits: number;
  misses: number;
  evictions: number;
}

/** Map from one key to a set of others, for reverse lookups. */
class Index {
  private readonly map = new Map<string, Set<string>>();
  add(from: string, to: string): void {
    let set = this.map.get(from);
    if (!set) this.map.set(from, (set = new Set()));
    set.add(to);
  }
  remove(from: string, to: string): void {
    const set = this.map.get(from);
    if (set?.delete(to) && set.size === 0) this.map.delete(from);
  }
  take(from: string): string[] {
    const set = this.map.get(from);
    this.map.delete(from);
    return set ? [...set] : [];
  }
  clear(): void {
    this.map.clear();
  }
}

export class AuthCache {
  /** Session cookie values by session ID and by user ID, so a change evicts without a scan. */
  private readonly sessionsById = new Index();
  private readonly sessionsByUser = new Index();
  /** User IDs whose memberships list an organization, for organization changes. */
  private readonly membersByOrg = new Index();

  /** Key: the signed session cookie value as the browser sent it. false (unknown) is never kept. */
  readonly sessions = new Store<string, CachedSession | false>((cookie, value) => {
    if (!value) return;
    this.sessionsById.remove(value.session.id, cookie);
    this.sessionsByUser.remove(value.user.id, cookie);
  });
  /** Key: user ID. */
  readonly memberships = new Store<string, MembershipRow[]>((userId, rows) => {
    for (const m of rows) this.membersByOrg.remove(m.organizationId, userId);
  });
  /** Key: organization ID; false = does not exist. */
  readonly organizations = new Store<string, OrganizationRow | false>();
  /** Key: organization code; value: organization ID, false = no such code. Cleared on any organization change. */
  readonly codes = new Store<string, string | false>();
  /** Every organization, for superusers; one entry. */
  readonly allOrganizations = new Store<"all", OrganizationRow[]>();
  /** Key: organization ID. */
  readonly roles = new Store<string, RoleRow[]>();
  /** Key: email in lower case. */
  readonly invitations = new Store<string, InvitationRow[]>();
  /** Key: organization ID. The members with email and name (members and roles pages). */
  readonly organizationMembers = new Store<string, OrganizationMemberRow[]>();
  /** Key: organization ID. Its pending invitations. */
  readonly organizationInvitations = new Store<string, OrganizationInvitationRow[]>();
  readonly stats: CacheStats = { hits: 0, misses: 0, evictions: 0 };

  /** False while the change listener is not connected: callers must not use the cache. */
  enabled = false;

  /**
   * Waits until every change committed before this call has been applied. A notification
   * reaches the listener a moment after its commit, so a request could otherwise arrive first.
   * Postgres delivers pending notifications on a connection before it answers a query there,
   * so one SELECT 1 on the listening connection is the barrier. Concurrent requests share one
   * round trip; one that arrives while a round trip is under way waits for the next. If the
   * round trip takes too long, the cache is disabled and the listener reconnects.
   */
  sync: () => Promise<void> = async () => undefined;

  /**
   * Looks up a value, or loads and stores it. A load is stored only if the cache is enabled,
   * `keep` accepts it, and no change touched its key or store while it ran.
   */
  async through<K extends {}, V extends {}>(store: Store<K, V>, key: K, load: () => Promise<V>, keep: (value: V) => boolean = () => true): Promise<V> {
    if (this.enabled) {
      const hit = store.get(key);
      if (hit !== undefined) {
        this.stats.hits++;
        return hit;
      }
    }
    this.stats.misses++;
    const mark = store.mark(key);
    const value = await load();
    if (this.enabled && store.fresh(key, mark) && keep(value)) this.remember(store, key, value);
    return value;
  }

  private remember<K extends {}, V extends {}>(store: Store<K, V>, key: K, value: V): void {
    store.set(key, value);
    if (store === (this.sessions as unknown)) {
      const s = value as unknown as CachedSession | false;
      if (!s) return;
      this.sessionsById.add(s.session.id, key as unknown as string);
      this.sessionsByUser.add(s.user.id, key as unknown as string);
    } else if (store === (this.memberships as unknown)) {
      for (const m of value as unknown as MembershipRow[]) this.membersByOrg.add(m.organizationId, key as unknown as string);
    }
  }

  apply(change: Change): void {
    this.stats.evictions++;
    switch (change.t) {
      case "session":
        // A load of this session may be running under a cookie we have not indexed yet.
        this.sessions.invalidateLoads();
        for (const cookie of this.sessionsById.take(change.id)) this.sessions.delete(cookie);
        break;
      case "user":
        this.sessions.invalidateLoads();
        for (const cookie of this.sessionsByUser.take(change.user)) this.sessions.delete(cookie);
        this.memberships.delete(change.user);
        // Member lists carry email and name; user changes are rare, so drop them all.
        this.organizationMembers.clear();
        break;
      case "member":
        this.memberships.delete(change.user);
        this.organizationMembers.delete(change.org);
        break;
      case "organization":
        this.organizations.delete(change.org);
        // Codes never change, but an organization can be created or deleted under one.
        this.codes.clear();
        this.allOrganizations.clear();
        for (const userId of this.membersByOrg.take(change.org)) this.memberships.delete(userId);
        // A membership load running now may list this organization under its old slug or name.
        this.memberships.invalidateLoads();
        this.roles.delete(change.org);
        this.organizationMembers.delete(change.org);
        this.organizationInvitations.delete(change.org);
        // Invitations carry the organization's name; renames are rare, so drop them all.
        this.invitations.clear();
        break;
      case "invitation":
        this.invitations.delete(change.email);
        // Notifications from before the organization was added to the payload: drop them all.
        if (change.org) this.organizationInvitations.delete(change.org);
        else this.organizationInvitations.clear();
        break;
      case "organizationRole":
        this.roles.delete(change.org);
        break;
      default:
        this.clear();
    }
  }

  clear(): void {
    this.sessions.clear();
    this.memberships.clear();
    this.organizations.clear();
    this.codes.clear();
    this.allOrganizations.clear();
    this.roles.clear();
    this.invitations.clear();
    this.organizationMembers.clear();
    this.organizationInvitations.clear();
    this.sessionsById.clear();
    this.sessionsByUser.clear();
    this.membersByOrg.clear();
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
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("barrier timeout")), SYNC_TIMEOUT_MS);
      });
      inflight = Promise.race([c.query("SELECT 1"), timeout]).then(
        () => undefined,
        (error: unknown) => {
          // The connection failed or hangs: stop serving from the cache, and drop the connection
          // so that "end" reconnects. The request goes on without the cache.
          down();
          if ((error as Error)?.message === "barrier timeout") {
            log.error("auth-service: cache listener did not answer in time; cache disabled until it reconnects");
            c.end().catch(() => undefined);
          }
        },
      ).finally(() => clearTimeout(timer));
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
