import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  CircleHelp,
  Clapperboard,
  FolderKanban,
  LogOut,
  Menu,
  Palette,
  Plus,
  Search,
  Settings,
  Users,
  Wallet,
  Workflow,
} from "lucide-react";
import type * as React from "react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { SpendConfirmProvider } from "@/components/spend-confirm";
import { sessionQuery } from "@/lib/query";
import { cn } from "@/lib/utils";

type PagePath =
  | "/"
  | "/projects/new"
  | "/preview"
  | "/settings"
  | "/diagnostics"
  | "/users"
  | "/spend"
  | "/styles"
  | "/workflows";

const NAV_GROUPS: ReadonlyArray<{
  label: string;
  items: ReadonlyArray<{
    to: PagePath;
    label: string;
    icon: typeof FolderKanban;
    /** Hidden from members. */
    ownerOnly?: boolean;
  }>;
}> = [
  {
    label: "Studio",
    items: [
      { to: "/", label: "Projects", icon: FolderKanban },
      { to: "/preview", label: "Preview", icon: Clapperboard },
      { to: "/styles", label: "Styles", icon: Palette },
      { to: "/workflows", label: "Workflows", icon: Workflow },
      { to: "/spend", label: "Spend", icon: Wallet },
    ],
  },
  {
    label: "System",
    items: [
      { to: "/settings", label: "Settings", icon: Settings },
      { to: "/users", label: "Users", icon: Users, ownerOnly: true },
      { to: "/diagnostics", label: "Diagnostics", icon: Activity, ownerOnly: true },
    ],
  },
];

/** Everything the page search can jump to. */
const SEARCH_PAGES: ReadonlyArray<{ to: PagePath; label: string; ownerOnly?: boolean }> = [
  { to: "/", label: "Projects" },
  { to: "/projects/new", label: "New project" },
  { to: "/preview", label: "Preview" },
  { to: "/styles", label: "Styles" },
  { to: "/workflows", label: "Workflows" },
  { to: "/spend", label: "Spend" },
  { to: "/settings", label: "Settings" },
  { to: "/users", label: "Users", ownerOnly: true },
  { to: "/diagnostics", label: "Diagnostics", ownerOnly: true },
];

function crumbFor(pathname: string): string {
  if (pathname === "/projects/new") return "New project";
  if (pathname.startsWith("/projects/")) return "Project";
  if (pathname.startsWith("/preview")) return "Preview";
  if (pathname.startsWith("/settings")) return "Settings";
  if (pathname.startsWith("/diagnostics")) return "Diagnostics";
  if (pathname.startsWith("/users")) return "Users";
  if (pathname.startsWith("/spend")) return "Spend";
  if (pathname.startsWith("/styles")) return "Styles";
  if (pathname.startsWith("/workflows")) return "Workflows";
  return "Projects";
}

function isActive(to: PagePath, pathname: string): boolean {
  if (to === "/") return pathname === "/" || /^\/projects\/(?!new$)/.test(pathname);
  return pathname.startsWith(to);
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const queryClient = useQueryClient();
  const { data: session } = useQuery(sessionQuery);
  const user = session?.user ?? null;
  const isOwner = user?.role === "owner";
  const [drawerOpen, setDrawerOpen] = useState(false);

  const logout = useMutation({
    mutationFn: () => api.logout(),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      window.location.href = "/login";
    },
  });

  // The drawer is for narrow screens: it closes after you go somewhere, or on Escape.
  useEffect(() => setDrawerOpen(false), [pathname]);
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  const sidebar = (
    <SidebarBody
      pathname={pathname}
      isOwner={isOwner}
      user={user}
      onSignOut={() => logout.mutate()}
    />
  );

  return (
    <SpendConfirmProvider>
      <div className="grid h-dvh grid-cols-1 md:grid-cols-[232px_minmax(0,1fr)]">
        <aside className="hidden min-h-0 flex-col border-r border-border bg-sidebar md:flex">
          {sidebar}
        </aside>

        {drawerOpen ? (
          <div className="fixed inset-0 z-40 md:hidden">
            <button
              type="button"
              aria-label="Close menu"
              className="absolute inset-0 bg-foreground/40"
              onClick={() => setDrawerOpen(false)}
            />
            <aside className="absolute inset-y-0 left-0 flex w-[260px] max-w-[85vw] flex-col border-r border-border bg-sidebar shadow-[0_16px_48px_#0c1b2c33]">
              {sidebar}
            </aside>
          </div>
        ) : null}

        <div className="flex min-h-0 min-w-0 flex-col">
          <TopBar pathname={pathname} isOwner={isOwner} onMenu={() => setDrawerOpen(true)} />
          <main className="min-w-0 flex-1 overflow-auto px-4 pb-8 pt-5 sm:px-6">
            <div className="mx-auto max-w-[1200px]">{children}</div>
          </main>
        </div>
      </div>
    </SpendConfirmProvider>
  );
}

