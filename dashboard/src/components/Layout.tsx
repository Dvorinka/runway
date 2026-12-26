import { api, type Deployment, type Me } from "@/lib/api";
import { useCached } from "@/lib/cache";
import { prefetchRoute } from "@/lib/prefetch";
import { TowerProvider, useTowerData, type TowerData } from "@/lib/tower";
import { Lamp, RunwayMark, Wordmark } from "@/components/brand";
import { Avatar, Kbd, deployTone, isRunning } from "@/components/ui";
import { GO_TO } from "@/lib/shortcuts";
import { Popover, PopoverItem } from "@/components/Popover";
import { Toaster } from "@/components/Toast";
import { StageBar, stageLabel } from "@/components/viz/StageBar";
import { useTheme, type ThemePref } from "@/lib/theme";
import { cn, elapsed, fmtBytes } from "@/lib/utils";
import { ArrowLeft, ArrowRightLeft, BarChart3, Bell, BookOpen, Check, ChevronsUpDown, Clock, FolderKanban, Gauge, Globe, Keyboard, KeyRound, LayoutDashboard, LogOut, Menu, Monitor, Moon, PanelLeftClose, PanelLeftOpen, PieChart, Plus, Rocket, ScrollText, Search, Settings, SquareTerminal, Sun, UserRound, Users, Webhook, X } from "@/components/icons";
import { Database } from "@/components/icons-extra";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";

export { useTowerData };

const CommandPalette = lazy(() =>
  import("@/components/CommandPalette").then((m) => ({ default: m.CommandPalette })),
);
const Shortcuts = lazy(() =>
  import("@/components/Shortcuts").then((m) => ({ default: m.Shortcuts })),
);

type Icon = React.ComponentType<{ className?: string }>;

const KEY_FOR: Record<string, string> = Object.fromEntries(GO_TO.map((g) => [g.to, g.key]));

/* ---------- Rail state ----------------------------------------------- */

const RAIL_KEY = "runway-rail";

function useCollapsed(): [boolean, (v: boolean) => void] {
  const [collapsed, set] = useState(() => {
    try {
      return localStorage.getItem(RAIL_KEY) === "collapsed";
    } catch {
      return false;
    }
  });
  const update = (v: boolean) => {
    set(v);
    try {
      if (v) localStorage.setItem(RAIL_KEY, "collapsed");
      else localStorage.removeItem(RAIL_KEY);
    } catch {
      // per-browser convenience only
    }
  };
  return [collapsed, update];
}

/* ---------- Pieces --------------------------------------------------- */

function RailLink({
  to,
  icon: Icon,
  label,
  active,
  collapsed,
  badge,
  hint,
}: {
  to: string;
  icon: Icon;
  label: string;
  active: boolean;
  collapsed: boolean;
  badge?: number;
  hint?: string;
}) {
  return (
    <Link
      to={to}
      onPointerEnter={() => prefetchRoute(to)}
      onFocus={() => prefetchRoute(to)}
      aria-current={active ? "page" : undefined}
      aria-label={collapsed ? label : undefined}
      className={cn(
        "group relative flex h-8 items-center gap-2.5 rounded-control text-[13.5px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-brand/60",
        collapsed ? "mx-auto w-9 justify-center" : "px-2",
        active
          ? "bg-card font-medium text-foreground"
          : "text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground",
      )}
    >
      <Icon className="h-[17px] w-[17px] shrink-0" />
      {!collapsed && <span className="min-w-0 flex-1 truncate">{label}</span>}
      {badge !== undefined && badge > 0 && (
        <span
          className={cn(
            "text-[12px] tabular text-muted-foreground",
            collapsed && "absolute right-1 top-1 h-2 w-2 overflow-hidden rounded-full bg-brand text-transparent ring-2 ring-canvas",
          )}
        >
          {badge}
        </span>
      )}
      {!collapsed && !badge && hint && (
        <span className="hidden items-center gap-0.5 opacity-80 group-hover:flex" aria-hidden>
          <Kbd className="h-[18px] min-w-[18px] px-1 text-[10px]">G</Kbd>
          <Kbd className="h-[18px] min-w-[18px] px-1 text-[10px]">{hint.toUpperCase()}</Kbd>
        </span>
      )}
      {collapsed && <RailTip>{label}</RailTip>}
    </Link>
  );
}

