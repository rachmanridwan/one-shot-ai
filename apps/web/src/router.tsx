import type { QueryClient } from "@tanstack/react-query";
import {
  Outlet,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  redirect,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";
import { queryClient, sessionQuery } from "@/lib/query";
import { DashboardPage } from "@/pages/dashboard";
import { DiagnosticsPage } from "@/pages/diagnostics";
import { LoginPage } from "@/pages/login";
import { InvitePage } from "@/pages/invite";
import { NewProjectPage } from "@/pages/new-project";
import { PreviewPage } from "@/pages/preview";
import { ProjectPage } from "@/pages/project";
import { SettingsPage } from "@/pages/settings";
import { SpendPage } from "@/pages/spend";
import { StylesPage } from "@/pages/styles";
import { WorkflowsPage } from "@/pages/workflows";
import { UsersPage } from "@/pages/users";

export interface RouterContext {
  queryClient: QueryClient;
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: () => <Outlet />,
});

/** Everything under the app layout requires a session. */
async function requireSession({ context }: { context: RouterContext }) {
  const session = await context.queryClient.ensureQueryData(sessionQuery);
  if (!session.authenticated) {
    throw redirect({ to: "/login" });
  }
}

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  component: LoginPage,
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    if (session.authenticated) {
      throw redirect({ to: "/" });
    }
  },
});

/** Public: the link is the credential. Someone already signed in goes to the app. */
const inviteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/invite/$token",
  component: function InviteRouteComponent() {
    const { token } = inviteRoute.useParams();
    return <InvitePage token={token} />;
  },
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    if (session.authenticated) {
      throw redirect({ to: "/" });
    }
  },
});

/** Pathless layout: the shell wraps every authenticated page. */
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "app",
  component: () => (
    <AppShell>
      <Outlet />
    </AppShell>
  ),
  beforeLoad: requireSession,
});

const indexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/",
  component: DashboardPage,
});

const newProjectRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/projects/new",
  component: NewProjectPage,
});

const projectRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/projects/$projectId",
  component: ProjectRouteComponent,
});

function ProjectRouteComponent() {
  const { projectId } = projectRoute.useParams();
  return <ProjectPage projectId={projectId} />;
}

const diagnosticsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/diagnostics",
  component: DiagnosticsPage,
  // Infrastructure checks are owner only on the server too.
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    if (session.user?.role !== "owner") {
      throw redirect({ to: "/" });
    }
  },
});

const settingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/settings",
  component: SettingsPage,
});

const spendRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/spend",
  component: SpendPage,
});

const stylesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/styles",
  component: StylesPage,
});

const workflowsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/workflows",
  component: WorkflowsPage,
});

const usersRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/users",
  component: UsersPage,
  // Members have no Users page: send them home instead of showing a failing screen.
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    if (session.user?.role !== "owner") {
      throw redirect({ to: "/" });
    }
  },
});

const previewRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/preview",
  component: PreviewPage,
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  inviteRoute,
  appRoute.addChildren([
    indexRoute,
    newProjectRoute,
    projectRoute,
    diagnosticsRoute,
    previewRoute,
    settingsRoute,
    spendRoute,
    stylesRoute,
    workflowsRoute,
    usersRoute,
  ]),
]);

export const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPreload: "intent",
  scrollRestoration: true,
  defaultErrorComponent: RouteError,
});

/**
 * A real error surface.
 *
 * The default "Something went wrong!" hides the one piece of information worth
 * having on a local single-user tool: the message and where it came from.
 */
function RouteError({ error, reset }: ErrorComponentProps) {
  const message = error instanceof Error ? error.message : String(error);
  const stack = error instanceof Error ? (error.stack ?? "") : "";

  return (
    <div className="mx-auto max-w-3xl px-6 py-16">
      <h1 className="text-lg font-semibold">Something broke</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        This is a development install — the details are below.
      </p>
      <pre className="mt-5 overflow-auto rounded-lg border border-destructive/30 bg-destructive/8 p-4 font-mono text-[11px] leading-relaxed whitespace-pre-wrap">
        {message}
        {stack ? `\n\n${stack.split("\n").slice(0, 8).join("\n")}` : ""}
      </pre>
      <div className="mt-5 flex gap-2">
        <button
          type="button"
          onClick={reset}
          className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
        >
          Try again
        </button>
        <a
          href="/"
          className="rounded-md border border-border px-3 py-1.5 text-xs font-medium"
        >
          Go home
        </a>
      </div>
    </div>
  );
}

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
