// A fake server with the real API's list contract: server-side sort, paging and search.
import { customers, type Customer } from "./data.ts";

export type SortKey = "name" | "city" | "email";
export interface ListQuery {
  q?: string;
  sort?: SortKey;
  dir?: "asc" | "desc";
  page?: number;
  size?: number;
}
export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  size: number;
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
const store = new Map(customers.map((c) => [c.id, { ...c }]));

export async function listCustomers({ q = "", sort = "name", dir = "asc", page = 0, size = 10 }: ListQuery): Promise<Page<Customer>> {
  await delay(80);
  const needle = q.trim().toLowerCase();
  const all = [...store.values()].filter((c) => !needle || c.name.toLowerCase().includes(needle));
  all.sort((a, b) => a[sort].localeCompare(b[sort], "de") * (dir === "asc" ? 1 : -1) || a.id.localeCompare(b.id));
  return { items: all.slice(page * size, page * size + size), total: all.length, page, size };
}

export async function getCustomer(id: string): Promise<Customer | null> {
  await delay(40);
  const c = store.get(id);
  return c ? { ...c } : null;
}

export class StaleVersion extends Error {}

export async function saveCustomer(id: string, input: Omit<Customer, "id" | "version">, version: number): Promise<Customer> {
  await delay(120);
  const current = store.get(id);
  if (!current) throw new Error("not found");
  if (current.version !== version) throw new StaleVersion();
  const next = { ...current, ...input, version: current.version + 1 };
  store.set(id, next);
  return { ...next };
}