/** Label beside an icon-only rail item, on hover and keyboard focus. */
function RailTip({ children }: { children: React.ReactNode }) {
  return (
    <span
      role="tooltip"
      className="pointer-events-none absolute left-full top-1/2 z-50 ml-3 -translate-y-1/2 whitespace-nowrap rounded-[7px] bg-primary px-2 py-1 text-[12px] font-medium text-primary-foreground opacity-0 shadow-float transition-opacity duration-100 group-hover:opacity-100 group-focus-visible:opacity-100"
    >
      {children}
    </span>
  );
}

function GroupLabel({ children, collapsed, action }: { children: React.ReactNode; collapsed: boolean; action?: React.ReactNode }) {
  if (collapsed) return <div className="mx-auto my-2 h-px w-6 bg-border" aria-hidden />;
  return (
    <div className="mb-0.5 mt-4 flex h-6 items-center justify-between px-2 text-[12.5px] text-faint">
      <span>{children}</span>
      {action}
    </div>
  );
}

function FindButton({ collapsed }: { collapsed: boolean }) {
  const open = () => window.dispatchEvent(new Event("runway:palette"));
  if (collapsed) {
    return (
      <button
        type="button"
        onClick={open}
        aria-label="Find"
        className="group surface relative mx-auto flex h-8 w-9 items-center justify-center rounded-control text-muted-foreground transition-colors hover:text-foreground"
      >
        <Search className="h-4 w-4" />
        <RailTip>Find</RailTip>
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={open}
      className="surface flex h-8 w-full items-center gap-2 rounded-control px-2 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
    >
      <Search className="h-4 w-4" />
      <span className="flex-1 text-left">Find</span>
      <Kbd>⌘K</Kbd>
    </button>
  );
}

/** A project's status, shown only when it says something: a healthy
 *  project needs no mark. */
function ProjectLight({ d }: { d?: Deployment }) {
  if (!d || ["go", "off"].includes(deployTone(d))) return null;
  return <Lamp tone={deployTone(d)} size={13} pulse={isRunning(d.status, d.conclusion)} />;
}

/** Projects, one click away from anywhere. */
function RailProjects({ tower, collapsed, activeId }: { tower: TowerData; collapsed: boolean; activeId?: string }) {
  const { projects, light } = tower;
  if (!projects || projects.length === 0) return null;
  const shown = projects.slice(0, collapsed ? 6 : 7);
  return (
    <div>
      <GroupLabel
        collapsed={collapsed}
        action={
          <Link
            to="/?new=1"
            onPointerEnter={() => prefetchRoute("/")}
            aria-label="New project"
            title="New project"
            className="flex h-5 w-5 items-center justify-center rounded-[5px] text-faint transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
          >
            <Plus className="h-3.5 w-3.5" />
          </Link>
        }
      >
        Sites
      </GroupLabel>
      <ul className="space-y-px">
        {shown.map((p) => {
          const active = p.id === activeId;
          const to = `/projects/${p.id}`;
          return (
            <li key={p.id}>
              <Link
                to={to}
                onPointerEnter={() => prefetchRoute(to)}
                onFocus={() => prefetchRoute(to)}
                aria-label={collapsed ? p.name : undefined}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "group relative flex h-8 items-center gap-2.5 rounded-control text-[13.5px] transition-colors",
                  collapsed ? "mx-auto w-9 justify-center" : "px-2",
                  active ? "bg-card font-medium text-foreground" : "text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground",
                )}
              >
                <span className="relative flex">
                  <Avatar kind="project" id={p.id} name={p.name} hasAvatar={p.has_avatar} className="h-5 w-5 text-[10.5px]" />
                  {collapsed && (
                    <span className="absolute -bottom-0.5 -right-0.5 flex rounded-full ring-2 ring-canvas">
                      <ProjectLight d={light.get(p.id)} />
                    </span>
                  )}
                </span>
                {!collapsed && (
                  <>
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    <ProjectLight d={light.get(p.id)} />
                  </>
                )}
                {collapsed && <RailTip>{p.name}</RailTip>}
              </Link>
            </li>
          );
        })}
      </ul>
      {!collapsed && projects.length > shown.length && (
        <Link
          to="/"
          onPointerEnter={() => prefetchRoute("/")}
          className="mt-0.5 flex h-8 items-center px-2 text-[12.5px] text-faint transition-colors hover:text-foreground"
        >
          All {projects.length} projects
        </Link>
      )}
    </div>
  );
}