/** The brand, the navigation and the signed-in person: shared by the sidebar and the drawer. */
function SidebarBody({
  pathname,
  isOwner,
  user,
  onSignOut,
}: {
  pathname: string;
  isOwner: boolean;
  user: { name: string; email: string; role: string } | null;
  onSignOut: () => void;
}) {
  const initials =
    (user?.name ?? "")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "?";

  return (
    <>
      <div className="flex min-h-12 items-center gap-2.5 border-b border-border px-4">
        <img src="/brand/jexa-horizontal-blue.png" alt="JEXA" className="h-[19px] w-auto" />
        <span className="border-l border-border pl-2.5 text-xs font-semibold text-primary">
          Content
        </span>
      </div>

      <div className="flex-1 overflow-auto px-2.5 pb-2 pt-3">
        <Button asChild className="mb-3 w-full">
          <Link to="/projects/new">
            <Plus />
            New project
          </Link>
        </Button>

        {NAV_GROUPS.map((group, index) => (
          <nav key={group.label} className={cn(index > 0 && "mt-4")}>
            <p className="eyebrow mx-2 mb-1.5 mt-2">{group.label}</p>
            {group.items
              .filter((item) => isOwner || !item.ownerOnly)
              .map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  className={cn(
                    "mb-px flex min-h-8 items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors",
                    isActive(item.to, pathname)
                      ? "bg-primary-soft font-semibold text-primary"
                      : "text-secondary-foreground hover:bg-accent",
                  )}
                >
                  <item.icon className="size-[17px]" />
                  <span>{item.label}</span>
                </Link>
              ))}
          </nav>
        ))}
      </div>

      <div className="flex items-center gap-2 border-t border-border px-3.5 py-2.5">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary-soft text-[11px] font-semibold text-primary">
          {initials}
        </span>
        <div className="min-w-0 flex-1">
          <strong className="block truncate text-[12.5px] font-medium">
            {user?.name ?? "Signed in"}
          </strong>
          <small className="block truncate text-[11px] text-muted-foreground">
            {user ? `${user.role} · ${user.email}` : ""}
          </small>
        </div>
        <button
          type="button"
          title="Sign out"
          aria-label="Sign out"
          onClick={onSignOut}
          className="inline-grid size-[30px] place-items-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
        >
          <LogOut className="size-4" />
        </button>
      </div>
    </>
  );
}

function TopBar({
  pathname,
  isOwner,
  onMenu,
}: {
  pathname: string;
  isOwner: boolean;
  onMenu: () => void;
}) {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);

  // Cmd/Ctrl+K jumps to the page search from anywhere.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        inputRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const needle = query.trim().toLowerCase();
  const results = SEARCH_PAGES.filter(
    (page) => (isOwner || !page.ownerOnly) && page.label.toLowerCase().includes(needle),
  );

  function go(to: PagePath) {
    setQuery("");
    setOpen(false);
    inputRef.current?.blur();
    void navigate({ to });
  }

  return (
    <header className="flex h-12 flex-none items-center gap-3 border-b border-border bg-card px-5">
      <button
        type="button"
        aria-label="Open menu"
        onClick={onMenu}
        className="-ml-1 inline-grid size-[30px] place-items-center rounded-md text-secondary-foreground transition-colors hover:bg-background md:hidden"
      >
        <Menu className="size-[18px]" />
      </button>
      <div className="mr-auto flex min-w-0 items-center gap-2 text-muted-foreground">
        <span className="hidden whitespace-nowrap sm:inline">Content Generator</span>
        <span className="hidden sm:inline">/</span>
        <strong className="truncate font-medium text-foreground">{crumbFor(pathname)}</strong>
      </div>

      <form
        className="relative flex h-[30px] w-[min(280px,40%)] items-center gap-2 rounded-md border border-border bg-muted px-2 text-muted-foreground"
        onSubmit={(event) => {
          event.preventDefault();
          const first = results[0];
          if (first) go(first.to);
        }}
      >
        <Search className="size-[15px] flex-none" />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          placeholder="Search pages"
          aria-label="Search pages"
          className="w-full min-w-0 border-0 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
        />
        <kbd className="hidden whitespace-nowrap rounded-sm border border-border bg-card px-1 text-[10px] sm:block">
          Ctrl K
        </kbd>

        {open ? (
          <div className="absolute inset-x-0 top-[calc(100%+5px)] z-10 rounded-md border border-border bg-popover p-1 text-foreground shadow-[0_8px_24px_#0c1b2c1a]">
            {results.map((page) => (
              <button
                key={page.to}
                type="button"
                // mousedown fires before the input's blur closes the list.
                onMouseDown={(event) => {
                  event.preventDefault();
                  go(page.to);
                }}
                className="flex min-h-8 w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left transition-colors hover:bg-accent"
              >
                {page.label}
              </button>
            ))}
            {results.length === 0 ? (
              <p className="px-2 py-1.5 text-muted-foreground">No pages match.</p>
            ) : null}
          </div>
        ) : null}
      </form>

      {isOwner ? (
        <Link
          to="/diagnostics"
          title="Diagnostics"
          aria-label="Help"
          className="inline-grid size-[30px] place-items-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
        >
          <CircleHelp className="size-[17px]" />
        </Link>
      ) : null}
    </header>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-x-4 gap-y-2.5">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold leading-tight tracking-[-0.01em] text-pretty">
          {title}
        </h1>
        {description ? (
          <p className="mt-1 max-w-3xl text-sm leading-normal text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}
