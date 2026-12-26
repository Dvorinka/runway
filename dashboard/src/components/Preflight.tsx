import { Check, ChevronRight } from "@/components/icons";
import { Link } from "react-router-dom";

/** What is left to set up on a project. Hidden once it is all done. */
export function Preflight({ done, ready }: { done: Record<"domain" | "env", boolean>; ready: boolean }) {
  const items = [
    { key: "domain" as const, label: "Add a custom domain", to: "?tab=domains" },
    { key: "env" as const, label: "Add environment variables", to: "?tab=environment" },
  ];
  if (!ready || items.every((i) => done[i.key])) return null;
  return (
    <section aria-label="Finish setup" className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13.5px]" data-testid="setup">
      <h2 className="font-medium">Finish setup</h2>
      {items.map((i) =>
        done[i.key] ? (
          <span key={i.key} className="inline-flex items-center gap-1.5 text-faint">
            <Check className="h-3.5 w-3.5 text-go" />
            {i.label}
          </span>
        ) : (
          <Link
            key={i.key}
            to={i.to}
            className="inline-flex items-center gap-1 text-muted-foreground transition-colors hover:text-foreground"
          >
            {i.label}
            <ChevronRight className="h-3.5 w-3.5" />
          </Link>
        ),
      )}
    </section>
  );
}
