import { api } from "@/lib/api";
import { RunwayMark } from "@/components/brand";
import { Chip } from "@/components/SettingsShell";
import { Button, Card, Skeleton } from "@/components/ui";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

type Preview = {
  team_name: string;
  email: string;
  role: string;
  inviter: string | null;
  expires_at: string;
  expired: boolean;
  yours: boolean;
};

export default function InvitePage() {
  const { id } = useParams<{ id: string }>();
  const nav = useNavigate();
  const [preview, setPreview] = useState<Preview | null | undefined>(undefined);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!id) return;
    api.invitePreview(id).then(setPreview).catch(() => setPreview(null));
  }, [id]);

  async function accept() {
    if (!id) return;
    setBusy(true);
    setError("");
    try {
      const r = await api.acceptInvite(id);
      nav(`/teams/${r.team_id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "failed");
      setBusy(false);
    }
  }

  return (
    <div className="page-enter mx-auto max-w-md px-4 pt-16 sm:pt-24">
      <Card className="overflow-hidden rounded-panel">
        <div className="asphalt flex items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2.5 text-[#e9edf2]">
            <RunwayMark className="h-6 w-6" />
            <span className="text-[14px] font-semibold">Team invitation</span>
          </div>
          {preview && (
            <Chip tone={preview.role === "owner" ? "intent" : preview.role === "admin" ? "go" : "off"}>
              {preview.role}
            </Chip>
          )}
        </div>
        <div className="p-6 text-center">
          {preview === undefined && <Skeleton className="mx-auto h-28 w-full" />}
          {preview === null && (
            <>
              <h1 className="title-condensed mb-2 text-[22px]">Invite unavailable</h1>
              <p className="text-[13.5px] text-muted-foreground">
                This invite was revoked, already used, or never existed. Ask the team for a new link.
              </p>
            </>
          )}
          {preview && (
            <>
              <h1 className="title-condensed mb-2 text-[24px]">Join {preview.team_name}</h1>
              <p className="mb-5 text-[13.5px] text-muted-foreground">
                {preview.inviter ? `${preview.inviter} invited you` : "You have been invited"} to join as{" "}
                <span className="font-medium text-foreground">{preview.role}</span>. This invite is bound to{" "}
                <span className="font-mono text-[12.5px] text-foreground">{preview.email}</span>.
              </p>
              {preview.expired && (
                <p className="mb-4 rounded-control border border-stop/40 bg-stop/10 px-3 py-2 text-[12.5px] text-stop">
                  This invite has expired. Ask the team for a new link.
                </p>
              )}
              {!preview.expired && !preview.yours && (
                <p className="mb-4 rounded-control border border-hold/40 bg-hold/10 px-3 py-2 text-[12.5px] text-hold">
                  You are signed in with a different email, so this invite cannot be accepted on this account.
                </p>
              )}
              {error && <p className="mb-4 text-[12.5px] text-stop">{error}</p>}
              <Button
                variant="brand"
                onClick={accept}
                disabled={busy || preview.expired || !preview.yours}
                className="w-full"
              >
                {busy ? "Joining…" : "Accept invite"}
              </Button>
            </>
          )}
        </div>
      </Card>
    </div>
  );
}