/** What is deploying right now. The one place it is shown outside the
 *  lists themselves. */
function InFlight({ running, collapsed }: { running: Deployment[]; collapsed: boolean }) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (running.length === 0) return;
    const s = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(s);
  }, [running.length]);
  if (running.length === 0) return null;
  if (collapsed) {
    return (
      <Link
        to="/deployments?status=running"
        onPointerEnter={() => prefetchRoute("/deployments")}
        aria-label={`${running.length} deploying`}
        className="group surface relative mx-auto mb-2 flex h-9 w-9 items-center justify-center rounded-control"
      >
        <Lamp tone="intent" size={15} pulse />
        <RailTip>{running.length} deploying</RailTip>
      </Link>
    );
  }
  return (
    <div className="mb-3" data-testid="in-flight">
      <ul className="space-y-1">
        {running.slice(0, 2).map((d) => (
          <li key={d.id}>
            <Link
              to={`/deployments/${d.id}`}
              onPointerEnter={() => prefetchRoute(`/deployments/${d.id}`)}
              className="surface surface-lift block rounded-control px-2.5 py-2"
            >
              <span className="flex items-baseline gap-2 text-[13px]">
                <span className="min-w-0 flex-1 truncate font-medium">{d.project_name ?? d.commit_sha.slice(0, 7)}</span>
                <span className="text-[12px] text-muted-foreground tabular">
                  {stageLabel(d.status)} {elapsed(d.created_at)}
                </span>
              </span>
              <StageBar status={d.status} className="mt-2" />
            </Link>
          </li>
        ))}
      </ul>
      {running.length > 2 && (
        <Link
          to="/deployments?status=running"
          onPointerEnter={() => prefetchRoute("/deployments")}
          className="mt-1 block px-2 py-1 text-[12.5px] text-muted-foreground transition-colors hover:text-foreground"
        >
          {running.length - 2} more deploying
        </Link>
      )}
    </div>
  );
}

function ThemeRow() {
  const [pref, setPref] = useTheme();
  const opts: [ThemePref, Icon, string][] = [
    ["light", Sun, "Day"],
    ["system", Monitor, "System"],
    ["dark", Moon, "Night"],
  ];
  return (
    <div className="flex items-center justify-between gap-3 px-2.5 py-1.5">
      <span className="text-[13px]">Theme</span>
      <div role="radiogroup" aria-label="Theme" className="inline-flex rounded-[8px] bg-foreground/[0.05] p-0.5">
        {opts.map(([v, I, label]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={pref === v}
            title={label}
            aria-label={label}
            data-testid={`theme-${v}`}
            onClick={() => setPref(v)}
            className={cn(
              "flex h-6 w-7 items-center justify-center rounded-[6px] transition-colors",
              pref === v ? "bg-selected text-foreground" : "text-faint hover:text-foreground",
            )}
          >
            <I className="h-3.5 w-3.5" />
          </button>
        ))}
      </div>
    </div>
  );
}

function VersionLine() {
  const { data: health } = useCached("/health", api.health, { ttl: 300_000 });
  return (
    <div className="px-2.5 pb-1 pt-2 text-[12px] text-faint">Runway{health?.version ? ` ${health.version}` : ""}</div>
  );
}

