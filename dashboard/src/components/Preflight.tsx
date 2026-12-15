import { Lamp } from "@/components/brand";
import { cn } from "@/lib/utils";
import { Check } from "@/components/icons";
import { Link } from "react-router-dom";

/** First-run checklist. Hidden once every item is done. */
export function Preflight({ done, ready }: { done: Record<string, boolean>; ready: boolean }) {
  const items: { key: string; label: string; hint: string; to?: string }[] = [
    { key: "deploy", label: "First deployment", hint: "Deploy, or drop files on the Deployments tab." },
    { key: "live", label: "Production live", hint: "A Ready deployment serving traffic." },
    { key: "domain", label: "Custom domain", hint: "Point DNS at this instance.", to: "?tab=domains" },
    { key: "env", label: "Environment variable", hint: "Keep config out of the repo.", to: "?tab=environment" },
  ];
  const count = items.filter((i) => done[i.key]).length;
  if (!ready || count === items.length) return null;
  return (
    <section className="surface rounded-panel" aria-label="Preflight checklist">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h3 className="text-[14px] font-semibold">Preflight</h3>
        <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
          <span className="flex gap-1" aria-hidden>
            {items.map((i) => (
              <Lamp key={i.key} tone={done[i.key] ? "go" : "off"} size={7} />
            ))}
          </span>
          {count} of {items.length}
        </div>
      </div>
      <ul className="grid grid-cols-1 sm:grid-cols-2">
        {items.map((i) => {
          const ok = done[i.key];
          const body = (
            <>
              <span
                className={cn(
                  "mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border",
                  ok ? "border-transparent bg-go text-white" : "border-rule-strong",
                )}
              >
                {ok && <Check className="h-3 w-3" strokeWidth={3} />}
              </span>
              <span className="min-w-0">
                <span className={cn("block text-[13.5px] font-medium", ok && "text-muted-foreground line-through decoration-rule-strong")}>
                  {i.label}
                </span>
                {!ok && <span className="block text-[12.5px] text-muted-foreground">{i.hint}</span>}
              </span>
            </>
          );
          return (
            <li key={i.key} className="border-b border-border last:border-0 sm:[&:nth-child(odd)]:border-r sm:[&:nth-last-child(-n+2)]:border-b-0">
              {!ok && i.to ? (
                <Link to={i.to} className="flex gap-3 px-4 py-3 transition-colors hover:bg-accent">
                  {body}
                </Link>
              ) : (
                <div className="flex gap-3 px-4 py-3">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
