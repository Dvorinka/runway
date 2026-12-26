import { api, projectEventsStream, type Deployment, type Project } from "@/lib/api";
import { EmptyState, Segmented, Skeleton, isFailed } from "@/components/ui";
import { DeploymentList, DeploymentRow } from "@/components/DeploymentRow";
import { DeployButton } from "@/components/DeployButton";
import { Preflight } from "@/components/Preflight";
import { groupByDay } from "@/lib/utils";
import { Rocket } from "@/components/icons";
import { Upload } from "@/components/icons-extra";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Err } from "./shared";

export { Preflight };

type Filter = "all" | "production" | "preview" | "failed";

export function Deployments({ id, project }: { id: string; project: Project }) {
  const nav = useNavigate();
  const [deployments, setDeployments] = useState<Deployment[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const load = () =>
      api.deployments(id).then((r) => setDeployments(r.deployments)).catch((e) => setError(e.message));
    load();
    const es = projectEventsStream(id);
    es.onmessage = () => load();
    return () => es.close();
  }, [id]);

  async function drop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    const files = [...(e.dataTransfer?.files ?? [])];
    if (files.length === 0 || uploading) return;
    setError("");
    setUploading(true);
    try {
      const single = files[0];
      let blob: Blob;
      if (files.length === 1 && single.name.endsWith(".tar.gz")) {
        blob = single;
      } else {
        const { filesToTarGz } = await import("@/lib/tarball");
        blob = await filesToTarGz(files);
      }
      const d = await api.uploadDeploy(id, blob);
      nav(`/deployments/${d.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "upload failed");
      setUploading(false);
    }
  }

  const groups = useMemo(() => {
    const list = (deployments ?? []).filter((d) =>
      filter === "production"
        ? d.environment_id === "prod"
        : filter === "preview"
          ? d.environment_id !== "prod"
          : filter === "failed"
            ? isFailed(d)
            : true,
    );
    return groupByDay(list);
  }, [deployments, filter]);

  return (
    <div
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        // SAFETY: relatedTarget on a DOM drag event is a Node or null.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={drop}
      className="relative space-y-5"
    >
      {dragging && (
        <div className="pointer-events-none absolute -inset-3 z-10 flex items-center justify-center rounded-panel border-2 border-dashed border-brand bg-background/85 backdrop-blur-sm">
          <div className="text-center">
            <Upload className="mx-auto mb-2 h-6 w-6 text-brand-ink" />
            <p className="text-[15px] font-semibold">Drop to deploy</p>
            <p className="mt-1 text-[13px] text-muted-foreground">Files, a folder, or a .tar.gz</p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label="Filter deployments"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All" },
            { value: "production", label: "Production" },
            { value: "preview", label: "Preview" },
            { value: "failed", label: "Failed" },
          ]}
        />
        <DeployButton project={project} size="sm" />
      </div>

      <div className="flex items-center gap-3 rounded-card border border-dashed border-rule-strong px-4 py-3 text-[13px] text-muted-foreground">
        <Upload className="h-4 w-4 shrink-0" />
        <p className="min-w-0">
          {uploading ? (
            "Packing and uploading…"
          ) : (
            <>
              Drop files anywhere here to deploy, or run{" "}
              <code className="rounded-chip bg-accent px-1.5 py-0.5 font-mono text-[12px] text-foreground">runway deploy</code>{" "}
              from a linked directory.
            </>
          )}
        </p>
      </div>

      <Err msg={error} />

      {deployments === null ? (
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[60px]" />
          ))}
        </div>
      ) : deployments.length === 0 ? (
        <EmptyState icon={Rocket} title="No deployments yet" hint="Deploy, or drop a folder on this page." />
      ) : groups.length === 0 ? (
        <p className="py-10 text-center text-[13.5px] text-muted-foreground">Nothing matches this filter.</p>
      ) : (
        groups.map((g) => (
          <section key={g.day} aria-label={g.day}>
            <h3 className="mb-2 text-[12.5px] font-medium text-muted-foreground">{g.day}</h3>
            <DeploymentList>
              {g.items.map((d) => (
                <DeploymentRow key={d.id} d={d} />
              ))}
            </DeploymentList>
          </section>
        ))
      )}
    </div>
  );
}