/** The machine all of this runs on. Admins only, as its API is. */
function YourServer() {
  const { data, error } = useCached("/api/v1/admin/system", api.adminSystem, { ttl: 600_000 });
  if (!data && !error) return null;
  const dockerUp = !!data && data.available !== false;
  return (
    <Link
      to="/settings#account-system"
      onPointerEnter={() => prefetchRoute("/settings")}
      className="surface surface-lift mb-2 block rounded-control px-3 py-2.5 text-[13px]"
    >
      <span className="flex items-center justify-between font-medium">
        Your server
        <Lamp tone={dockerUp ? "go" : "hold"} size={13} label={dockerUp ? "Docker is reachable" : "Docker is not reachable"} />
      </span>
      {dockerUp ? (
        <span className="mt-1 grid grid-cols-[1fr_auto] text-muted-foreground tabular">
          <span>Containers</span>
          <span className="text-right">{data.containers.count}</span>
          <span>Images</span>
          <span className="text-right">{fmtBytes(data.images.size)}</span>
        </span>
      ) : (
        <span className="mt-1 block text-muted-foreground">Docker is not reachable on this host</span>
      )}
    </Link>
  );
}

/** Account and preferences, opened from the person at the foot of the rail. */
function UserMenu({ me, collapsed }: { me: Me; collapsed: boolean }) {
  const nav = useNavigate();
  const name = me.name ?? me.username ?? me.email;
  return (
    <Popover
      label="Account menu"
      side={collapsed ? "right" : "top"}
      testId="user-menu"
      panelClassName={cn("w-[264px]", collapsed && "bottom-0 top-auto")}
      trigger={(open) => (
        <span
          className={cn(
            "group relative flex items-center gap-2.5 rounded-control transition-colors",
            collapsed ? "mx-auto h-9 w-9 justify-center" : "h-9 px-2",
            open ? "bg-foreground/[0.06]" : "hover:bg-foreground/[0.05]",
          )}
        >
          <span className="sr-only">Account menu: </span>
          {collapsed && <span className="sr-only">{name}</span>}
          <Avatar kind="user" id={me.id} name={name} hasAvatar={me.has_avatar} className="h-[22px] w-[22px] text-[10.5px]" />
          {!collapsed && (
            <>
              <span className="min-w-0 flex-1 truncate text-[13.5px]">{name}</span>
              <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-faint" />
            </>
          )}
        </span>
      )}
    >
      {(close) => (
        <>
          <div className="flex items-center gap-3 px-2.5 pb-2.5 pt-2">
            <Avatar kind="user" id={me.id} name={name} hasAvatar={me.has_avatar} className="h-9 w-9 text-[13px]" />
            <div className="min-w-0">
              <div className="truncate text-[13.5px] font-semibold">{name}</div>
              <div className="truncate text-[12px] text-muted-foreground">{me.email}</div>
            </div>
          </div>
          <div className="my-1 h-px bg-border" />
          <PopoverItem icon={<UserRound />} onClick={() => nav("/settings")}>
            Account settings
          </PopoverItem>
          <PopoverItem icon={<Users />} onClick={() => nav("/teams")}>
            Teams
          </PopoverItem>
          <PopoverItem
            icon={<Keyboard />}
            hint="?"
            onClick={() => {
              close();
              window.dispatchEvent(new Event("runway:shortcuts"));
            }}
          >
            Keyboard shortcuts
          </PopoverItem>
          <PopoverItem
            icon={<BookOpen />}
            onClick={() => {
              close();
              nav("/docs");
            }}
          >
            Documentation
          </PopoverItem>
          <div className="my-1 h-px bg-border" />
          <ThemeRow />
          <div className="my-1 h-px bg-border" />
          <PopoverItem icon={<LogOut />} danger onClick={() => api.logout().then(() => nav(0)).catch(() => nav(0))}>
            Sign out
          </PopoverItem>
          <VersionLine />
        </>
      )}
    </Popover>
  );
}

