// Shared safety policy for untrusted deployment previews. SiteThumb and
// LivePreview both use this so URL parsing, same-host and mixed-content
// checks and iframe sandboxing stay in one place.

export interface DashboardOrigin {
  protocol: string;
  hostname: string;
}

export type FrameBlockCode = "invalid" | "same_host" | "mixed_content" | "scripts";

export type FrameDecision =
  | { ok: true; src: string; sandbox: string; openUrl: string }
  | { ok: false; code: FrameBlockCode; reason: string; openUrl: string | null };

/** Parse only absolute http(s) URLs; malformed input returns null. */
export function parseHttpUrl(raw?: string | null): URL | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!url.hostname) return null;
    return url;
  } catch {
    return null;
  }
}

function currentDashboard(): DashboardOrigin {
  if (typeof window === "undefined") return { protocol: "https:", hostname: "" };
  return { protocol: window.location.protocol, hostname: window.location.hostname };
}

export const UNTRUSTED_FRAME_SANDBOX = "";

/** Presets whose pages draw nothing until their own script runs. */
export const SCRIPT_DEPENDENT_PRESETS = ["vite", "angular"] as const;

export function presetNeedsScripts(preset?: string | null): boolean {
  const slug = (preset ?? "").trim().toLowerCase();
  return (SCRIPT_DEPENDENT_PRESETS as readonly string[]).includes(slug);
}

/** Combine explicit caller hints, project data and preview probe metadata. */
export function scriptsRequired(
  opts: { scripts?: boolean; preset?: string | null; probePreset?: string | null } = {},
): boolean {
  return (
    Boolean(opts.scripts) ||
    presetNeedsScripts(opts.preset) ||
    presetNeedsScripts(opts.probePreset)
  );
}

/** SiteThumb keeps its skeleton only while an actual probe is pending. */
export function siteThumbSkeleton(
  deploymentId: string | null | undefined,
  seen: boolean,
  probe: unknown,
  error: unknown,
): boolean {
  return Boolean(deploymentId) && (!seen || (probe === undefined && !error));
}

/** Room to clear the split's slanted left edge plus the page's own left
 *  gutter at the current scale. */
export function siteThumbPad(
  height: number,
  thumbWidth: number,
  pageWidth = 1280,
  pageGutter = 32,
): number {
  const run = Math.max(0, height) * 0.3424;
  if (thumbWidth <= 0) return Math.ceil(run);
  const scaleAtRun = Math.max(0, (thumbWidth - run) / Math.max(1, pageWidth));
  return Math.min(
    Math.ceil(thumbWidth),
    Math.ceil(run + pageGutter * scaleAtRun),
  );
}

export interface SiteThumbFallback {
  reason: string | null;
  status: number | null;
  contentType: string | null;
}

/** What to say when a SiteThumb cannot frame a site: the blocking reason
 *  (from the frame policy or the preview probe) plus status metadata. */
export function siteThumbFallback(
  decision: FrameDecision | null | undefined,
  probe:
    | { status?: number | null; content_type?: string | null; reason?: string | null }
    | null
    | undefined,
): SiteThumbFallback {
  const reason =
    decision && !decision.ok ? decision.reason : probe?.reason || null;
  const status = probe?.status ?? null;
  const contentType = probe?.content_type
    ? probe.content_type.split(";")[0]
    : null;
  return { reason, status, contentType };
}

/** Decide whether an untrusted site can be framed and with what sandbox.
 * Scripts are never allowed inside the frame: script-dependent sites get
 * a clear Open site fallback instead of allow-scripts + allow-same-origin. */
export function decideFrame(
  raw: string | null | undefined,
  opts: { scripts?: boolean; dashboard?: DashboardOrigin } = {},
): FrameDecision {
  const dashboard = opts.dashboard ?? currentDashboard();
  const url = parseHttpUrl(raw);
  if (!url) {
    return {
      ok: false,
      code: "invalid",
      reason: "The site address is invalid.",
      openUrl: null,
    };
  }
  const openUrl = url.href;
  if (
    dashboard.hostname &&
    url.hostname.toLowerCase() === dashboard.hostname.toLowerCase()
  ) {
    return {
      ok: false,
      code: "same_host",
      reason:
        "The deployment and dashboard share an address. Open the site directly.",
      openUrl,
    };
  }
  if (dashboard.protocol === "https:" && url.protocol === "http:") {
    return {
      ok: false,
      code: "mixed_content",
      reason:
        "This site uses HTTP. Open it directly, or configure HTTPS for deployment links.",
      openUrl,
    };
  }
  if (opts.scripts) {
    return {
      ok: false,
      code: "scripts",
      reason: "This site needs JavaScript to draw. Open it directly in a new tab.",
      openUrl,
    };
  }
  return { ok: true, src: url.href, sandbox: UNTRUSTED_FRAME_SANDBOX, openUrl };
}

/** Prefer the probed frame URL, but if the probe returned a malformed or
 * non-http address fall back to the deployment URL instead of crashing or
 * framing unsafe input. */
export function decideSiteFrame(
  probeUrl: string | null | undefined,
  fallbackUrl: string | null | undefined,
  opts: { scripts?: boolean; dashboard?: DashboardOrigin } = {},
): FrameDecision {
  if (probeUrl) {
    const probe = decideFrame(probeUrl, opts);
    if (probe.ok || probe.code !== "invalid") return probe;
  }
  return decideFrame(fallbackUrl, opts);
}
