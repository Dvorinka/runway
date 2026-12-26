import { api } from "@/lib/api";
import { Ansi } from "@/lib/ansi";
import { cn } from "@/lib/utils";
import { Search } from "@/components/icons";
import { ArrowDown, Pause, Play } from "@/components/icons-extra";
import { useEffect, useRef, useState } from "react";

/** Merged build and runtime log across recent deployments, polled. */
export function ProjectLogs({ id }: { id: string }) {
  const [lines, setLines] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [paused, setPaused] = useState(false);
  const [following, setFollowing] = useState(true);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (paused) return;
    const pull = () =>
      document.visibilityState === "visible" &&
      api.projectLogs(id).then((t) => setLines(t.split("\n").filter(Boolean))).catch(() => {});
    pull();
    const t = setInterval(pull, 5000);
    return () => clearInterval(t);
  }, [id, paused]);

  useEffect(() => {
    if (following) ref.current?.scrollTo(0, ref.current.scrollHeight);
  }, [lines.length, following]);

  const q = filter.toLowerCase();
  const shown = q ? lines.filter((l) => l.toLowerCase().includes(q)) : lines;

  return (
    <section className="terminal relative flex h-[68vh] min-h-80 flex-col overflow-hidden rounded-panel" aria-label="Project logs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--t-rule)] px-3 py-2">
        <span className="flex items-center gap-2 text-[12.5px] text-[var(--t-muted)]">
          <span className={cn("lamp", paused ? "lamp-hold" : "lamp-go beacon")} style={{ width: 6, height: 6 }} />
          {paused ? "Paused" : "Live"}, build and runtime output from recent deployments
        </span>
        <div className="flex items-center gap-1">
          <label className="flex h-7 items-center gap-1.5 rounded-[6px] bg-white/[0.06] px-2">
            <Search className="h-3.5 w-3.5 text-[var(--t-muted)]" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter"
              aria-label="Filter log lines"
              className="w-24 bg-transparent text-[12.5px] text-white placeholder:text-[var(--t-muted)] focus:outline-none sm:w-40"
            />
          </label>
          <button
            onClick={() => setPaused(!paused)}
            aria-label={paused ? "Resume" : "Pause"}
            title={paused ? "Resume" : "Pause"}
            className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--t-muted)] transition-colors hover:bg-white/10 hover:text-white"
          >
            {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>
      <div
        ref={ref}
        onScroll={() => {
          const el = ref.current;
          if (el) setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight < 40);
        }}
        className="flex-1 overflow-auto px-4 py-3 font-mono text-[12.5px] leading-[1.65]"
      >
        {shown.length === 0 ? (
          <span className="text-[var(--t-muted)]">{lines.length ? "No lines match." : "No logs yet. Deploy something and its output lands here."}</span>
        ) : (
          shown.map((l, i) => {
            const [ts, dep, ...rest] = l.split("\t");
            return (
              <div key={i} className="flex gap-3">
                <span className="shrink-0 text-[var(--t-muted)]">{ts?.slice(11, 19)}</span>
                <span className="w-16 shrink-0 truncate text-[var(--t-muted)]">{dep}</span>
                <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
                  <Ansi text={rest.join("\t")} />
                </span>
              </div>
            );
          })
        )}
      </div>
      {!following && (
        <button
          onClick={() => setFollowing(true)}
          className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-[7px] bg-white/[0.12] px-2.5 py-1.5 text-[12px] font-medium text-white backdrop-blur hover:bg-white/[0.18]"
        >
          <ArrowDown className="h-3.5 w-3.5" /> Latest
        </button>
      )}
    </section>
  );
}
