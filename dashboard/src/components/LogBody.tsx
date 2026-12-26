// The lines of a deployment's log. Memoised: a build can print thousands
// of lines and the page around it re-renders every second while it runs.
import { Ansi, stripAnsi } from "@/lib/ansi";
import { isErrorLine, logStream, logText, logTime, type LogSection } from "@/lib/log";
import { cn } from "@/lib/utils";
import { ChevronRight } from "@/components/icons";
import { memo } from "react";

const STEP_TITLE: Record<string, string> = {
  prepare: "Build",
  deploy: "Deploy",
  finalize: "Finalize",
  live: "Live",
};
const stepTitle = (step: string) => STEP_TITLE[step] ?? step.charAt(0).toUpperCase() + step.slice(1);

/** Build lines carry seconds into the run, runtime lines the clock. */
function stamp(l: string, from: number | null): string {
  const t = Date.parse(logTime(l));
  if (Number.isNaN(t)) return "";
  if (from === null) return new Date(t).toLocaleTimeString(undefined, { hour12: false });
  const s = Math.max(0, (t - from) / 1000);
  return s < 100 ? `${s.toFixed(1)}s` : `${Math.floor(s / 60)}m ${String(Math.floor(s % 60)).padStart(2, "0")}s`;
}

function Row({ l, from, wrap, indent, errRef }: { l: string; from: number | null; wrap: boolean; indent?: boolean; errRef?: React.Ref<HTMLDivElement> }) {
  return (
    <div
      ref={errRef}
      data-t={Date.parse(logTime(l)) || undefined}
      className={cn(
        "log-row flex gap-3 px-4",
        wrap ? "whitespace-pre-wrap [overflow-wrap:anywhere]" : "w-max min-w-full whitespace-pre",
        indent && "sm:pl-9",
        isErrorLine(l) && "bg-stop/8 text-stop",
      )}
    >
      <span className="w-14 shrink-0 select-none text-right text-[12px] text-faint">{stamp(l, from)}</span>
      <span className="min-w-0 flex-1">
        <Ansi text={logText(l)} />
      </span>
    </div>
  );
}

export const LogBody = memo(function LogBody({
  tab,
  sections,
  runtimeLines,
  filter,
  wrap,
  from,
  stepOpen,
  allOpen,
  onToggleStep,
  errRef,
}: {
  tab: "build" | "runtime";
  sections: LogSection[];
  runtimeLines: string[];
  filter: string;
  wrap: boolean;
  /** When the run started, in ms. */
  from: number;
  stepOpen: Record<number, boolean>;
  /** Open what the reader has not closed by hand. */
  allOpen: boolean;
  onToggleStep: (i: number, open: boolean) => void;
  errRef: React.Ref<HTMLDivElement>;
}) {
  const origin = tab === "build" ? from : null;
  const q = filter.toLowerCase();
  const match = (l: string) => logStream(l) !== "step" && (!q || stripAnsi(logText(l)).toLowerCase().includes(q));
  if (q || tab === "runtime") {
    const lines = (tab === "runtime" ? runtimeLines : sections.flatMap((s) => s.lines)).filter(match);
    if (lines.length === 0) return <p className="px-4 font-sans text-[13.5px] text-muted-foreground">No lines match.</p>;
    const err = lines.findIndex(isErrorLine);
    return lines.map((l, i) => <Row key={i} l={l} from={origin} wrap={wrap} errRef={i === err ? errRef : undefined} />);
  }
  const errAt = sections.findIndex((s) => s.lines.some(isErrorLine));
  return sections.map((s, si) => {
    const open = stepOpen[si] ?? (allOpen || si === sections.length - 1);
    const err = si === errAt ? s.lines.findIndex(isErrorLine) : -1;
    return (
      <div key={si}>
        {s.step !== null && (
          <button
            type="button"
            onClick={() => onToggleStep(si, !open)}
            aria-expanded={open}
            className="mt-1 flex w-full items-center gap-2 px-4 py-1.5 text-left font-sans transition-colors hover:bg-raised"
          >
            <ChevronRight className={cn("h-3.5 w-3.5 text-muted-foreground transition-transform", open && "rotate-90")} />
            <span className="text-[13.5px] font-semibold">{stepTitle(s.step)}</span>
            <span className="text-[12.5px] text-muted-foreground">
              {s.lines.length === 0 ? "No output" : `${s.lines.length} line${s.lines.length === 1 ? "" : "s"}`}
            </span>
          </button>
        )}
        {(open || s.step === null) &&
          s.lines.map((l, i) => <Row key={i} l={l} from={origin} wrap={wrap} indent={s.step !== null} errRef={i === err ? errRef : undefined} />)}
      </div>
    );
  });
});
