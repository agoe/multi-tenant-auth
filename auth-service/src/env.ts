import { readFileSync } from "node:fs";

/** Validated configuration. Startup fails on any missing or malformed value. */
export interface Env {
  host: string;
  port: number;
  /** Better Auth's baseURL: the central account app, which links in emails point to. */
  publicBaseUrl: string;
  /** Every app origin that may call the auth routes (all share the session cookie). */
  trustedOrigins: string[];
  betterAuthSecret: string;
  internalServiceToken: string;
  /** Parent domain the session cookie is set for, shared by every app (e.g. saas.localhost). */
  cookieDomain: string;
  /** Development mail sink (Mailpit HTTP send API). Mail is never dropped silently. */
  mailSinkUrl: string;
  /** DEV_LOG_SQL=true: log every SQL statement (text and duration) and a summary per request. */
  devLogSql: boolean;
  db: {
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
  };
}

type Source = Record<string, string | undefined>;

function required(src: Source, name: string): string {
  const value = src[name]?.trim();
  if (!value) throw new Error(`Missing required configuration ${name}`);
  return value;
}

/** Secrets are files (never plain environment values), see DEPLOYMENT-SECURITY. */
function secretFile(src: Source, name: string, minLength: number): string {
  const path = required(src, `${name}_FILE`);
  let value: string;
  try {
    value = readFileSync(path, "utf8").trim();
  } catch {
    throw new Error(`Cannot read secret file for ${name}`);
  }
  if (value.length < minLength) throw new Error(`Secret ${name} is shorter than ${minLength} characters`);
  return value;
}

function port(src: Source, name: string): number {
  const raw = required(src, name);
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 65535) throw new Error(`${name} is not a valid port`);
  return value;
}

function httpsOrigin(src: Source, name: string, raw: string = required(src, name)): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${name} is not a URL`);
  }
  if (url.protocol !== "https:" || url.origin !== raw.replace(/\/$/, "")) {
    throw new Error(`${name} must be an https origin without a path`);
  }
  return url.origin;
}

function trustedOrigins(src: Source, publicBaseUrl: string): string[] {
  const listed = (src.AUTH_TRUSTED_ORIGINS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
    .map((value) => httpsOrigin(src, "AUTH_TRUSTED_ORIGINS", value));
  return [...new Set([publicBaseUrl, ...listed])];
}

function cookieDomain(src: Source, origins: string[]): string {
  const domain = required(src, "AUTH_COOKIE_DOMAIN").toLowerCase();
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(domain)) {
    throw new Error("AUTH_COOKIE_DOMAIN must be a domain name such as saas.localhost");
  }
  for (const origin of origins) {
    const host = new URL(origin).hostname;
    if (host !== domain && !host.endsWith(`.${domain}`)) {
      throw new Error(`Origin ${origin} is not under AUTH_COOKIE_DOMAIN ${domain}`);
    }
  }
  return domain;
}

function httpUrl(src: Source, name: string): string {
  const raw = required(src, name);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${name} is not a URL`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(`${name} must be an http(s) URL`);
  return url.origin;
}

export function loadEnv(src: Source = process.env): Env {
  const publicBaseUrl = httpsOrigin(src, "PUBLIC_BASE_URL");
  return {
    host: src.AUTH_HOST?.trim() || "127.0.0.1",
    port: src.AUTH_PORT ? port(src, "AUTH_PORT") : 3001,
    publicBaseUrl,
    trustedOrigins: trustedOrigins(src, publicBaseUrl),
    cookieDomain: cookieDomain(src, trustedOrigins(src, publicBaseUrl)),
    mailSinkUrl: httpUrl(src, "MAIL_SINK_URL"),
    devLogSql: src.DEV_LOG_SQL?.trim() === "true",
    betterAuthSecret: secretFile(src, "BETTER_AUTH_SECRET", 32),
    internalServiceToken: secretFile(src, "INTERNAL_SERVICE_TOKEN", 32),
    db: {
      host: required(src, "AUTH_DB_HOST"),
      port: port(src, "AUTH_DB_PORT"),
      database: required(src, "AUTH_DB_NAME"),
      user: required(src, "AUTH_DB_USER"),
      password: secretFile(src, "AUTH_DB_PASSWORD", 16),
    },
  };
}
