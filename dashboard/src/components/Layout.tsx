import { api, type Deployment, type Me, type Project } from "@/lib/api";
import { useCached } from "@/lib/cache";
import { livery } from "@/lib/livery";
import { prefetchRoute } from "@/lib/prefetch";
import { TowerProvider, useTowerData, type TowerData } from "@/lib/tower";
import { ApproachLights, Lamp, RunwayMark, Wordmark } from "@/components/brand";
import { Avatar, Kbd, deployTone, isRunning } from "@/components/ui";
import { GO_TO } from "@/lib/shortcuts";
import { Popover, PopoverItem } from "@/components/Popover";
import { Toaster } from "@/components/Toast";
import { StageBar, stageLabel } from "@/components/viz/StageBar";
import { useTheme, type ThemePref } from "@/lib/theme";
import { cn, elapsed } from "@/lib/utils";
import {
  ArrowLeft,
  ArrowRightLeft,
  ArrowUpRight,
  BarChart3,
  Bell,
  BookOpen,
  Check,
  ChevronRight,
  ChevronsUpDown,
  Clock,
  FolderKanban,
  Gauge,
  Globe,
  Keyboard,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PieChart,
  Plus,
  Rocket,
  ScrollText,
  Search,
  Settings,
  SquareTerminal,
  Sun,
  UserRound,
  Users,
  Webhook,
  X,
} from "@/components/icons";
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
  badgeTone = "taxi",
  hint,
}: {
  to: string;
  icon: Icon;
  label: string;
  active: boolean;
  collapsed: boolean;
  badge?: number;
  badgeTone?: "taxi" | "intent";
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
        "group relative flex h-[34px] items-center gap-3 rounded-[9px] text-[13.5px] outline-none transition-[background-color,color,box-shadow] duration-150 focus-visible:ring-2 focus-visible:ring-brand/60",
        collapsed ? "mx-auto w-[38px] justify-center" : "px-2.5",
        active
          ? "bg-card font-medium text-foreground shadow-card"
          : "text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground",
        active &&
          !collapsed &&
          "before:absolute before:-left-3 before:top-1/2 before:h-4 before:w-[2.5px] before:-translate-y-1/2 before:rounded-r-full before:bg-brand",
      )}
    >
      <Icon
        className={cn(
          "h-[18px] w-[18px] shrink-0 group-hover:[--ic-accent:var(--rw-intent)]",
          active && "[--ic-accent:var(--rw-intent)]",
        )}
      />
      {!collapsed && <span className="min-w-0 flex-1 truncate">{label}</span>}
      {badge !== undefined && badge > 0 && (
        <span
          className={cn(
            "rounded-full px-1.5 font-mono text-[10.5px] font-semibold leading-[17px] text-white tabular",
            badgeTone === "intent" ? "bg-brand" : "bg-taxi",
            collapsed && "absolute -right-1 -top-1 px-1 text-[9.5px] leading-[15px] ring-2 ring-canvas",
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
    <div className="flex h-7 items-center justify-between px-2.5 pt-2 text-[12px] font-medium text-faint">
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
        className="group surface relative mx-auto flex h-[34px] w-[38px] items-center justify-center rounded-[9px] text-muted-foreground transition-colors hover:text-foreground"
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
      className="surface flex h-[34px] w-full items-center gap-2.5 rounded-[9px] px-2.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
    >
      <Search className="h-4 w-4" />
      <span className="flex-1 text-left">Find</span>
      <Kbd>⌘K</Kbd>
    </button>
  );
}

function ProjectLight({ d }: { d?: Deployment }) {
  if (!d) return <Lamp tone="off" size={6} />;
  return <Lamp tone={deployTone(d)} size={6} pulse={isRunning(d.status, d.conclusion)} />;
}

/** The fleet: every project with its livery and its light. */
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
            to="/projects?new=1"
            onPointerEnter={() => prefetchRoute("/projects")}
            aria-label="New project"
            title="New project"
            className="flex h-5 w-5 items-center justify-center rounded-[5px] text-faint transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
          >
            <Plus className="h-3.5 w-3.5" />
          </Link>
        }
      >
        Projects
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
                  "group relative flex h-[32px] items-center gap-2.5 rounded-[9px] text-[13px] transition-colors",
                  collapsed ? "mx-auto w-[38px] justify-center" : "px-2.5",
                  active ? "bg-foreground/[0.06] text-foreground" : "text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground",
                )}
              >
                <span className="relative flex">
                  <Avatar kind="project" id={p.id} name={p.name} hasAvatar={p.has_avatar} className="h-[18px] w-[18px] rounded-[5px] text-[9px]" />
                  {collapsed && (
                    <span className="absolute -bottom-0.5 -right-0.5 flex rounded-full ring-2 ring-canvas">
                      <ProjectLight d={light.get(p.id)} />
                    </span>
                  )}
                </span>
                {!collapsed && (
                  <>
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    <span className="hidden font-mono text-[10px] text-faint group-hover:inline">{livery(p.id).designator}</span>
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
          to="/projects"
          onPointerEnter={() => prefetchRoute("/projects")}
          className="mt-0.5 flex h-[30px] items-center px-2.5 text-[12.5px] text-faint transition-colors hover:text-foreground"
        >
          All {projects.length} projects
        </Link>
      )}
    </div>
  );
}

