import assert from "node:assert/strict";
import net from "node:net";
import { test } from "node:test";
import { AuthCache, listenForChanges, type CachedSession, type MembershipRow } from "../src/cache.ts";
import { testEnv } from "./helpers.ts";

function session(id: string, userId: string): CachedSession {
  return { session: { id, userId, expiresAt: new Date(Date.now() + 60_000) }, user: { id: userId, email: `${userId}@example.test`, name: userId } };
}

function enabledCache(): AuthCache {
  const cache = new AuthCache();
  cache.enabled = true;
  return cache;
}

/** A load that finishes only when told to, so a change can arrive while it runs. */
function deferred<V>(): { promise: Promise<V>; resolve(value: V): void } {
  let resolve!: (value: V) => void;
  const promise = new Promise<V>((r) => (resolve = r));
  return { promise, resolve };
}

test("a session change evicts that session's cookies through the index, not by scanning", async () => {
  const cache = enabledCache();
  await cache.through(cache.sessions, "cookie-a", async () => session("s1", "u1"));
  await cache.through(cache.sessions, "cookie-b", async () => session("s2", "u1"));
  await cache.through(cache.sessions, "cookie-c", async () => session("s3", "u2"));
  cache.apply({ t: "session", id: "s1", user: "u1" });
  assert.deepEqual(cache.sessions.keys().sort(), ["cookie-b", "cookie-c"]);
  cache.apply({ t: "user", user: "u1" });
  assert.deepEqual(cache.sessions.keys(), ["cookie-c"]);
});

test("a load that raced a change to its key is not stored", async () => {
  const cache = enabledCache();
  const load = deferred<MembershipRow[]>();
  const pending = cache.through(cache.memberships, "u1", () => load.promise);
  cache.apply({ t: "member", user: "u1", org: "o1" });
  load.resolve([{ organizationId: "o1", slug: "one", code: "ONEX", name: "One", role: "owner" }]);
  await pending;
  assert.equal(cache.memberships.size, 0);
});

test("a change to another key does not stop a load from being stored", async () => {
  const cache = enabledCache();
  const load = deferred<MembershipRow[]>();
  const pending = cache.through(cache.memberships, "u1", () => load.promise);
  cache.apply({ t: "member", user: "u2", org: "o1" });
  cache.apply({ t: "organizationRole", org: "o1" });
  load.resolve([]);
  await pending;
  assert.equal(cache.memberships.size, 1);
});

test("a session load that raced any session change is not stored, even for a cookie not yet indexed", async () => {
  const cache = enabledCache();
  const load = deferred<CachedSession>();
  const pending = cache.through(cache.sessions, "cookie-a", () => load.promise);
  cache.apply({ t: "session", id: "s1", user: "u1" }); // e.g. its sign-out committed during the load
  load.resolve(session("s1", "u1"));
  await pending;
  assert.equal(cache.sessions.size, 0);
});

test("an organization change evicts the memberships that list it", async () => {
  const cache = enabledCache();
  await cache.through(cache.memberships, "u1", async () => [{ organizationId: "o1", slug: "one", code: "ONEX", name: "One", role: "owner" }]);
  await cache.through(cache.memberships, "u2", async () => [{ organizationId: "o2", slug: "two", code: "TWOX", name: "Two", role: "owner" }]);
  cache.apply({ t: "organization", org: "o1" });
  assert.deepEqual(cache.memberships.keys(), ["u2"]);
});

test("a full store drops the least recently used entry", async () => {
  const cache = enabledCache();
  for (let i = 0; i < 10_000; i++) await cache.through(cache.roles, `o${i}`, async () => []);
  assert.ok(cache.roles.get("o0")); // o0 is now the most recently used
  await cache.through(cache.roles, "new", async () => []);
  assert.equal(cache.roles.size, 10_000);
  assert.ok(cache.roles.get("o0"));
  assert.equal(cache.roles.get("o1"), undefined);
});

test("large values count by rows against the store's budget", async () => {
  const cache = enabledCache();
  const many = Array.from({ length: 60_000 }, (_, i) => ({ id: `o${i}`, slug: `o${i}`, code: "AAAA", name: `O${i}` }));
  await cache.through(cache.allOrganizations, "all", async () => many);
  assert.equal(cache.allOrganizations.size, 1);
  await cache.through(cache.roles, "o1", async () => []);
  const tooMany = Array.from({ length: 100_001 }, () => ({ role: "r", permission: "{}" }));
  await cache.through(cache.roles, "o2", async () => tooMany);
  assert.equal(cache.roles.get("o2"), undefined, "a value over the whole budget is not kept");
});

test("a listener connection that stops answering disables the cache, and it recovers", { timeout: 20_000 }, async () => {
  const env = testEnv();
  // A TCP proxy in front of Postgres that can be frozen: it then holds every byte back.
  let frozen = false;
  const sockets = new Set<net.Socket>();
  const proxy = net.createServer((client) => {
    const upstream = net.connect(env.db.port, env.db.host);
    sockets.add(client).add(upstream);
    const pipe = (from: net.Socket, to: net.Socket) =>
      from.on("data", (chunk) => {
        if (!frozen) to.write(chunk);
      });
    pipe(client, upstream);
    pipe(upstream, client);
    const close = () => {
      client.destroy();
      upstream.destroy();
    };
    client.on("close", close).on("error", close);
    upstream.on("close", close).on("error", close);
  });
  await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
  const port = (proxy.address() as net.AddressInfo).port;
  const cache = new AuthCache();
  const quiet = { ...console, error: () => undefined };
  const listener = listenForChanges({ ...env, db: { ...env.db, host: "127.0.0.1", port } }, cache, quiet);
  try {
    for (let i = 0; i < 100 && !cache.enabled; i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(cache.enabled);
    await cache.sync();
    frozen = true;
    const started = Date.now();
    await cache.sync(); // must not hang
    assert.ok(Date.now() - started < 5_000);
    assert.equal(cache.enabled, false);
    frozen = false;
    for (let i = 0; i < 200 && !cache.enabled; i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(cache.enabled, "listener reconnected");
  } finally {
    await listener.stop();
    for (const s of sockets) s.destroy();
    proxy.close();
  }
});
