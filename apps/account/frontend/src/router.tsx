import { createRouter } from "@tanstack/react-router";
import { homeRoute, indexRoute, newOrganizationRoute, rootRoute } from "./routes/home.tsx";
import { forgotRoute, resetRoute } from "./routes/recovery.tsx";
import { inviteRoute } from "./routes/invitation.tsx";
import { orgRoute } from "./routes/organization.tsx";
import { inviteRoute as inviteMemberRoute, memberRoute, membersRoute } from "./routes/members.tsx";
import { newRoleRoute, roleRoute, rolesRoute } from "./routes/roles.tsx";

/**
 * Central account app (TanStack Router, code-based routes): sign-in, password recovery, the
 * invitation page (the only way to get an account), organization member and role
 * administration and, for superadmins, creating organizations. Every mail link opens this app.
 * Creating and editing happen in side sheets with their own URL, over the page they belong to.
 */
const routeTree = rootRoute.addChildren([
  homeRoute.addChildren([indexRoute, newOrganizationRoute]),
  forgotRoute,
  resetRoute,
  inviteRoute,
  orgRoute.addChildren([membersRoute.addChildren([inviteMemberRoute, memberRoute]), rolesRoute.addChildren([newRoleRoute, roleRoute])]),
]);

export const router = createRouter({ routeTree, defaultPreloadStaleTime: 0 });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
