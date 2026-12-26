import type { AuditEntry } from "@/lib/api";
import { Avatar } from "@/components/ui";
import { cn, timeAgo } from "@/lib/utils";
import { KeyRound, Rocket, Users } from "@/components/icons";
import { Database, FolderX, Mail, UserCog, UserMinus } from "@/components/icons-extra";
import { Link } from "react-router-dom";

const ACTION_LABEL: Record<string, string> = {
  "deployment.create": "Started a deployment",
  "project.delete": "Deleted a project",
  "team.create": "Created a team",
  "team.delete": "Deleted a team",
  "member.role": "Changed a member role",
  "member.remove": "Removed a member",
  "invite.create": "Sent an invite",
  "invite.accept": "Accepted an invite",
  "storage.create": "Created storage",
  "storage.delete": "Deleted storage",
  "agent.write": "Agent changed state",
  "mcp.write": "Agent called a tool",
};

export function actionLabel(action: string): string {
  return ACTION_LABEL[action] ?? action;
}

export const AUDIT_ACTIONS = Object.keys(ACTION_LABEL);

type Icon = React.ComponentType<{ className?: string }>;

// Icon and tint per action family; destructive actions read red.
function look(action: string): [Icon, string] {
  if (action.startsWith("deployment.")) return [Rocket, "bg-intent-soft text-brand"];
  if (action === "project.delete" || action === "team.delete") return [FolderX, "bg-stop/10 text-stop"];
  if (action === "member.remove") return [UserMinus, "bg-stop/10 text-stop"];
  if (action === "member.role") return [UserCog, "bg-taxi/12 text-taxi"];
  if (action.startsWith("invite.")) return [Mail, "bg-taxi/12 text-taxi"];
  if (action.startsWith("storage.")) return [Database, "bg-foreground/[0.06] text-foreground/70"];
  if (action.startsWith("agent.") || action.startsWith("mcp.")) return [KeyRound, "bg-taxi/12 text-taxi"];
  return [Users, "bg-foreground/[0.06] text-foreground/70"];
}

function dayLabel(at: string) {
  const d = new Date(at);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(new Date()) - start(d)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
}

function Row({ e }: { e: AuditEntry }) {
  const [I, tint] = look(e.action);
  const href = e.resource_type === "deployment" && e.resource_id ? `/deployments/${e.resource_id}` : null;
  return (
    <li data-testid="audit-row" className="relative flex gap-3.5 py-3 pl-0.5">
      <span className={cn("relative z-[1] flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] ring-4 ring-card", tint)}>
        <I className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <div className="flex flex-wrap items-center gap-x-1.5 text-[13.5px] leading-[1.5]">
          <span className="inline-flex items-center gap-1.5 font-medium">
            {e.user_id !== null && <Avatar kind="user" id={e.user_id} name={e.username ?? "?"} className="h-[18px] w-[18px] text-[9px]" />}
            {e.username ?? "System"}
          </span>
          <span className="text-muted-foreground">
            {href ? (
              <Link to={href} className="underline-offset-2 transition-colors hover:text-foreground hover:underline">
                {actionLabel(e.action).toLowerCase()}
              </Link>
            ) : (
              actionLabel(e.action).toLowerCase()
            )}
          </span>
          {e.project_id && (
            <Link
              to={`/projects/${e.project_id}`}
              className="inline-flex items-center gap-1.5 rounded-[6px] bg-foreground/[0.05] py-px pl-1 pr-1.5 text-[12.5px] font-medium transition-colors hover:bg-foreground/[0.09]"
            >
              <Avatar kind="project" id={e.project_id} name={e.project_name || "?"} className="h-3.5 w-3.5 text-[7px]" />
              {e.project_name || e.project_id.slice(0, 7)}
            </Link>
          )}
        </div>
        <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2.5 text-[12px] text-faint">
          {e.team_id && e.team_name && (
            <Link to={`/teams/${e.team_id}`} className="transition-colors hover:text-foreground">
              {e.team_name}
            </Link>
          )}
          {e.detail && <span className="min-w-0 truncate">{e.detail}</span>}
          <code className="hidden font-mono text-[11px] sm:inline">{e.action}</code>
        </div>
      </div>
      <time dateTime={e.created_at} className="shrink-0 pt-1 text-[12px] text-faint tabular" title={new Date(e.created_at).toLocaleString()}>
        {timeAgo(e.created_at)}
      </time>
    </li>
  );
}

/** Audit entries as a timeline, one group per day. */
export function AuditFeed({ entries }: { entries: AuditEntry[] }) {
  const days: [string, AuditEntry[]][] = [];
  for (const e of entries) {
    const label = dayLabel(e.created_at);
    const last = days[days.length - 1];
    if (last && last[0] === label) last[1].push(e);
    else days.push([label, [e]]);
  }
  return (
    <div className="space-y-2">
      {days.map(([label, list]) => (
        <section key={label}>
          <h3 className="pb-1 pt-3 text-[12.5px] font-medium text-faint">{label}</h3>
          {/* The rule behind the icons is the day's timeline. */}
          <ul className="relative before:absolute before:bottom-5 before:left-[17px] before:top-5 before:w-px before:bg-border">
            {list.map((e) => (
              <Row key={e.id} e={e} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