/** What is in the air right now: an asphalt card with a stage bar each. */
function InFlight({ running, collapsed, brief }: { running: Deployment[]; collapsed: boolean; brief?: boolean }) {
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
        className="group asphalt relative mx-auto mb-2 flex h-[38px] w-[38px] items-center justify-center rounded-[10px]"
      >
        <Lamp tone="intent" size={8} pulse />
        <span className="absolute -right-1 -top-1 rounded-full bg-brand px-1 font-mono text-[9.5px] font-semibold leading-[15px] text-white ring-2 ring-canvas">
          {running.length}
        </span>
        <RailTip>{running.length} deploying</RailTip>
      </Link>
    );
  }
  return (
    <div className={cn("asphalt mb-2 rounded-[12px]", brief ? "p-1" : "p-2")} data-testid="in-flight">
      <Link
        to="/deployments?status=running"
        onPointerEnter={() => prefetchRoute("/deployments")}
        className={cn("flex items-center justify-between rounded-[7px] px-1.5 py-1 transition-colors hover:bg-white/[0.04]", !brief && "mb-0.5")}
      >
        <span className="flex items-center gap-2 text-[12px] font-semibold text-white">
          <Lamp tone="intent" size={7} pulse />
          {running.length} deploying
        </span>
        <ApproachLights count={4} size={4} />
      </Link>
      <ul className={cn(brief && "hidden")}>
        {running.slice(0, 2).map((d) => (
          <li key={d.id}>
            <Link
              to={`/deployments/${d.id}`}
              onPointerEnter={() => prefetchRoute(`/deployments/${d.id}`)}
              className="block rounded-[8px] px-1.5 py-1.5 transition-colors hover:bg-white/[0.05]"
            >
              <span className="flex items-center gap-2 text-[12.5px]">
                <Avatar kind="project" id={d.project_id} name={d.project_name ?? "?"} className="h-4 w-4 rounded-[4px] text-[8.5px]" />
                <span className="min-w-0 flex-1 truncate font-medium text-[#e7ebf0]">{d.project_name ?? d.commit_sha.slice(0, 7)}</span>
                <span className="font-mono text-[11px] text-[#8b96a7] tabular">{elapsed(d.created_at)}</span>
              </span>
              <span className="mt-1.5 flex items-center gap-2">
                <StageBar status={d.status} onAsphalt className="flex-1" />
                <span className="w-[60px] text-right text-[10.5px] text-[#8b96a7]">{stageLabel(d.status)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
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
              pref === v ? "bg-card text-foreground shadow-card" : "text-faint hover:text-foreground",
            )}
          >
            <I className="h-3.5 w-3.5" />
          </button>
        ))}
      </div>
    </div>
  );
}

