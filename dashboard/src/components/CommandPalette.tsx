import { api } from "@/lib/api";
import { useTowerData } from "@/lib/tower";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { Lamp } from "@/components/brand";
import { toast } from "@/components/Toast";
import { Avatar, Kbd, deployTone } from "@/components/ui";
import { Bell, BookOpen, Copy, FolderKanban, LayoutDashboard, Moon, PanelLeftClose, PieChart, Plus, Rocket, ScrollText, Search, Settings, Sun, Users } from "@/components/icons";
import { CornerDownLeft, ExternalLink, HardDrive } from "@/components/icons-extra";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

interface Item {
  id: string;
  label: string;
  hint?: string;
  icon: React.ReactNode;
  to?: string;
  run?: () => void;
}

const PAGES: Item[] = [
  { id: "nav:overview", label: "Overview", icon: <LayoutDashboard className="h-4 w-4" />, to: "/" },
  { id: "nav:projects", label: "Projects", icon: <FolderKanban className="h-4 w-4" />, to: "/projects" },
  { id: "nav:deployments", label: "Deployments", icon: <Rocket className="h-4 w-4" />, to: "/deployments" },
  { id: "nav:activity", label: "Activity", hint: "audit log", icon: <ScrollText className="h-4 w-4" />, to: "/activity" },
  { id: "nav:usage", label: "Usage", hint: "build minutes, bandwidth", icon: <PieChart className="h-4 w-4" />, to: "/usage" },
  { id: "nav:teams", label: "Teams", icon: <Users className="h-4 w-4" />, to: "/teams" },
  { id: "nav:notifications", label: "Notifications", icon: <Bell className="h-4 w-4" />, to: "/notifications" },
  { id: "nav:settings", label: "Settings", icon: <Settings className="h-4 w-4" />, to: "/settings" },
  { id: "nav:dependencies", label: "Airspace and dependencies", hint: "external services, latency", icon: <HardDrive className="h-4 w-4" />, to: "/settings#account-dependencies" },
  { id: "nav:docs", label: "Documentation", hint: "self-hosted guides", icon: <BookOpen className="h-4 w-4" />, to: "/docs" },
];

const PROJECT_TABS: [string, string][] = [
  ["Overview", "overview"],
  ["Deployments", "deployments"],
  ["Logs", "logs"],
  ["Analytics", "analytics"],
  ["Speed", "speed"],
  ["Domains", "domains"],
  ["Environment", "environment"],
  ["Redirects", "redirects"],
  ["Cron", "cron"],
  ["Services", "services"],
  ["Webhooks", "webhooks"],
  ["Settings", "settings"],
];

function fuzzy(q: string, s: string): boolean {
  const ql = q.toLowerCase();
  const sl = s.toLowerCase();
  let i = 0;
  for (const c of sl) if (c === ql[i]) i++;
  return i >= ql.length;
}

