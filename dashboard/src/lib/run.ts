// The times of one deployment's stages, read from the step markers in its
// log. Pure, so the chart only draws what is here.
import type { Deployment } from "./api.ts";

export type StageKey = "queued" | "prepare" | "deploy" | "finalize";
export interface Span {
  key: StageKey;
  start: number;
  end: number;
}
export type Marks = Partial<Record<string, string>>;

const ORDER: StageKey[] = ["queued", "prepare", "deploy", "finalize"];
const ms = (iso?: string | null) => (iso ? new Date(iso).getTime() : NaN);

/** When each reached stage started and ended. Null when the log has no
 *  markers, so there is nothing to draw to scale. */
export function stageSpans(dep: Deployment, marks: Marks, now: number): Span[] | null {
  const end = dep.concluded_at ? ms(dep.concluded_at) : now;
  const starts = [ms(dep.created_at), ms(marks.prepare), ms(marks.deploy), ms(marks.finalize)];
  const live = ms(marks.live);
  if (Number.isNaN(starts[1]) && (dep.conclusion || dep.status === "fail")) return null;
  const spans: Span[] = [];
  ORDER.forEach((key, i) => {
    if (Number.isNaN(starts[i])) return;
    const next = starts.slice(i + 1).find((v) => !Number.isNaN(v)) ?? (Number.isNaN(live) ? end : live);
    spans.push({ key, start: starts[i], end: Math.max(starts[i], next) });
  });
  return spans;
}

export interface Segment {
  key: StageKey;
  /** Where it is drawn, in px. */
  x: number;
  w: number;
  /** The times at its two ends. Null for a stage that was not reached. */
  start: number | null;
  end: number | null;
  /** How much of it is behind us, 0 to 1. */
  done: number;
}

/** The four stages side by side across `width`, longer ones wider, none
 *  narrower than `min` so its name fits. The last stage of a running
 *  deployment is as long as the project's usual time says it will be. */
export function layoutStages(
  spans: Span[],
  width: number,
  { min, running, typical }: { min: number; running: boolean; typical: number | null },
): Segment[] {
  const last = spans[spans.length - 1];
  const parts = ORDER.map((key) => {
    const s = spans.find((v) => v.key === key);
    if (!s) return { key, start: null, end: null, done: 0, weight: 0 };
    const took = s.end - s.start;
    const left = running && s === last && typical ? spans[0].start + typical - s.end : 0;
    const whole = took + Math.max(0, left);
    return { key, start: s.start, end: s.start + whole, done: whole ? took / whole : 1, weight: whole };
  });
  // A long wait in the queue must not flatten the work that follows.
  const work = parts.slice(1).reduce((n, v) => n + v.weight, 0);
  if (work > 0) parts[0].weight = Math.min(parts[0].weight, work * 0.2);
  const sum = parts.reduce((n, v) => n + v.weight, 0) || 1;
  const spare = Math.max(0, width - min * parts.length);
  let x = 0;
  return parts.map(({ weight, ...v }) => {
    const w = Math.min(min, width / parts.length) + (spare * weight) / sum;
    x += w;
    return { ...v, x: x - w, w };
  });
}

/** Where a moment is on that layout, and the moment at a place on it. */
export function timeToX(segs: Segment[], t: number): number {
  const s = segs.filter((v) => v.start !== null && v.start <= t).pop() ?? segs.find((v) => v.start !== null) ?? segs[0];
  if (s.start === null || s.end === null) return s.x;
  return s.x + s.w * Math.min(1, Math.max(0, (t - s.start) / (s.end - s.start || 1)));
}
export function xToTime(segs: Segment[], x: number): number {
  const reached = segs.filter((v) => v.start !== null);
  const s = reached.filter((v) => v.x <= x).pop() ?? reached[0];
  return s.start! + (s.end! - s.start!) * Math.min(1, Math.max(0, (x - s.x) / s.w));
}

/** The usual duration of a project's deployments to the same environment,
 *  in ms: the median of recent good ones. Null below three. */
export function typicalMs(deployments: Deployment[], dep: Deployment): number | null {
  const took = deployments
    .filter(
      (d) =>
        d.id !== dep.id &&
        d.project_id === dep.project_id &&
        d.environment_id === dep.environment_id &&
        d.conclusion === "succeeded" &&
        d.concluded_at,
    )
    .slice(0, 20)
    .map((d) => ms(d.concluded_at) - ms(d.created_at))
    .sort((a, b) => a - b);
  return took.length < 3 ? null : took[Math.floor(took.length / 2)];
}

/** Hidden action prefix for a StageTrack button; the visible stage label
 *  and duration follow it, so the content-derived accessible name keeps both. */
export function stageLogPrefix(stageLabel: string): string {
  return `Show ${stageLabel} logs: `;
}

/** "8s", "1m 5s", "2h 10m". */
export function clock(seconds: number): string {
  if (seconds > 0 && seconds < 1) return "<1s";
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h) return m ? `${h}h ${m}m` : `${h}h`;
  return m ? (s % 60 ? `${m}m ${s % 60}s` : `${m}m`) : `${s}s`;
}
