import { createAccessControl } from "better-auth/plugins/access";
import { adminAc, defaultStatements, memberAc, ownerAc } from "better-auth/plugins/organization/access";

/** Static permission vocabulary. Dynamic roles per organization are stored by Better Auth. */
const crud = ["read", "create", "update", "delete"] as const;
export const statements = { ...defaultStatements, customer: crud, project: crud } as const;
export const ac = createAccessControl(statements);

/**
 * Built-in organization roles. Role-management policy (P2): only owners create, edit and delete
 * custom roles (`ac` write actions); admins manage members and may assign roles that do not exceed
 * their own permissions (enforced in roles.ts); everyone can read the roles.
 */
const owner = ac.newRole({ ...ownerAc.statements, customer: [...crud], project: [...crud] });
const admin = ac.newRole({ ...adminAc.statements, ac: ["read"], customer: [...crud], project: [...crud] });
const member = ac.newRole({ ...memberAc.statements, customer: ["read"], project: ["read"] });
export const orgRoles = { owner, admin, member };

export const BUILT_IN_ORG_ROLES = ["owner", "admin", "member"] as const;
export const MAX_ROLES_PER_ORGANIZATION = 20;

/** Resources offered for custom roles. Teams are disabled, so `team` is left out. */
export const ROLE_RESOURCES = (Object.keys(statements) as (keyof typeof statements)[]).filter((r) => r !== "team");

export type Permission = Record<string, string[]>;

/** The permissions of a built-in role, as a plain map. */
export function builtInPermission(role: string): Permission | null {
  const r = (orgRoles as Record<string, { statements: Record<string, readonly string[]> }>)[role];
  if (!r) return null;
  return Object.fromEntries(Object.entries(r.statements).map(([k, v]) => [k, [...v]]));
}