function Highlight({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const q = query.toLowerCase();
  let qi = 0;
  const out: React.ReactNode[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (qi < q.length && ch.toLowerCase() === q[qi]) {
      out.push(
        <mark key={i} className="bg-transparent font-semibold text-brand-ink">
          {ch}
        </mark>,
      );
      qi++;
    } else {
      out.push(ch);
    }
  }
  return <>{out}</>;
}

export function CommandPalette({ open, onClose, isAdmin = false }: { open: boolean; onClose: () => void; isAdmin?: boolean }) {
  const nav = useNavigate();
  const { pathname } = useLocation();
  const tower = useTowerData();
  const [, setTheme, resolved] = useTheme();
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSel(0);
    const t = setTimeout(() => inputRef.current?.focus(), 10);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const { scopedProject, groups, items } = useMemo(() => {
    const projects = tower.projects ?? [];
    const deployments = tower.deployments ?? [];
    const pages = isAdmin ? PAGES : PAGES.filter((i) => i.id !== "nav:dependencies");
    const match = (i: Item) =>
      !query || fuzzy(query, i.label) || (i.hint ? fuzzy(query, i.hint) : false);

    const scopedId = pathname.match(/^\/projects\/([^/]+)/)?.[1];
    const scopedProj = projects.find((p) => p.id === scopedId);
    const prodUrl = scopedProj?.primary_url ?? scopedProj?.url ?? null;

    const scopedActions: Item[] = scopedProj
      ? [
          {
            id: "scope:deploy",
            label: scopedProj.repo_provider === "upload" ? "Upload deployment" : "Deploy now",
            hint: scopedProj.repo_provider === "upload" ? "open upload" : scopedProj.repo_branch,
            icon: <Rocket className="h-4 w-4 text-brand-ink" />,
            run: () => {
              if (scopedProj.repo_provider === "upload") {
                nav(`/projects/${scopedProj.id}?tab=deployments`);
                return;
              }
              api
                .deploy(scopedProj.id)
                .then((d) => {
                  toast(`Deploying ${scopedProj.name}`, "intent");
                  tower.refresh();
                  nav(`/deployments/${d.id}`);
                })
                .catch((e) => toast(e instanceof Error ? e.message : "Deploy failed", "stop"));
            },
          },
          ...(prodUrl
            ? [
                {
                  id: "scope:open-prod",
                  label: "Open production site",
                  hint: prodUrl.replace(/^https?:\/\//, ""),
                  icon: <ExternalLink className="h-4 w-4" />,
                  run: () =>
                    window.open(
                      prodUrl.startsWith("http") ? prodUrl : `https://${prodUrl}`,
                      "_blank",
                      "noreferrer",
                    ),
                },
              ]
            : []),
          {
            id: "scope:copy-url",
            label: "Copy production URL",
            hint: prodUrl ? "copy" : "no URL",
            icon: <Copy className="h-4 w-4" />,
            run: () => {
              if (!prodUrl) return;
              navigator.clipboard
                .writeText(prodUrl.startsWith("http") ? prodUrl : `https://${prodUrl}`)
                .then(() => toast("Production URL copied", "go"))
                .catch(() => {});
            },
          },
          {
            id: "scope:copy-id",
            label: "Copy project ID",
            hint: "copy",
            icon: <Copy className="h-4 w-4" />,
            run: () => {
              navigator.clipboard
                .writeText(scopedProj.id)
                .then(() => toast("Project ID copied", "go"))
                .catch(() => {});
            },
          },
        ]
      : [];

    const scopedItems: Item[] = scopedProj
      ? [
          ...scopedActions,
          ...PROJECT_TABS.map(([label, tab]) => ({
            id: `scope:${tab}`,
            label,
            hint: scopedProj.name,
            icon: (
              <Avatar
                kind="project"
                id={scopedProj.id}
                name={scopedProj.name}
                hasAvatar={scopedProj.has_avatar}
                className="h-4 w-4 rounded-[4px] text-[8px]"
              />
            ),
            to: tab === "overview" ? `/projects/${scopedId}` : `/projects/${scopedId}?tab=${tab}`,
          })),
        ].filter(match)
      : [];

    const projectItems: Item[] = projects
      .filter((p) => p.id !== scopedId)
      .map((p) => {
        const d = tower.light.get(p.id);
        return {
          id: p.id,
          label: p.name,
          hint: p.repo_full_name,
          icon: (
            <span className="flex items-center gap-1.5">
              <Avatar
                kind="project"
                id={p.id}
                name={p.name}
                hasAvatar={p.has_avatar}
                className="h-4 w-4 rounded-[4px] text-[8px]"
              />
              {d && <Lamp tone={deployTone(d)} size={6} />}
            </span>
          ),
          to: `/projects/${p.id}`,
        };
      })
      .filter(match);

    const deploymentItems: Item[] = deployments
      .slice(0, 40)
      .map((d) => ({
        id: `dep:${d.id}`,
        label: `${d.project_name ?? "deployment"} ${d.commit_sha.slice(0, 7)}`,
        hint: d.environment_id === "prod" ? "production" : d.environment_id,
        icon: (
          <span className="flex h-4 w-4 items-center justify-center">
            <Lamp tone={deployTone(d)} size={7} />
          </span>
        ),
        to: `/deployments/${d.id}`,
      }))
      .filter((it) => !query || fuzzy(query, it.label) || fuzzy(query, it.id));

    const nextTheme = resolved === "dark" ? "light" : "dark";
    const actionItems: Item[] = [
      {
        id: "act:new",
        label: "New project",
        hint: "create",
        icon: <Plus className="h-4 w-4" />,
        to: "/projects?new=1",
      },
      {
        id: "act:theme",
        label: `Switch to ${nextTheme === "dark" ? "Night" : "Day"} theme`,
        hint: "appearance",
        icon: nextTheme === "dark" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />,
        run: () => {
          setTheme(nextTheme);
          toast(`Switched to ${nextTheme === "dark" ? "Night" : "Day"} theme`, "go");
        },
      },
      {
        id: "act:rail",
        label: "Toggle sidebar",
        hint: "[",
        icon: <PanelLeftClose className="h-4 w-4" />,
        run: () => window.dispatchEvent(new Event("runway:toggle-rail")),
      },
    ].filter(match);

    const pageItems = pages.filter(match);

    const grouped: [string, Item[]][] = [
      [scopedProj?.name ?? "", scopedItems],
      ["Projects", projectItems],
      ["Deployments", deploymentItems],
      ["Actions", actionItems],
      ["Pages", pageItems],
    ];
    return {
      scopedProject: scopedProj,
      groups: grouped,
      items: grouped.flatMap(([, list]) => list),
    };
  }, [tower, query, pathname, resolved, setTheme, nav, isAdmin]);

  if (!open) return null;

  const go = (it: Item) => {
    onClose();
    if (it.run) it.run();
    else if (it.to) nav(it.to);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-[#0f131a]/55 px-4 pt-[14vh] backdrop-blur-[2px]"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="pop-in w-full max-w-xl overflow-hidden rounded-panel bg-card shadow-float"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-border px-4">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded="true"
            aria-label="Jump to a project or page"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSel(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" && items.length) {
                e.preventDefault();
                setSel((s) => Math.min(s + 1, items.length - 1));
              } else if (e.key === "ArrowUp" && items.length) {
                e.preventDefault();
                setSel((s) => Math.max(s - 1, 0));
              } else if (e.key === "Enter" && items[sel]) {
                e.preventDefault();
                go(items[sel]);
              }
            }}
            placeholder="Find a project, deployment, or action"
            className="h-12 w-full bg-transparent text-[15px] placeholder:text-faint focus:outline-none"
          />
          <Kbd>esc</Kbd>
        </div>
        <div role="listbox" className="max-h-[min(420px,55vh)] overflow-y-auto p-1.5">
          {items.length === 0 && (
            <p className="px-3 py-6 text-center text-xs text-muted-foreground">No matches</p>
          )}
          {groups.map(([group, groupItems]) => {
            if (groupItems.length === 0) return null;
            return (
              <div key={group || scopedProject?.id || "group"}>
                <div className="px-3 pb-1 pt-2.5 text-[11.5px] font-medium text-faint">
                  {group}
                </div>
                {groupItems.map((it) => {
                  const i = items.indexOf(it);
                  return (
                    <button
                      key={it.id}
                      role="option"
                      aria-selected={i === sel}
                      onMouseEnter={() => setSel(i)}
                      onClick={() => go(it)}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-[7px] px-3 py-2 text-left text-[13.5px]",
                        i === sel ? "bg-raised" : "",
                      )}
                    >
                      <span className={cn("text-muted-foreground", i === sel && "text-foreground")}>{it.icon}</span>
                      <span className="flex-1 truncate">
                        <Highlight text={it.label} query={query} />
                      </span>
                      {it.hint && (
                        <span className="truncate font-mono text-[11.5px] text-muted-foreground">{it.hint}</span>
                      )}
                      {i === sel && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-faint" />}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
        <div className="flex items-center gap-4 border-t border-border bg-raised/50 px-4 py-2 text-[11.5px] text-muted-foreground">
          <span className="flex items-center gap-1.5"><Kbd>↑</Kbd><Kbd>↓</Kbd> move</span>
          <span className="flex items-center gap-1.5"><Kbd>↵</Kbd> open</span>
          <span className="ml-auto flex items-center gap-1.5"><Kbd>?</Kbd> shortcuts</span>
        </div>
      </div>
    </div>
  );
}