function VersionLine({ compact = false }: { compact?: boolean }) {
  const { data: health } = useCached("/health", api.health, { ttl: 300_000 });
  const version = health?.version;
  if (compact) {
    return version ? (
      <span title={`Runway ${version}`} className="max-w-full truncate rounded-chip border border-border px-1.5 font-mono text-[10px] leading-4 text-muted-foreground">
        v{version}
      </span>
    ) : null;
  }
  return (
    <div className="flex items-center gap-2 px-2.5 pb-1 pt-2 text-[11.5px] text-faint">
      <RunwayMark className="h-3.5 w-3.5 text-muted-foreground" />
      Runway{version ? ` ${version}` : ""}
    </div>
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
            "group relative flex items-center gap-2.5 rounded-[10px] transition-colors",
            collapsed ? "mx-auto h-[40px] w-[40px] justify-center" : "px-2 py-1.5",
            open ? "bg-foreground/[0.06]" : "hover:bg-foreground/[0.05]",
          )}
        >
          <Avatar kind="user" id={me.id} name={name} hasAvatar={me.has_avatar} className="h-8 w-8 text-[12px]" />
          {!collapsed && (
            <>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{name}</span>
                <span className="block truncate text-[11.5px] text-muted-foreground">{me.email}</span>
              </span>
              <ChevronsUpDown className="h-4 w-4 shrink-0 text-faint" />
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
            hint={<ArrowUpRight className="h-3.5 w-3.5" />}
            onClick={() => {
              close();
              window.open("https://github.com/Dvorinka/runway/tree/main/docs", "_blank", "noreferrer");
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
            "group relative flex items-center gap-2.5 rounded-[10px] transition-[background-color,box-shadow]",
            collapsed ? "mx-auto h-[40px] w-[40px] justify-center" : "surface px-2.5 py-2",
            open && !collapsed && "shadow-lift",
          )}
        >
          <Avatar kind="project" id={id} name={cur?.name ?? "?"} hasAvatar={cur?.has_avatar} className="h-8 w-8 rounded-[8px] text-[12px]" />
          {!collapsed && (
            <>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px] font-semibold">{cur?.name ?? "Project"}</span>
                <span className="block truncate font-mono text-[11px] text-muted-foreground">
                  {cur?.url?.replace(/^https?:\/\//, "") ?? " "}
                </span>
              </span>
              <ChevronsUpDown className="h-4 w-4 shrink-0 text-faint" />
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
                    <Avatar kind="project" id={p.id} name={p.name} hasAvatar={p.has_avatar} className="h-6 w-6 rounded-[6px] text-[10px]" />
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
          <PopoverItem icon={<FolderKanban />} onClick={() => nav("/projects")}>
            All projects
          </PopoverItem>
          <PopoverItem icon={<Plus />} onClick={() => nav("/projects?new=1")}>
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
        to="/projects"
        onPointerEnter={() => prefetchRoute("/projects")}
        aria-label={collapsed ? "All projects" : undefined}
        className={cn(
          "group relative mb-2 flex h-7 items-center gap-1.5 rounded-[8px] text-[12.5px] text-muted-foreground transition-colors hover:text-foreground",
          collapsed ? "mx-auto w-[38px] justify-center" : "px-2.5",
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
  const at = (to: string) => (to === "/" ? pathname === "/" : pathname.startsWith(to));
  const items: [string, string, Icon, number?][] = [
    ["Overview", "/", LayoutDashboard],
    ["Projects", "/projects", FolderKanban],
    ["Deployments", "/deployments", Rocket, tower.running.length],
    ["Activity", "/activity", ScrollText],
    ["Usage", "/usage", PieChart],
  ];
  return (
    <>
      <div className="space-y-px">
        {items.map(([label, to, I, badge]) => (
          <RailLink
            key={to}
            to={to}
            icon={I}
            label={label}
            active={at(to)}
            collapsed={collapsed}
            badge={badge}
            badgeTone="intent"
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
}: {
  me: Me;
  tower: TowerData;
  scope: Scope;
  collapsed: boolean;
}) {
  const { pathname, projectId, deploymentId, dep } = scope;
  const scoped = projectId ?? dep?.project_id;
  const at = (to: string) => pathname.startsWith(to);
  return (
    <div className="flex h-full flex-col">
      <div className={cn("flex h-14 shrink-0 items-center", collapsed ? "flex-col justify-center gap-0.5" : "gap-2.5 px-4")}>
        <Link to="/" onPointerEnter={() => prefetchRoute("/")} aria-label="Runway overview" className="text-[17px]">
          {collapsed ? <RunwayMark className="h-5 w-5 text-foreground" /> : <Wordmark />}
        </Link>
        <VersionLine compact />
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
        <InFlight running={tower.running} collapsed={collapsed} brief={Boolean(scoped)} />
        <div className="space-y-px">
          <RailLink to="/notifications" icon={Bell} label="Notifications" active={at("/notifications")} collapsed={collapsed} badge={tower.unread} hint="n" />
          <RailLink to="/teams" icon={Users} label="Teams" active={at("/teams")} collapsed={collapsed} hint="t" />
          <RailLink to="/settings" icon={Settings} label="Settings" active={at("/settings")} collapsed={collapsed} hint="s" />
        </div>
        <div className="mt-2 border-t border-border pt-2">
          <UserMenu me={me} collapsed={collapsed} />
        </div>
      </div>
    </div>
  );
}

/* ---------- Top bar -------------------------------------------------- */

const SECTION: [RegExp, string, string][] = [
  [/^\/projects/, "Projects", "/projects"],
  [/^\/deployments/, "Deployments", "/deployments"],
  [/^\/activity/, "Activity", "/activity"],
  [/^\/usage/, "Usage", "/usage"],
  [/^\/notifications/, "Notifications", "/notifications"],
  [/^\/teams/, "Teams", "/teams"],
  [/^\/settings/, "Settings", "/settings"],
  [/^\/invites/, "Invite", "/teams"],
];

function Breadcrumbs({ scope, projects }: { scope: Scope; projects: Project[] | null }) {
  const { pathname, projectId, deploymentId, dep } = scope;
  const pid = projectId ?? dep?.project_id;
  const known = pid ? projects?.find((p) => p.id === pid) : undefined;
  const { data: fetched } = useCached(
    pid && !known ? `/api/v1/projects/${pid}` : null,
    () => api.project(pid!),
    { ttl: 15_000 },
  );
  const project = known ?? fetched ?? null;

  const crumbs: { label: string; to?: string; mono?: boolean; avatar?: string; hasAvatar?: boolean }[] = [];
  if (pathname === "/") crumbs.push({ label: "Overview" });
  else {
    const sec = SECTION.find(([re]) => re.test(pathname));
    if (pid) {
      crumbs.push({ label: "Projects", to: "/projects" });
      crumbs.push({
        label: project?.name ?? dep?.project_name ?? "…",
        to: deploymentId ? `/projects/${pid}` : undefined,
        avatar: pid,
        hasAvatar: project?.has_avatar,
      });
      if (deploymentId) crumbs.push({ label: dep?.commit_sha.slice(0, 7) ?? deploymentId.slice(0, 7), mono: true });
    } else if (sec) {
      crumbs.push({ label: sec[1], to: pathname === sec[2] ? undefined : sec[2] });
      if (deploymentId) crumbs.push({ label: deploymentId.slice(0, 7), mono: true });
    }
  }
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-[13px]">
      {crumbs.map((c, i) => (
        <span key={i} className="flex min-w-0 items-center gap-1.5">
          {i > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-faint" />}
          {c.avatar && (
            <Avatar
              kind="project"
              id={c.avatar}
              name={c.label}
              hasAvatar={c.hasAvatar}
              className="h-4 w-4 rounded-[4px] text-[8px]"
            />
          )}
          {c.to ? (
            <Link
              to={c.to}
              onPointerEnter={() => prefetchRoute(c.to!)}
              className={cn("truncate text-muted-foreground transition-colors hover:text-foreground", c.mono && "font-mono")}
            >
              {c.label}
            </Link>
          ) : (
            <span aria-current="page" className={cn("truncate font-medium text-foreground", c.mono && "font-mono")}>
              {c.label}
            </span>
          )}
        </span>
      ))}
    </nav>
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
  // Pages scroll inside the panel on desktop; start each page at its top.
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div className="flex min-h-screen bg-canvas lg:h-screen lg:overflow-hidden">
      <aside
        className={cn(
          "relative z-20 hidden h-screen shrink-0 bg-canvas transition-[width] duration-200 ease-out lg:block",
          collapsed ? "w-[64px]" : "w-[252px]",
        )}
        data-testid="rail"
        data-collapsed={collapsed || undefined}
      >
        <Rail me={me} tower={tower} scope={scope} collapsed={collapsed} />
      </aside>

      <div className="min-w-0 flex-1 bg-panel lg:my-2 lg:mr-2 lg:flex lg:flex-col lg:overflow-hidden lg:rounded-[14px] lg:shadow-panel">
        <header className="sticky top-0 z-40 flex h-14 items-center justify-between gap-3 border-b border-border bg-panel/85 px-4 backdrop-blur-md lg:hidden">
          <Link to="/" aria-label="Runway overview" className="text-[17px]">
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
              {tower.unread > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-brand ring-2 ring-panel" />}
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
            <div className="fixed inset-0 z-40 bg-[#0f131a]/55 backdrop-blur-[2px] lg:hidden" onClick={() => setMenu(false)} />
            <aside className="page-enter fixed inset-y-0 left-0 z-50 w-[280px] max-w-[85vw] bg-canvas shadow-float lg:hidden">
              <Rail me={me} tower={tower} scope={scope} collapsed={false} />
            </aside>
          </>
        )}

        <div className="hidden h-11 shrink-0 items-center justify-between gap-4 border-b border-border pl-3 pr-4 lg:flex">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setCollapsed(!collapsed)}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              title={collapsed ? "Expand sidebar  [" : "Collapse sidebar  ["}
              data-testid="rail-toggle"
              className="flex h-8 w-8 items-center justify-center rounded-[8px] text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground"
            >
              {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </button>
            <span className="h-4 w-px bg-border" aria-hidden />
            <div className="min-w-0 pl-1">
              <Breadcrumbs scope={scope} projects={tower.projects} />
            </div>
          </div>
          <div className="flex items-center gap-1">
            <Link
              to="/notifications"
              onPointerEnter={() => prefetchRoute("/notifications")}
              className="relative inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground"
              aria-label={tower.unread ? `Notifications, ${tower.unread} unread` : "Notifications"}
            >
              <Bell className="h-4 w-4" />
              {tower.unread > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-brand ring-2 ring-panel" />}
            </Link>
            <a
              href="https://github.com/Dvorinka/runway/tree/main/docs"
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center gap-1 rounded-[8px] px-2.5 text-[12.5px] text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground"
            >
              Docs <ArrowUpRight className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
        <main ref={panel} className="min-w-0 lg:flex-1 lg:overflow-y-auto">
          {children}
        </main>
      </div>

      {paletteMounted && (
        <Suspense fallback={null}>
          <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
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
