import { api, type Deployment, type Me, type Project } from "@/lib/api";
import { ApproachLights, Wordmark } from "@/components/brand";
import { Avatar, Kbd } from "@/components/ui";
import { CommandPalette } from "@/components/CommandPalette";
import { GO_TO, Shortcuts } from "@/components/Shortcuts";
import { useTheme, type ThemePref } from "@/lib/theme";
import { cn, elapsed } from "@/lib/utils";
import {
  ArrowLeft,
  ArrowRightLeft,
  BarChart3,
  Bell,
  ChevronRight,
  Clock,
  FolderKanban,
  Gauge,
  Globe,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  PieChart,
  ArrowUpRight,
  Rocket,
  ScrollText,
  Search,
  Settings,
  Sun,
  SquareTerminal,
  Users,
  Webhook,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, NavLink, useLocation, useNavigate, useSearchParams } from "react-router-dom";

type Icon = React.ComponentType<{ className?: string }>;

const navCls = (active: boolean) =>
  cn(
    "relative flex h-8 items-center gap-2.5 rounded-[7px] px-2.5 text-[13.5px] transition-colors",
    active
      ? "bg-raised font-medium text-foreground before:absolute before:-left-3 before:top-1.5 before:h-5 before:w-[3px] before:rounded-r-full before:bg-foreground"
      : "text-muted-foreground hover:bg-raised/70 hover:text-foreground",
  );

