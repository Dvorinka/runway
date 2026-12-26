import { api, type AuditEntry, type Team } from "@/lib/api";
import { AuditFeed, AUDIT_ACTIONS, actionLabel } from "@/components/AuditFeed";
import { Button, Card, ComboBox, EmptyState, PageHeader, Skeleton } from "@/components/ui";
import { ScrollText } from "@/components/icons";
import { Download } from "@/components/icons-extra";
import { useEffect, useRef, useState } from "react";

const PAGE = 50;

function csvCell(value: string | null | undefined): string {
  const s = value ?? "";
  if (/[",\n]/.test(s)) return `"${s.replaceAll('"', '""')}"`;
  return s;
}

function downloadBlob(text: string, name: string) {
  const blob = new Blob([text], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadCsv(entries: AuditEntry[]) {
  const header = ["created_at", "action", "username", "team_name", "project_name", "detail"];
  const lines = [
    header.join(","),
    ...entries.map((e) =>
      [
        e.created_at,
        e.action,
        e.username,
        e.team_name,
        e.project_name,
        e.detail,
      ]
        .map(csvCell)
        .join(","),
    ),
  ];
  downloadBlob(lines.join("\n"), "runway-activity.csv");
}

export default function ActivityPage() {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [teams, setTeams] = useState<Team[]>([]);
  const [teamId, setTeamId] = useState("");
  const [action, setAction] = useState("");
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const filterKey = `${teamId}\0${action}`;
  const filterRef = useRef(filterKey);
  filterRef.current = filterKey;

  useEffect(() => {
    api.teams().then((r) => setTeams(r.teams)).catch(() => {});
  }, []);

  useEffect(() => {
    let live = true;
    setEntries(null);
    setHasMore(false);
    setError("");
    api
      .audit({
        team_id: teamId || undefined,
        action: action || undefined,
        limit: PAGE,
      })
      .then((r) => {
        if (!live) return;
        setEntries(r.entries);
        setHasMore(r.has_more);
      })
      .catch((e) => {
        if (live) setError(e instanceof Error ? e.message : "failed");
      });
    return () => {
      live = false;
    };
  }, [teamId, action]);

  function earlier() {
    const last = entries?.[entries.length - 1];
    if (!last || loadingMore) return;
    const key = filterKey;
    setLoadingMore(true);
    api
      .audit({
        team_id: teamId || undefined,
        action: action || undefined,
        limit: PAGE,
        before_id: last.id,
        before_at: last.created_at,
      })
      .then((r) => {
        if (filterRef.current !== key) return;
        setEntries((cur) => {
          const seen = new Set((cur ?? []).map((e) => e.id));
          return [...(cur ?? []), ...r.entries.filter((e) => !seen.has(e.id))];
        });
        setHasMore(r.has_more);
      })
      .catch((e) => {
        if (filterRef.current === key) setError(e instanceof Error ? e.message : "failed");
      })
      .finally(() => {
        if (filterRef.current === key) setLoadingMore(false);
      });
  }

  function exportAll() {
    if (exporting) return;
    setExporting(true);
    api
      .auditExport({
        team_id: teamId || undefined,
        action: action || undefined,
      })
      .then((csv) => downloadBlob(csv, "runway-activity-full.csv"))
      .catch((e) => setError(e instanceof Error ? e.message : "export failed"))
      .finally(() => setExporting(false));
  }

  return (
    <div className="page-enter mx-auto max-w-[1100px] px-4 pb-16 pt-6 sm:px-8 sm:pt-8">
      <PageHeader
        title="Activity"
        description="Who changed what. Team admins see their teams, members see their own actions, and the instance admin sees every team."
        actions={
          entries && entries.length > 0 ? (
            <>
              <Button variant="outline" size="sm" onClick={() => downloadCsv(entries)}>
                <Download className="h-4 w-4" />
                Download CSV
              </Button>
              <Button variant="outline" size="sm" onClick={exportAll} disabled={exporting}>
                {exporting ? "Exporting…" : "Export all"}
              </Button>
            </>
          ) : undefined
        }
      />
      <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <ComboBox
          value={teamId}
          onChange={setTeamId}
          placeholder="All teams"
          searchPlaceholder="Filter teams…"
          options={[
            { value: "", label: "All teams" },
            ...teams.map((t) => ({ value: t.id, label: t.name, hint: t.role })),
          ]}
        />
        <ComboBox
          value={action}
          onChange={setAction}
          placeholder="All actions"
          searchPlaceholder="Filter actions…"
          options={[
            { value: "", label: "All actions" },
            ...AUDIT_ACTIONS.map((a) => ({ value: a, label: actionLabel(a), hint: a })),
          ]}
        />
      </div>
      {error && <p className="mb-4 text-sm text-destructive">{error}</p>}
      {entries === null && !error ? (
        <div className="grid grid-cols-1 gap-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-14" />
          ))}
        </div>
      ) : entries && entries.length === 0 ? (
        <EmptyState
          icon={ScrollText}
          title="No activity yet"
          hint="Deploys, invites, and team changes you are allowed to see show up here."
        />
      ) : (
        entries && (
          <Card className="px-5 pb-2">
            <AuditFeed entries={entries} />
            {hasMore && (
              <div className="-mx-5 mt-2 flex justify-center border-t border-border pb-1 pt-3">
                <Button variant="ghost" size="sm" onClick={earlier} disabled={loadingMore}>
                  {loadingMore ? "Loading…" : "Show earlier"}
                </Button>
              </div>
            )}
          </Card>
        )
      )}
    </div>
  );
}
