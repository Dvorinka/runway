import { api, type AppNotification } from "@/lib/api";
import { useTowerData } from "@/lib/tower";
import { toast } from "@/components/Toast";
import { Avatar, Button, EmptyState, PageHeader, Segmented, Skeleton, TimeAgo } from "@/components/ui";
import { cn } from "@/lib/utils";
import { Bell } from "@/components/icons";
import { CheckCheck, CircleCheck, CircleX, HeartCrack, Mail } from "@/components/icons-extra";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

type Kind = { icon: React.ComponentType<{ className?: string }>; tint: string };

// What each event looks like. Unknown types fall back to a plain bell.
const KIND: Record<string, Kind> = {
  "deployment.succeeded": { icon: CircleCheck, tint: "bg-go/12 text-go" },
  "deployment.failed": { icon: CircleX, tint: "bg-stop/12 text-stop" },
  "deployment.crashed": { icon: HeartCrack, tint: "bg-hold/15 text-hold" },
  invite: { icon: Mail, tint: "bg-taxi/12 text-taxi" },
};
const kindOf = (type: string): Kind => KIND[type] ?? (type.startsWith("invite") ? KIND.invite : { icon: Bell, tint: "bg-foreground/[0.06] text-muted-foreground" });

function dayLabel(at: string) {
  const d = new Date(at);
  const today = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(today) - start(d)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff < 7) return d.toLocaleDateString(undefined, { weekday: "long" });
  return d.toLocaleDateString(undefined, { month: "long", day: "numeric" });
}

function Row({ n, onOpen }: { n: AppNotification; onOpen: () => void }) {
  const k = kindOf(n.type);
  const body = (
    <div className={cn("group flex items-start gap-3.5 px-4 py-3.5 transition-colors sm:px-5", n.link && "hover:bg-foreground/[0.025]")}>
      <span className="relative mt-0.5 shrink-0">
        <span className={cn("flex h-9 w-9 items-center justify-center rounded-[10px]", k.tint)}>
          <k.icon className="h-[17px] w-[17px]" />
        </span>
        {n.project_id && (
          <Avatar
            kind="project"
            id={n.project_id}
            name={n.title.split(": ").pop() ?? "?"}
            className="absolute -bottom-1 -right-1 h-4 w-4 rounded-[4px] text-[8px] ring-2 ring-card"
          />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className={cn("text-[13.5px] leading-[1.45]", n.read ? "text-muted-foreground" : "font-medium text-foreground")}>{n.title}</div>
        {n.body && <div className="mt-0.5 truncate text-[12.5px] text-muted-foreground">{n.body}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-2.5 pt-0.5">
        <TimeAgo at={n.created_at} className="text-[12px] text-faint" />
        <span className={cn("h-2 w-2 rounded-full", n.read ? "bg-transparent" : "bg-brand")} aria-label={n.read ? undefined : "Unread"} />
      </div>
    </div>
  );
  return n.link ? (
    <Link to={n.link} onClick={onOpen} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}

export default function NotificationsPage() {
  const tower = useTowerData();
  const [items, setItems] = useState<AppNotification[] | null>(null);
  const [unread, setUnread] = useState(0);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<"all" | "unread">("all");

  const load = () =>
    api
      .notifications()
      .then((r) => {
        setItems(r.notifications);
        setUnread(r.unread);
        tower.setUnread(r.unread);
      })
      .catch((e) => setError(e.message));

  useEffect(() => {
    load();
  }, []);

  const open = (n: AppNotification) => {
    if (n.read) return;
    api.markRead(n.id).catch(() => {});
    setItems((cur) => cur?.map((x) => (x.id === n.id ? { ...x, read: true } : x)) ?? cur);
    const nextUnread = Math.max(0, unread - 1);
    setUnread(nextUnread);
    tower.setUnread(nextUnread);
  };

  const shown = (items ?? []).filter((n) => filter === "all" || !n.read);
  const days: [string, AppNotification[]][] = [];
  for (const n of shown) {
    const label = dayLabel(n.created_at);
    const last = days[days.length - 1];
    if (last && last[0] === label) last[1].push(n);
    else days.push([label, [n]]);
  }

  return (
    <div className="page-enter mx-auto max-w-[860px] px-4 pb-24 pt-6 sm:px-8 sm:pt-8">
      <PageHeader
        title="Notifications"
        description={unread > 0 ? `${unread} unread. Deploy results and alerts for every team you belong to.` : "Deploy results and alerts for every team you belong to."}
        actions={
          <>
            <Segmented
              label="Show"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: "All" },
                { value: "unread", label: unread ? `Unread ${unread}` : "Unread" },
              ]}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={unread === 0}
              onClick={() =>
                api.markAllRead().then(() => {
                  toast("All notifications marked read", "go");
                  return load();
                })
              }
            >
              <CheckCheck className="h-4 w-4" />
              Mark all read
            </Button>
          </>
        }
      />
      {error && <p className="mb-4 text-[13px] text-stop">{error}</p>}
      {items === null && (
        <div className="surface overflow-hidden rounded-panel">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex items-center gap-3.5 border-b border-border px-5 py-4 last:border-0">
              <Skeleton className="h-9 w-9 rounded-[10px]" />
              <Skeleton className="h-4 flex-1" />
            </div>
          ))}
        </div>
      )}
      {items && shown.length === 0 && (
        <EmptyState
          icon={Bell}
          title={filter === "unread" ? "All caught up" : "Nothing yet"}
          hint={filter === "unread" ? "Every notification has been read." : "Deploy results and alerts land here as they happen."}
        />
      )}
      <div className="space-y-6" data-testid="notifications">
        {days.map(([label, list]) => (
          <section key={label}>
            <h2 className="mb-2 px-1 text-[12.5px] font-medium text-faint">{label}</h2>
            <div className="surface divide-y divide-border overflow-hidden rounded-panel">
              {list.map((n) => (
                <Row key={n.id} n={n} onOpen={() => open(n)} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
