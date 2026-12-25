import { api, type Project } from "@/lib/api";
import { useTowerData } from "@/lib/tower";
import { toast } from "@/components/Toast";
import { Button } from "@/components/ui";
import { Rocket } from "@/components/icons";
import { FolderUp } from "@/components/icons-extra";
import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

/** Deploy the production branch, or — for upload projects — pick a
 *  folder and ship it. Lands on the new deployment either way. */
export function DeployButton({ project, size = "default" }: { project: Project; size?: "default" | "sm" }) {
  const nav = useNavigate();
  const tower = useTowerData();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const upload = project.repo_provider === "upload";

  async function ship(files: File[]) {
    if (!files.length) return;
    setBusy(true);
    setError("");
    try {
      const single = files[0];
      let blob: Blob;
      if (files.length === 1 && single.name.endsWith(".tar.gz")) {
        blob = single;
      } else {
        const { filesToTarGz } = await import("@/lib/tarball");
        blob = await filesToTarGz(files);
      }
      const d = await api.uploadDeploy(project.id, blob);
      toast(`Deploying ${project.name}`, "intent");
      tower.refresh();
      nav(`/deployments/${d.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "upload failed");
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      {error && <span className="max-w-56 truncate text-[12.5px] text-stop" title={error}>{error}</span>}
      {upload && (
        <input
          ref={picker}
          type="file"
          multiple
          className="hidden"
          // Folder picking: React has no prop for it, the DOM does.
          {...{ webkitdirectory: "" }}
          onChange={(e) => {
            ship([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
      )}
      <Button
        variant="brand"
        size={size}
        disabled={busy}
        data-testid="deploy"
        onClick={() => {
          if (upload) {
            picker.current?.click();
            return;
          }
          setBusy(true);
          setError("");
          api
            .deploy(project.id)
            .then((d) => {
              toast(`Deploying ${project.name}`, "intent");
              tower.refresh();
              nav(`/deployments/${d.id}`);
            })
            .catch((e) => {
              setError(e.message);
              setBusy(false);
            });
        }}
      >
        {upload ? <FolderUp /> : <Rocket />}
        {busy ? (upload ? "Uploading…" : "Starting…") : upload ? "Upload folder" : "Deploy"}
      </Button>
    </span>
  );
}