/* ---------- Scope ---------------------------------------------------- */

interface Scope {
  pathname: string;
  projectId: string | undefined;
  deploymentId: string | undefined;
  dep: Deployment | null;
}

function useScope(): Scope {
  const { pathname } = useLocation();
  const projectId = pathname.match(/^\/projects\/([^/]+)/)?.[1];
  const deploymentId = pathname.match(/^\/deployments\/([^/]+)/)?.[1];
  const { data: dep } = useCached(
    deploymentId ? `/api/v1/deployments/${deploymentId}` : null,
    () => api.deployment(deploymentId!),
    { ttl: 8_000 },
  );
  return { pathname, projectId, deploymentId, dep: dep ?? null };
}

const PROJECT_NAV: { group: string | null; items: [string, string, Icon][] }[] = [
  {
    group: null,
    items: [
      ["Overview", "overview", LayoutDashboard],
      ["Deployments", "deployments", Rocket],
      ["Logs", "logs", SquareTerminal],
    ],
  },
  {
    group: "Observe",
    items: [
      ["Analytics", "analytics", BarChart3],
      ["Speed", "speed", Gauge],
    ],
  },
  {
    group: "Configure",
    items: [
      ["Domains", "domains", Globe],
      ["Environment", "environment", KeyRound],
      ["Redirects", "redirects", ArrowRightLeft],
      ["Cron", "cron", Clock],
      ["Services", "services", Database],
      ["Webhooks", "webhooks", Webhook],
      ["Settings", "settings", Settings],
    ],
  },
];

/** The project in view, and a quick way to another one. */
function ProjectSwitcher({ id, tower, collapsed, tab }: { id: string; tower: TowerData; collapsed: boolean; tab: string }) {
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const project = tower.projects?.find((p) => p.id === id);
  const { data: fetched } = useCached(
    !project ? `/api/v1/projects/${id}` : null,
    () => api.project(id),
    { ttl: 15_000 },
  );
  const cur = project ?? fetched;
  const list = (tower.projects ?? []).filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <Popover
      label="Switch project"
      side={collapsed ? "right" : "bottom"}
      testId="project-switcher"
      panelClassName="w-[272px]"
      trigger={(open) => (
        <span
          className={cn(
            "group relative flex items-center gap-2.5 rounded-control transition-[background-color,box-shadow]",
            collapsed ? "mx-auto h-9 w-9 justify-center" : "surface h-10 px-2",
            open && !collapsed && "shadow-lift",
          )}
        >
          <span className="sr-only">Switch project: </span>
          {collapsed && <span className="sr-only">{cur?.name ?? "Project"}</span>}
          <Avatar kind="project" id={id} name={cur?.name ?? "?"} hasAvatar={cur?.has_avatar} className="h-6 w-6 text-[11px]" />
          {!collapsed && (
            <>
              <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold">{cur?.name ?? "Project"}</span>
              <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-faint" />
            </>
          )}
          {collapsed && <RailTip>{cur?.name ?? "Project"}</RailTip>}
        </span>
      )}
    >
      {(close) => (
        <>
          {(tower.projects?.length ?? 0) > 6 && (
            <div className="relative mb-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
              <input
                autoFocus
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Find a project"
                aria-label="Find a project"
                className="h-8 w-full rounded-[8px] bg-foreground/[0.05] pl-8 pr-2 text-[13px] outline-none placeholder:text-faint focus:ring-2 focus:ring-brand/30"
              />
            </div>
          )}
          <ul className="max-h-[300px] overflow-y-auto">
            {list.map((p) => {
              const dest = tab === "overview" ? `/projects/${p.id}` : `/projects/${p.id}?tab=${tab}`;
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    onPointerEnter={() => prefetchRoute(dest)}
                    onClick={() => {
                      close();
                      nav(dest);
                    }}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-[8px] px-2 py-1.5 text-left text-[13px] transition-colors hover:bg-foreground/[0.05]",
                      p.id === id && "bg-foreground/[0.05]",
                    )}
                  >
                    <Avatar kind="project" id={p.id} name={p.name} hasAvatar={p.has_avatar} className="h-6 w-6 text-[10px]" />
                    <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
                    <ProjectLight d={tower.light.get(p.id)} />
                    <Check className={cn("h-3.5 w-3.5 text-brand", p.id !== id && "invisible")} />
                  </button>
                </li>
              );
            })}
            {list.length === 0 && <li className="px-2.5 py-2 text-[12.5px] text-faint">No match.</li>}
          </ul>
          <div className="my-1 h-px bg-border" />
          <PopoverItem icon={<FolderKanban />} onClick={() => nav("/")}>
            All projects
          </PopoverItem>
          <PopoverItem icon={<Plus />} onClick={() => nav("/?new=1")}>
            New project
          </PopoverItem>
        </>
      )}
    </Popover>
  );
}

