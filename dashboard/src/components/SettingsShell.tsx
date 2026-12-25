// Shared frame for every settings page: a sticky section index that
// follows the scroll, pills on narrow screens, one content column.
import { cn, scrollIntoViewRespectingMotion } from "@/lib/utils";
import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";

type Icon = React.ComponentType<{ className?: string }>;

export type SettingsGroup = {
  id: string;
  title: string;
  icon: Icon;
  /** One line under the group heading. */
  hint?: React.ReactNode;
  /** Index label shown above this group, e.g. "Instance". */
  section?: string;
  danger?: boolean;
  /** The body brings its own heading (a single card with SectionHead). */
  bare?: boolean;
  body: React.ReactNode;
};

const anchor = (prefix: string, id: string) => `${prefix}-${id}`;

function useSpy(ids: string[]) {
  const [active, setActive] = useState(ids[0] ?? "");
  const key = ids.join(",");
  useEffect(() => {
    const els = key
      .split(",")
      .map((id) => document.getElementById(id))
      .filter((e): e is HTMLElement => !!e);
    if (els.length === 0) return;
    // Pages scroll inside the panel on desktop and on the document on phones.
    let scroller: HTMLElement = document.documentElement;
    for (let p = els[0].parentElement; p; p = p.parentElement) {
      const o = getComputedStyle(p).overflowY;
      if (o === "auto" || o === "scroll") {
        scroller = p;
        break;
      }
    }
    const seen = new Map<string, boolean>();
    const pick = () => {
      // Short closing sections never reach the band; at the bottom, the last one is current.
      if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 4) {
        setActive(els[els.length - 1].id);
        return;
      }
      const first = els.find((el) => seen.get(el.id));
      if (first) setActive(first.id);
    };
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set(e.target.id, e.isIntersecting);
        pick();
      },
      // A band across the upper third: the section under the reader's eye.
      { rootMargin: "-12% 0px -62% 0px" },
    );
    els.forEach((el) => io.observe(el));
    const target: HTMLElement | Window = scroller === document.documentElement ? window : scroller;
    target.addEventListener("scroll", pick, { passive: true });
    return () => {
      io.disconnect();
      target.removeEventListener("scroll", pick);
    };
  }, [key]);
  return [active, setActive] as const;
}

export function SettingsShell({ groups, prefix = "s" }: { groups: SettingsGroup[]; prefix?: string }) {
  const ids = groups.map((g) => anchor(prefix, g.id));
  const [active, setActive] = useSpy(ids);
  const location = useLocation();
  useEffect(() => {
    if (!location.hash) return;
    const id = decodeURIComponent(location.hash.slice(1));
    if (!ids.includes(id)) return;
    const t = window.setTimeout(() => {
      setActive(id);
      scrollIntoViewRespectingMotion(document.getElementById(id), { block: "start" });
    }, 60);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.hash]);
  const go = (id: string) => {
    setActive(id);
    scrollIntoViewRespectingMotion(document.getElementById(id), { block: "start" });
  };

  return (
    <div className="xl:grid xl:grid-cols-[196px_minmax(0,1fr)] xl:gap-12">
      <nav aria-label="Settings sections" className="hidden xl:block">
        <ul className="sticky top-8 space-y-px">
          {groups.map((g) => {
            const id = anchor(prefix, g.id);
            const on = active === id;
            return (
              <li key={g.id}>
                {g.section && <div className="px-2.5 pb-1.5 pt-5 text-[12px] font-medium text-faint">{g.section}</div>}
                <button
                  type="button"
                  onClick={() => go(id)}
                  aria-current={on ? "location" : undefined}
                  className={cn(
                    "flex h-[32px] w-full items-center gap-2.5 rounded-[9px] px-2.5 text-left text-[13px] transition-[background-color,color,box-shadow] duration-150",
                    on
                      ? "bg-card font-medium text-foreground shadow-card"
                      : "text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground",
                    g.danger && !on && "hover:text-stop",
                  )}
                >
                  <g.icon
                    className={cn("h-[17px] w-[17px] shrink-0", on && (g.danger ? "[--ic-accent:var(--rw-stop)]" : "[--ic-accent:var(--rw-intent)]"))}
                  />
                  <span className="truncate">{g.title}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="min-w-0">
        <nav
          aria-label="Settings sections"
          className="sticky top-14 z-10 -mx-4 mb-6 overflow-x-auto bg-panel/90 px-4 py-2 backdrop-blur-md no-scrollbar sm:-mx-8 sm:px-8 lg:top-0 xl:hidden"
        >
          <ul className="flex w-max gap-1.5">
            {groups.map((g) => {
              const id = anchor(prefix, g.id);
              const on = active === id;
              return (
                <li key={g.id}>
                  <button
                    type="button"
                    onClick={() => go(id)}
                    aria-current={on ? "location" : undefined}
                    className={cn(
                      "flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[12.5px] transition-colors",
                      on ? "bg-primary font-medium text-primary-foreground" : "bg-foreground/[0.05] text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <g.icon className="h-3.5 w-3.5" />
                    {g.title}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="space-y-12">
          {groups.map((g) => {
            const id = anchor(prefix, g.id);
            return (
              <section key={g.id} id={id} className="scroll-mt-20 lg:scroll-mt-8" aria-labelledby={g.bare ? undefined : `${id}-h`}>
                {g.section && <div className="mb-4 h-px bg-border xl:hidden" aria-hidden />}
                {!g.bare && (
                  <header className="mb-4">
                    <h2 id={`${id}-h`} className={cn("text-[17px] font-semibold tracking-[-0.01em]", g.danger && "text-stop")}>
                      {g.title}
                    </h2>
                    {g.hint && <p className="mt-1 text-[13px] text-muted-foreground">{g.hint}</p>}
                  </header>
                )}
                <div className="space-y-4">{g.body}</div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** Small lit status chip used in settings headers. */
export function Chip({ tone, children }: { tone: "go" | "hold" | "stop" | "intent" | "off"; children: React.ReactNode }) {
  const dot = { go: "bg-go", hold: "bg-hold", stop: "bg-stop", intent: "bg-brand", off: "bg-faint" }[tone];
  return (
    <span className="inline-flex h-6 items-center gap-1.5 rounded-full bg-foreground/[0.05] px-2.5 text-[12px] font-medium text-foreground/85">
      <span className={cn("h-1.5 w-1.5 rounded-full", dot)} />
      {children}
    </span>
  );
}
