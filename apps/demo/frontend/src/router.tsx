import { createRoute, createRouter, lazyRouteComponent } from "@tanstack/react-router";
import { type Permission } from "@saas/api-client";
import { indexRoute, rootRoute } from "./routes/root.tsx";
import { orgHomeRoute, orgRoute } from "./routes/organization.tsx";
import { customerNewProjectRoute, customerProjectRoute, customerRoute, customersRoute, newCustomerRoute } from "./routes/customer-routes.tsx";
import { newProjectRoute, projectRoute, projectsRoute } from "./routes/project-routes.tsx";

/** The living component reference: in the dev build only (the production bundle leaves it out). */
const devRoutes = import.meta.env.DEV
  ? [
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/catalogue",
        component: lazyRouteComponent(() => import("./catalogue-page.tsx"), "CataloguePage"),
      }),
    ]
  : [];

const routeTree = rootRoute.addChildren([
  indexRoute,
  ...devRoutes,
  orgRoute.addChildren([
    orgHomeRoute,
    customersRoute.addChildren([newCustomerRoute, customerRoute.addChildren([customerNewProjectRoute, customerProjectRoute])]),
    projectsRoute.addChildren([newProjectRoute, projectRoute]),
  ]),
]);

export const router = createRouter({ routeTree, defaultPreloadStaleTime: 0 });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

export type { Permission };
