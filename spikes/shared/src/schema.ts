// The customer form: one schema for both variants (React Hook Form + Zod).
import { z } from "zod";

export const contactSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  email: z.union([z.literal(""), z.email("Not an email address")]),
});

export const customerFormSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100, "At most 100 characters"),
  email: z.union([z.literal(""), z.email("Not an email address")]),
  city: z.string().trim().max(60),
  managerId: z.string().min(1, "Choose an account manager"),
  contacts: z.array(contactSchema).max(10, "At most 10 contacts"),
  roles: z.array(z.string()).min(1, "Choose at least one role for the invitation"),
  notes: z.string().max(500, "At most 500 characters"),
});

export type CustomerForm = z.infer<typeof customerFormSchema>;

/** Which tab shows which field, for error counts on the tabs. */
export const tabs = [
  { id: "general", label: "General", fields: ["name", "email", "city", "managerId"] },
  { id: "contacts", label: "Contacts", fields: ["contacts"] },
  { id: "access", label: "Access", fields: ["roles", "notes"] },
] as const;

export type TabId = (typeof tabs)[number]["id"];

/** Number of fields with errors per tab, given React Hook Form's errors object. */
export function errorCounts(errors: Record<string, unknown>): Record<TabId, number> {
  const count = (v: unknown): number => {
    if (!v || typeof v !== "object") return 0;
    if ("message" in v && typeof (v as { message?: unknown }).message === "string") return 1;
    return Object.values(v).reduce<number>((n, x) => n + count(x), 0);
  };
  const result = {} as Record<TabId, number>;
  for (const tab of tabs) result[tab.id] = tab.fields.reduce((n, f) => n + count(errors[f]), 0);
  return result;
}

export const emptyForm: CustomerForm = { name: "", email: "", city: "", managerId: "", contacts: [], roles: [], notes: "" };