function ProjectRailNav({ id, tower, collapsed, onDeployment }: { id: string; tower: TowerData; collapsed: boolean; onDeployment?: boolean }) {
  const [params] = useSearchParams();
  const tab = onDeployment ? "deployments" : (params.get("tab") ?? "overview");
  return (
    <>
      <Link
        to="/"
        onPointerEnter={() => prefetchRoute("/")}
        aria-label={collapsed ? "All projects" : undefined}
        className={cn(
          "group relative mb-1.5 flex h-7 items-center gap-1.5 rounded-control text-[13px] text-muted-foreground transition-colors hover:text-foreground",
          collapsed ? "mx-auto w-9 justify-center" : "px-2",
        )}
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        {!collapsed && "All projects"}
        {collapsed && <RailTip>All projects</RailTip>}
      </Link>
      <ProjectSwitcher id={id} tower={tower} collapsed={collapsed} tab={tab} />
      <div className="mt-2">
        {PROJECT_NAV.map((g) => (
          <div key={g.group ?? "main"} className="space-y-px">
            {g.group && <GroupLabel collapsed={collapsed}>{g.group}</GroupLabel>}
            {g.items.map(([label, t, I]) => (
              <RailLink
                key={t}
                to={t === "overview" ? `/projects/${id}` : `/projects/${id}?tab=${t}`}
                icon={I}
                label={label}
                active={tab === t}
                collapsed={collapsed}
              />
            ))}
          </div>
        ))}
      </div>
    </>
  );
}

function MainRailNav({ tower, collapsed }: { tower: TowerData; collapsed: boolean }) {
  const { pathname } = useLocation();
  const at = (to: string) => (to === "/" ? pathname === "/" || pathname === "/projects" : pathname.startsWith(to));
  const items: [string, string, Icon][] = [
    ["Projects", "/", FolderKanban],
    ["Deployments", "/deployments", Rocket],
    ["Activity", "/activity", ScrollText],
    ["Usage", "/usage", PieChart],
    ["Connect", "/connect", KeyRound],
  ];
  return (
    <>
      <div className="space-y-px">
        {items.map(([label, to, I]) => (
          <RailLink
            key={to}
            to={to}
            icon={I}
            label={label}
            active={at(to)}
            collapsed={collapsed}
            hint={KEY_FOR[to]}
          />
        ))}
      </div>
      <div className="mt-3">
        <RailProjects tower={tower} collapsed={collapsed} />
      </div>
    </>
  );
}

