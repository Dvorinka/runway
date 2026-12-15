// Anchored panel for switchers and menus. Closes on outside press,
// Escape, and route change; focus returns to the trigger on Escape.
import { cn } from "@/lib/utils";
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";

export function Popover({
  trigger,
  children,
  label,
  side = "bottom",
  align = "start",
  className,
  panelClassName,
  testId,
}: {
  /** Receives `open` so the trigger can show its state. */
  trigger: (open: boolean) => React.ReactNode;
  children: (close: () => void) => React.ReactNode;
  label: string;
  side?: "bottom" | "top" | "right";
  align?: "start" | "end";
  className?: string;
  panelClassName?: string;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const { pathname, search } = useLocation();

  useEffect(() => setOpen(false), [pathname, search]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      // SAFETY: mousedown targets are DOM nodes.
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={root} className={cn("relative", className)}>
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-testid={testId}
        onClick={() => setOpen((o) => !o)}
        className="block w-full text-left"
      >
        {trigger(open)}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={label}
          className={cn(
            "pop-in absolute z-50 rounded-panel bg-card p-1.5 shadow-float",
            side === "bottom" && "top-full mt-1.5",
            side === "top" && "bottom-full mb-1.5 origin-bottom",
            side === "right" && "left-full top-0 ml-2",
            side !== "right" && (align === "start" ? "left-0" : "right-0"),
            panelClassName,
          )}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

/** One row in a popover: icon, label, optional hint on the right. */
export function PopoverItem({
  icon,
  children,
  hint,
  onClick,
  danger,
  active,
}: {
  icon?: React.ReactNode;
  children: React.ReactNode;
  hint?: React.ReactNode;
  onClick: () => void;
  danger?: boolean;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-[7px] text-left text-[13px] transition-colors [&_svg]:size-4 [&_svg]:shrink-0",
        danger ? "text-stop hover:bg-stop/10" : "text-foreground hover:bg-foreground/[0.05]",
        active && "bg-foreground/[0.05] font-medium",
      )}
    >
      {icon && <span className={cn("flex", danger ? "text-stop" : "text-muted-foreground")}>{icon}</span>}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint && <span className="shrink-0 text-[11.5px] text-faint">{hint}</span>}
    </button>
  );
}
