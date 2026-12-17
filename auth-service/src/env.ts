import { readFileSync } from "node:fs";

/** Validated configuration. Startup fails on any missing or malformed value. */
export interface Env {
  host: string;
  port: number;
  publicBaseUrl: string;
  betterAuthSecret: string;
  internalServiceToken: string;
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

function httpsOrigin(src: Source, name: string): string {
  const raw = required(src, name);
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

export function loadEnv(src: Source = process.env): Env {
  return {
    host: src.AUTH_HOST?.trim() || "127.0.0.1",
    port: src.AUTH_PORT ? port(src, "AUTH_PORT") : 3001,
    publicBaseUrl: httpsOrigin(src, "PUBLIC_BASE_URL"),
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