function Rail({
  me,
  tower,
  scope,
  collapsed,
  onToggle,
}: {
  me: Me;
  tower: TowerData;
  scope: Scope;
  collapsed: boolean;
  /** Absent in the phone drawer, which has nothing to collapse. */
  onToggle?: () => void;
}) {
  const { pathname, projectId, deploymentId, dep } = scope;
  const scoped = projectId ?? dep?.project_id;
  const at = (to: string) => pathname.startsWith(to);
  return (
    <div className="flex h-full flex-col">
      <div className={cn("flex shrink-0 items-center", collapsed ? "flex-col gap-2 pb-2 pt-4" : "h-14 justify-between pl-5 pr-3")}>
        <Link to="/" onPointerEnter={() => prefetchRoute("/")} aria-label="Runway, all projects" className="flex text-[18px]">
          {collapsed ? <RunwayMark className="h-[22px] w-[22px]" /> : <Wordmark />}
        </Link>
        {onToggle && (
          <button
            type="button"
            onClick={onToggle}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar  [" : "Collapse sidebar  ["}
            data-testid="rail-toggle"
            className="flex h-8 w-8 items-center justify-center rounded-control text-faint transition-colors hover:bg-foreground/[0.05] hover:text-foreground"
          >
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
        )}
      </div>
      <div className={cn("pb-3", collapsed ? "px-0" : "px-3")}>
        <FindButton collapsed={collapsed} />
      </div>
      <nav
        aria-label={scoped ? "Project" : "Main"}
        className={cn("min-h-0 flex-1 px-3 pb-3", collapsed ? "overflow-visible px-0" : "overflow-y-auto no-scrollbar")}
      >
        {scoped ? (
          <ProjectRailNav id={scoped} tower={tower} collapsed={collapsed} onDeployment={Boolean(deploymentId) && !projectId} />
        ) : (
          <MainRailNav tower={tower} collapsed={collapsed} />
        )}
      </nav>
      <div className={cn("shrink-0 pb-3", collapsed ? "px-0" : "px-3")}>
        <InFlight running={tower.running} collapsed={collapsed} />
        {me.id === 1 && !collapsed && !scoped && <YourServer />}
        <div className="space-y-px">
          <RailLink to="/notifications" icon={Bell} label="Notifications" active={at("/notifications")} collapsed={collapsed} badge={tower.unread} hint="n" />
          <RailLink to="/settings" icon={Settings} label="Settings" active={at("/settings")} collapsed={collapsed} hint="s" />
          <UserMenu me={me} collapsed={collapsed} />
        </div>
      </div>
    </div>
  );
}

const GO_KEYS: Record<string, string> = Object.fromEntries(GO_TO.map((g) => [g.key, g.to]));

function useGoKeys(toggleRail: () => void) {
  const nav = useNavigate();
  const toggle = useRef(toggleRail);
  toggle.current = toggleRail;
  useEffect(() => {
    let armed = false;
    let timer = 0;
    const onKey = (e: KeyboardEvent) => {
      // SAFETY: keyboard event targets are elements or the document.
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector("[role=dialog][aria-modal=true]")) return;
      if (e.key === "[" && !armed) {
        e.preventDefault();
        toggle.current();
        return;
      }
      if (!armed) {
        if (e.key === "g") {
          armed = true;
          window.clearTimeout(timer);
          timer = window.setTimeout(() => {
            armed = false;
          }, 800);
        }
        return;
      }
      armed = false;
      window.clearTimeout(timer);
      const dest = GO_KEYS[e.key];
      if (!dest) return;
      e.preventDefault();
      nav(dest);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [nav]);
}

/* ---------- Shell ---------------------------------------------------- */

function LayoutInner({ me, children }: { me: Me; children: React.ReactNode }) {
  const [menu, setMenu] = useState(false);
  const [collapsed, setCollapsed] = useCollapsed();
  const [paletteMounted, setPaletteMounted] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsMounted, setShortcutsMounted] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const { pathname, search } = useLocation();
  const tower = useTowerData();
  const scope = useScope();

  const toggleRef = useRef(() => {});
  toggleRef.current = () => setCollapsed(!collapsed);
  useGoKeys(() => toggleRef.current());

  useEffect(() => {
    const openPalette = () => {
      setPaletteMounted(true);
      setPaletteOpen((v) => !v);
    };
    const showPalette = () => {
      setPaletteMounted(true);
      setPaletteOpen(true);
    };
    const showShortcuts = () => {
      setShortcutsMounted(true);
      setShortcutsOpen(true);
    };
    const onToggleRail = () => toggleRef.current();

    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShortcutsOpen(false);
        openPalette();
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "f" && !document.querySelector("[role=dialog][aria-modal=true]")) {
        e.preventDefault();
        showPalette();
      } else if (e.key === "?" && !document.querySelector("[role=dialog]")) {
        e.preventDefault();
        setShortcutsMounted(true);
        setShortcutsOpen((v) => !v);
      }
    };

    window.addEventListener("keydown", onKey);
    window.addEventListener("runway:palette", showPalette);
    window.addEventListener("runway:shortcuts", showShortcuts);
    window.addEventListener("runway:toggle-rail", onToggleRail);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("runway:palette", showPalette);
      window.removeEventListener("runway:shortcuts", showShortcuts);
      window.removeEventListener("runway:toggle-rail", onToggleRail);
    };
  }, []);

  useEffect(() => setMenu(false), [pathname, search]);
  // Pages scroll inside the main column on desktop; start each page at its top.
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div className="flex min-h-screen bg-canvas lg:h-screen lg:overflow-hidden">
      <aside
        className={cn(
          "relative z-30 hidden h-screen shrink-0 bg-canvas transition-[width] duration-200 ease-out lg:block",
          collapsed ? "w-[60px]" : "w-[240px]",
        )}
        data-testid="rail"
        data-collapsed={collapsed || undefined}
      >
        <Rail me={me} tower={tower} scope={scope} collapsed={collapsed} onToggle={() => setCollapsed(!collapsed)} />
      </aside>

      <div className="min-w-0 flex-1 lg:flex lg:flex-col lg:overflow-hidden">
        <header className="sticky top-0 z-40 bg-canvas flex h-14 items-center justify-between gap-3 px-4 lg:hidden">
          <Link to="/" aria-label="Runway, all projects" className="flex text-[18px]">
            <Wordmark />
          </Link>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => window.dispatchEvent(new Event("runway:palette"))}
              className="rounded-[8px] p-2 text-muted-foreground transition-colors hover:bg-raised hover:text-foreground"
              aria-label="Find"
            >
              <Search className="h-4 w-4" />
            </button>
            <Link
              to="/notifications"
              onPointerEnter={() => prefetchRoute("/notifications")}
              className="relative rounded-[8px] p-2 text-muted-foreground transition-colors hover:bg-raised hover:text-foreground"
              aria-label={tower.unread ? `Notifications, ${tower.unread} unread` : "Notifications"}
            >
              <Bell className="h-4 w-4" />
              {tower.unread > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-brand ring-2 ring-canvas" />}
            </Link>
            <button
              type="button"
              onClick={() => setMenu((m) => !m)}
              className="rounded-[8px] p-2 text-muted-foreground transition-colors hover:bg-raised hover:text-foreground"
              aria-label={menu ? "Close menu" : "Open menu"}
              aria-expanded={menu}
              data-testid="mobile-menu"
            >
              {menu ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {menu && (
          <>
            <div className="fixed inset-0 z-40 bg-black/60 lg:hidden" onClick={() => setMenu(false)} />
            <aside className="page-enter bg-canvas fixed inset-y-0 left-0 z-50 w-[280px] max-w-[85vw] shadow-float lg:hidden">
              <Rail me={me} tower={tower} scope={scope} collapsed={false} />
            </aside>
          </>
        )}

        <main ref={panel} className="min-w-0 lg:flex-1 lg:overflow-y-auto">
          {children}
        </main>
      </div>

      {paletteMounted && (
        <Suspense fallback={null}>
          <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} isAdmin={me.id === 1} />
        </Suspense>
      )}
      {shortcutsMounted && (
        <Suspense fallback={null}>
          <Shortcuts open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
        </Suspense>
      )}
      <Toaster />
    </div>
  );
}

export default function Layout({ me, children }: { me: Me; children: React.ReactNode }) {
  return (
    <TowerProvider>
      <LayoutInner me={me}>{children}</LayoutInner>
    </TowerProvider>
  );
}
