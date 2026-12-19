// Mock data for the P5 UI spike: the same in both variants, deterministic.

export interface Option {
  value: string;
  label: string;
  group: string;
  description?: string;
}

export interface Customer {
  id: string;
  name: string;
  email: string;
  city: string;
  managerId: string;
  version: number;
}

const cities = ["Berlin", "Hamburg", "München", "Köln", "Leipzig", "Dresden", "Bremen", "Stuttgart"];
const first = ["Anna", "Ben", "Clara", "David", "Eva", "Felix", "Greta", "Hannes", "Ida", "Jonas"];
const last = ["Schmidt", "Weber", "Fischer", "Wagner", "Becker", "Hoffmann"];
const teams = ["Sales North", "Sales South", "Key Accounts", "Support"];

/** Account managers for the searchable single select, grouped by team (60 options). */
export const managers: Option[] = Array.from({ length: 60 }, (_, i) => {
  const name = `${first[i % first.length]} ${last[Math.floor(i / first.length) % last.length]}`;
  return { value: `m${i + 1}`, label: `${name} ${i + 1}`, group: teams[i % teams.length]!, description: `${name.toLowerCase().replace(" ", ".")}@example.test` };
});

/** Roles for the grouped searchable multi-select (invite form). */
export const roles: Option[] = [
  { value: "owner", label: "Owner", group: "Built-in", description: "Everything, including roles" },
  { value: "admin", label: "Admin", group: "Built-in", description: "Members and data" },
  { value: "member", label: "Member", group: "Built-in", description: "Read only" },
  { value: "customer-editor", label: "Customer editor", group: "Custom", description: "customer: read, create, update" },
  { value: "customer-viewer", label: "Customer viewer", group: "Custom", description: "customer: read" },
  { value: "project-planner", label: "Project planner", group: "Custom", description: "project: read, create, update" },
  { value: "project-reader", label: "Project reader", group: "Custom", description: "project: read" },
  { value: "billing", label: "Billing", group: "Custom", description: "invoice: read" },
];

export const customers: Customer[] = Array.from({ length: 137 }, (_, i) => ({
  id: `6b25a113af8d6f0158${i.toString(16).padStart(6, "0")}`,
  name: `${["Acme", "Globex", "Initech", "Umbrella", "Hooli", "Stark", "Wayne", "Tyrell"][i % 8]} ${["GmbH", "AG", "KG", "SE"][i % 4]} ${i + 1}`,
  email: `contact${i + 1}@example.test`,
  city: cities[(i * 7) % cities.length]!,
  managerId: managers[(i * 11) % managers.length]!.value,
  version: 0,
}));