function NavItem({
  to,
  icon: Icon,
  children,
  badge,
}: {
  to: string;
  icon: Icon;
  children: React.ReactNode;
  badge?: number;
}) {
  return (
    <NavLink to={to} end={to === "/"} className={({ isActive }) => navCls(isActive)}>
      <Icon className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {badge !== undefined && badge > 0 && (
        <span className="rounded-full bg-taxi px-1.5 font-mono text-[10.5px] leading-[17px] font-medium text-white">
          {badge}
        </span>
      )}
    </NavLink>
  );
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

function ProjectRailNav({ id, onDeployment }: { id: string; onDeployment?: boolean }) {
  const [project, setProject] = useState<Project | null>(null);
  const [params] = useSearchParams();
  const tab = params.get("tab") ?? "overview";
  useEffect(() => {
    api.project(id).then(setProject).catch(() => {});
  }, [id]);
  return (
    <nav className="flex-1 overflow-y-auto px-3 pb-3" aria-label="Project">
      <Link
        to="/projects"
        className="mb-3 flex h-7 items-center gap-1.5 px-2.5 text-[12.5px] text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> All projects
      </Link>
      <Link
        to={`/projects/${id}`}
        className="mb-3 flex items-center gap-2.5 rounded-card border border-border bg-card px-2.5 py-2 transition-colors hover:border-rule-strong"
      >
        <Avatar
          kind="project"
          id={id}
          name={project?.name ?? "?"}
          hasAvatar={project?.has_avatar}
          className="h-7 w-7 text-[11px]"
        />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13.5px] font-semibold">{project?.name ?? "Project"}</div>
          <div className="truncate font-mono text-[11.5px] text-muted-foreground">
            {project?.url?.replace(/^https?:\/\//, "") ?? " "}
          </div>
        </div>
      </Link>
      {PROJECT_NAV.map((g) => (
        <div key={g.group ?? "main"} className="mb-3 space-y-0.5">
          {g.group && <div className="px-2.5 pb-1 pt-2 text-[11.5px] font-medium text-faint">{g.group}</div>}
          {g.items.map(([label, t, Icon]) => {
            const active = onDeployment ? t === "deployments" : tab === t;
            return (
              <Link
                key={t}
                to={t === "overview" ? `/projects/${id}` : `/projects/${id}?tab=${t}`}
                aria-current={active ? "page" : undefined}
                className={navCls(active)}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{label}</span>
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

function useScope() {
  const { pathname } = useLocation();
  const projectId = pathname.match(/^\/projects\/([^/]+)/)?.[1];
  const deploymentId = pathname.match(/^\/deployments\/([^/]+)/)?.[1];
  const [dep, setDep] = useState<Deployment | null>(null);
  useEffect(() => {
    setDep(null);
    if (!deploymentId) return;
    let live = true;
    api
      .deployment(deploymentId)
      .then((d) => live && setDep(d))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [deploymentId]);
  return { pathname, projectId, deploymentId, dep };
}

function RailNav({ unread }: { unread: number }) {
  const { projectId, deploymentId, dep } = useScope();
  const scoped = projectId ?? dep?.project_id;
  if (scoped) return <ProjectRailNav id={scoped} onDeployment={Boolean(deploymentId) && !projectId} />;
  return (
    <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 pb-3" aria-label="Main">
      <NavItem to="/" icon={LayoutDashboard}>Overview</NavItem>
      <NavItem to="/projects" icon={FolderKanban}>Projects</NavItem>
      <NavItem to="/deployments" icon={Rocket}>Deployments</NavItem>
      <NavItem to="/activity" icon={ScrollText}>Activity</NavItem>
      <NavItem to="/usage" icon={PieChart}>Usage</NavItem>
      <div className="h-3" />
      <NavItem to="/notifications" icon={Bell} badge={unread}>Notifications</NavItem>
      <NavItem to="/teams" icon={Users}>Teams</NavItem>
      <NavItem to="/settings" icon={Settings}>Settings</NavItem>
    </nav>
  );
}

/** The tower: what is in the air right now, on every page. */
function InFlight() {
  const [running, setRunning] = useState<Deployment[]>([]);
  const [, tick] = useState(0);
  useEffect(() => {
    const load = () =>
      api
        .deploymentsIndex({ limit: 25, hours: 24 })
        .then((r) =>
          setRunning(r.deployments.filter((d) => !d.conclusion && d.status !== "fail" && d.status !== "completed")),
        )
        .catch(() => {});
    load();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, 10_000);
    const s = setInterval(() => tick((n) => n + 1), 1000);
    return () => {
      clearInterval(t);
      clearInterval(s);
    };
  }, []);
  if (running.length === 0) return null;
  return (
    <div className="mx-3 mb-3 rounded-card border border-intent-border bg-intent-soft p-2.5">
      <div className="mb-1.5 flex items-center justify-between px-1">
        <span className="text-[12px] font-semibold text-brand-ink">
          {running.length} deploying
        </span>
        <ApproachLights count={4} size={4} />
      </div>
      <ul className="space-y-0.5">
        {running.slice(0, 3).map((d) => (
          <li key={d.id}>
            <Link
              to={`/deployments/${d.id}`}
              className="flex items-center gap-2 rounded-[6px] px-1 py-1 text-[12.5px] transition-colors hover:bg-card/70"
            >
              <span className="min-w-0 flex-1 truncate font-medium">{d.project_name ?? d.commit_sha.slice(0, 7)}</span>
              <span className="font-mono text-[11px] text-muted-foreground">{elapsed(d.created_at)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ThemeSwitch() {
  const [pref, setPref] = useTheme();
  const opts: [ThemePref, Icon, string][] = [
    ["light", Sun, "Day"],
    ["system", Monitor, "System"],
    ["dark", Moon, "Night"],
  ];
  return (
    <div role="radiogroup" aria-label="Theme" className="inline-flex rounded-[7px] border border-border p-0.5">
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
            "flex h-6 w-7 items-center justify-center rounded-[5px] transition-colors",
            pref === v ? "bg-raised text-foreground" : "text-faint hover:text-foreground",
          )}
        >
          <I className="h-3.5 w-3.5" />
        </button>
      ))}
    </div>
  );
}

function VersionTag() {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    api
      .health()
      .then((h) => setVersion(h.version ?? null))
      .catch(() => {});
  }, []);
  if (!version) return null;
  return <span className="font-mono text-[10.5px] text-faint">v{version}</span>;
}

function AccountRow({ me }: { me: Me }) {
  const nav = useNavigate();
  const name = me.name ?? me.username ?? me.email;
  return (
    <div className="flex items-center gap-2 border-t border-border p-3">
      <Link
        to="/settings"
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[7px] px-1.5 py-1.5 transition-colors hover:bg-raised/70"
        title="Account settings"
      >
        <Avatar kind="user" id={me.id} name={name} hasAvatar={me.has_avatar} className="h-7 w-7 text-[11px]" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium">{name}</div>
          <div className="truncate text-[11.5px] text-muted-foreground">{me.email}</div>
        </div>
      </Link>
      <button
        type="button"
        onClick={() => api.logout().then(() => nav(0)).catch(() => nav(0))}
        className="rounded-[7px] p-2 text-muted-foreground transition-colors hover:bg-raised hover:text-foreground"
        title="Sign out"
        aria-label="Sign out"
      >
        <LogOut className="h-4 w-4" />
      </button>
    </div>
  );
}

function Rail({ me, unread }: { me: Me; unread: number }) {
  return (
    <>
      <div className="flex h-14 shrink-0 items-center justify-between px-5">
        <Link to="/" aria-label="Runway overview" className="text-[17px]">
          <Wordmark />
        </Link>
        <VersionTag />
      </div>
      <div className="px-3 pb-3">
        <button
          type="button"
          onClick={() => window.dispatchEvent(new Event("runway:palette"))}
          className="flex h-8 w-full items-center gap-2 rounded-[7px] border border-border bg-card px-2.5 text-[13px] text-muted-foreground transition-colors hover:border-rule-strong hover:text-foreground"
        >
          <Search className="h-3.5 w-3.5" />
          <span className="flex-1 text-left">Find</span>
          <Kbd>⌘K</Kbd>
        </button>
      </div>
      <RailNav unread={unread} />
      <InFlight />
      <div className="flex items-center justify-between px-4 pb-3">
        <ThemeSwitch />
        <button
          type="button"
          onClick={() => window.dispatchEvent(new Event("runway:shortcuts"))}
          className="flex items-center gap-1.5 text-[12px] text-muted-foreground transition-colors hover:text-foreground"
        >
          Shortcuts <Kbd>?</Kbd>
        </button>
      </div>
      <AccountRow me={me} />
    </>
  );
}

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

function Breadcrumbs() {
  const { pathname, projectId, deploymentId, dep } = useScope();
  const [projectName, setProjectName] = useState("");
  const pid = projectId ?? dep?.project_id;
  useEffect(() => {
    setProjectName("");
    if (pid) api.project(pid).then((p) => setProjectName(p.name)).catch(() => {});
  }, [pid]);

  const crumbs: { label: string; to?: string; mono?: boolean }[] = [];
  if (pathname === "/") crumbs.push({ label: "Overview" });
  else {
    const sec = SECTION.find(([re]) => re.test(pathname));
    if (pid) {
      crumbs.push({ label: "Projects", to: "/projects" });
      crumbs.push({ label: projectName || "…", to: deploymentId ? `/projects/${pid}` : undefined });
      if (deploymentId)
        crumbs.push({ label: dep?.commit_sha.slice(0, 7) ?? deploymentId.slice(0, 7), mono: true });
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
          {c.to ? (
            <Link to={c.to} className={cn("truncate text-muted-foreground transition-colors hover:text-foreground", c.mono && "font-mono")}>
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

function useGoKeys() {
  const nav = useNavigate();
  useEffect(() => {
    let armed = false;
    let timer = 0;
    const onKey = (e: KeyboardEvent) => {
      // SAFETY: keyboard event targets are elements or the document.
      const el = e.target as HTMLElement | null;
      const typing =
        !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector("[role=dialog]")) return;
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

export default function Layout({ me, children }: { me: Me; children: React.ReactNode }) {
  const [unread, setUnread] = useState(0);
  const [menu, setMenu] = useState(false);
  const { pathname, search } = useLocation();
  const nav = useNavigate();
  useGoKeys();
  useEffect(() => {
    const poll = () =>
      api
        .notifications()
        .then((r) => setUnread(r.unread))
        .catch(() => {});
    poll();
    const t = setInterval(poll, 30_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => setMenu(false), [pathname, search]);

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-[248px] shrink-0 flex-col border-r border-border bg-background lg:flex">
        <Rail me={me} unread={unread} />
      </aside>

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-40 flex h-14 items-center justify-between gap-3 border-b border-border bg-background/85 px-4 backdrop-blur-md lg:hidden">
          <Link to="/" aria-label="Runway overview" className="text-[17px]">
            <Wordmark />
          </Link>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => window.dispatchEvent(new Event("runway:palette"))}
              className="rounded-[7px] p-2 text-muted-foreground transition-colors hover:bg-raised hover:text-foreground"
              aria-label="Find"
            >
              <Search className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setMenu((m) => !m)}
              className="rounded-[7px] p-2 text-muted-foreground transition-colors hover:bg-raised hover:text-foreground"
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
            <div
              className="fixed inset-0 z-40 bg-[#0f131a]/55 backdrop-blur-[2px] lg:hidden"
              onClick={() => setMenu(false)}
            />
            <aside className="page-enter fixed inset-y-0 left-0 z-50 flex w-[272px] max-w-[85vw] flex-col border-r border-border bg-background shadow-float lg:hidden">
              <Rail me={me} unread={unread} />
            </aside>
          </>
        )}

        <div className="sticky top-0 z-30 hidden h-12 items-center justify-between gap-4 border-b border-border bg-background/85 px-8 backdrop-blur-md lg:flex">
          <Breadcrumbs />
          <a
            href="https://github.com/Dvorinka/runway/tree/main/docs"
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-7 items-center gap-1 rounded-[7px] px-2 text-[12.5px] text-muted-foreground transition-colors hover:text-foreground"
          >
            Docs <ArrowUpRight className="h-3.5 w-3.5" />
          </a>
        </div>
        <main className="min-w-0">{children}</main>
      </div>
      <CommandPalette />
      <Shortcuts />
    </div>
  );
}
