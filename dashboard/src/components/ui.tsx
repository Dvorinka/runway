// Product primitives (dashboard/DESIGN.md). Neutral surfaces, ink
// actions, a small lamp for state, orange for intent only.
import { cva, type VariantProps } from "class-variance-authority";
import { cn, envName, timeAgo } from "@/lib/utils";
import { api } from "@/lib/api";
import { Lamp, type Tone } from "@/components/brand";
import { toast } from "@/components/Toast";
import { livery } from "@/lib/livery";
import { AlertTriangle, ArrowUpRight, Check, ChevronsUpDown, Copy, MoreHorizontal, Search } from "@/components/icons";
import { Component, forwardRef, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

const buttonVariants = cva(
  "inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-control font-medium transition-[background-color,border-color,color,box-shadow,scale] duration-150 active:scale-[0.96] disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground hover:bg-primary/88",
        brand: "btn-intent",
        outline: "bg-card text-foreground shadow-card hover:bg-raised",
        ghost: "text-muted-foreground hover:bg-raised hover:text-foreground",
        destructive:
          "border border-stop/40 bg-stop/10 text-stop hover:border-stop/70 hover:bg-stop/16",
      },
      size: {
        default: "h-9 px-3.5 text-[13.5px]",
        sm: "h-8 px-3 text-[13px] [&_svg]:size-3.5",
        lg: "h-11 px-5 text-[15px]",
        icon: "h-8 w-8 [&_svg]:size-4",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export const Button = forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonVariants>
>(({ className, variant, size, ...props }, ref) => (
  <button ref={ref} className={cn(buttonVariants({ variant, size }), className)} {...props} />
));
Button.displayName = "Button";

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("surface rounded-card text-card-foreground", className)}
      {...props}
    />
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("skeleton rounded-card", className)} />;
}

// Route-level crash containment — a render throw shows an honest
// fallback inside the shell instead of a white page.
export class ErrorBoundary extends Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="mx-auto max-w-5xl p-4 sm:p-8">
        <Card className="p-8 text-center">
          <AlertTriangle className="mx-auto mb-3 h-6 w-6 text-hold" />
          <p className="font-medium">This page failed to render.</p>
          <p className="mx-auto mt-1 max-w-md font-mono text-xs text-muted-foreground">
            {this.state.error?.message}
          </p>
          <Button
            size="sm"
            variant="outline"
            className="mt-5"
            onClick={() => window.location.assign("/")}
          >
            Back to projects
          </Button>
        </Card>
      </div>
    );
  }
}

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    // Most forms name fields by placeholder; mirror it as the accessible
    // name unless the caller provides an explicit label.
    <input
      ref={ref}
      aria-label={props["aria-label"] ?? props.placeholder}
      className={cn(
        "flex h-9 w-full rounded-control border border-border bg-card px-3 text-[13.5px] text-foreground transition-[border-color,box-shadow]",
        "placeholder:text-faint hover:border-rule-strong",
        "focus:border-brand/70 focus:outline-none focus:ring-3 focus:ring-brand/15",
        "disabled:opacity-50",
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = "Input";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-chip border px-1.5 py-px text-[12px] font-medium leading-[18px]",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        secondary: "border-border bg-raised text-muted-foreground",
        brand: "border-intent-border bg-intent-soft text-brand-ink",
        success: "border-go/30 bg-go/10 text-go",
        warning: "border-hold/35 bg-hold/10 text-hold",
        destructive: "border-stop/30 bg-stop/10 text-stop",
        info: "border-taxi/30 bg-taxi/10 text-taxi",
        outline: "border-border text-foreground",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

export type BadgeVariant = NonNullable<VariantProps<typeof badgeVariants>["variant"]>;

export function Badge({
  className,
  variant,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

const RUNNING = ["pending", "prepare", "deploy", "finalize", "queued"];

export function isRunning(status: string, conclusion?: string | null) {
  return !conclusion && RUNNING.includes(status);
}

export function statusVariant(status: string, conclusion?: string | null) {
  if (conclusion === "succeeded") return "success" as const;
  if (conclusion === "failed" || status === "fail") return "destructive" as const;
  if (conclusion === "canceled" || conclusion === "skipped") return "secondary" as const;
  if (isRunning(status, conclusion)) return "brand" as const;
  return "secondary" as const;
}

/** Rows can carry `status='fail'` with a NULL conclusion — the transient
 *  write before the final `completed/failed` one that a crash never
 *  reached. Everywhere a "failed" test appears, these rows count too. */
export function isFailed(d: { status: string; conclusion?: string | null }) {
  return d.conclusion === "failed" || (!d.conclusion && d.status === "fail");
}

// Observed container states that mean "not serving". `removed` is left
// out — deliberate teardown keeps the succeeded badge.
const NOT_SERVING = ["crashed", "dead", "paused", "missing", "orphaned", "stopped", "unhealthy"];

// What each lifecycle word reads as. The prepare phase *is* the Build
// (CONTEXT.md), so it reads "Building".
const LABELS: Record<string, string> = {
  succeeded: "Ready",
  failed: "Failed",
  fail: "Failed",
  canceled: "Canceled",
  skipped: "Skipped",
  pending: "Queued",
  queued: "Queued",
  prepare: "Building",
  deploy: "Deploying",
  finalize: "Finalizing",
  completed: "Completed",
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

type StatusLike = {
  status: string;
  conclusion?: string | null;
  computed_status?: string | null;
  container_status?: string | null;
};

/** What the status should say once the deploy pipeline finished — the
 *  observed container state wins when it's anything but running. */
export function displayStatus(d: StatusLike): {
  label: string;
  variant: "success" | "destructive" | "warning" | "secondary" | "brand";
} {
  const c = d.computed_status;
  if (d.conclusion === "succeeded" && c && NOT_SERVING.includes(c)) {
    // Runway stopped this container itself (superseded, retired): it
    // worked, it just no longer serves. Not a warning.
    if (c === "stopped" && d.container_status === "stopped") return { label: "Inactive", variant: "secondary" };
    return { label: cap(c), variant: c === "crashed" || c === "dead" ? "destructive" : "warning" };
  }
  const key = d.conclusion ?? (d.status === "fail" ? "failed" : d.status);
  return { label: LABELS[key] ?? cap(key), variant: statusVariant(d.status, d.conclusion) };
}

/** The lamp a deployment shows. */
export function deployTone(d: StatusLike): Tone {
  const v = displayStatus(d).variant;
  if (v === "success") return "go";
  if (v === "destructive") return "stop";
  if (v === "warning") return "hold";
  if (v === "brand") return "intent";
  return "off";
}

export function StatusDot({
  status,
  conclusion,
  computed,
  className,
  size = 8,
}: {
  status: string;
  conclusion?: string | null;
  computed?: string | null;
  className?: string;
  size?: number;
}) {
  const d = { status, conclusion, computed_status: computed };
  const running = isRunning(status, conclusion);
  const tone: Tone =
    status === "active" || status === "running" ? "go" : deployTone(d);
  return (
    <Lamp
      tone={tone}
      pulse={running}
      size={size}
      className={className}
      label={running ? "In progress" : displayStatus(d).label}
    />
  );
}

/** Status word with its light — the one way a deployment's state is
 *  printed in rows and headers. */
export function StatusLabel({ d, className }: { d: StatusLike; className?: string }) {
  const s = displayStatus(d);
  const running = isRunning(d.status, d.conclusion);
  return (
    <span className={cn("inline-flex items-center gap-2 text-[13px] font-medium", className)}>
      <Lamp tone={deployTone(d)} pulse={running} size={7} />
      <span
        className={cn(
          s.variant === "success" && "text-foreground",
          s.variant === "destructive" && "text-stop",
          s.variant === "warning" && "text-hold",
          s.variant === "brand" && "text-brand-ink",
          s.variant === "secondary" && "text-muted-foreground",
        )}
      >
        {s.label}
      </span>
    </span>
  );
}

/** Entity avatar — `/api/avatars/{kind}/{id}` when set, initial else.
 *  Projects and teams are rounded squares, people are circles. */
export function Avatar({
  kind,
  id,
  name,
  hasAvatar,
  className,
}: {
  kind: "user" | "team" | "project";
  id: string | number;
  name: string;
  hasAvatar?: boolean;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [kind, id, hasAvatar]);
  const cls = cn(
    "flex h-7 w-7 shrink-0 select-none items-center justify-center overflow-hidden text-[11px] font-semibold uppercase",
    kind === "user" ? "rounded-full" : "rounded-[27%]",
    className,
  );
  if (hasAvatar && !failed) {
    return (
      <img
        src={`/api/avatars/${kind}/${id}`}
        alt=""
        onError={() => setFailed(true)}
        className={cn(cls, "object-cover outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10")}
      />
    );
  }
  if (kind === "project") {
    // Projects have a colour of their own; people and teams stay neutral.
    return (
      <div
        className={cn(cls, "text-white")}
        style={{ background: livery(id) }}
        aria-hidden
      >
        {name.charAt(0)}
      </div>
    );
  }
  return (
    <div className={cn(cls, "border border-border bg-raised text-muted-foreground")} aria-hidden>
      {name.charAt(0)}
    </div>
  );
}

/** Avatar preview + upload/remove controls. `onChanged` fires after a
 *  successful mutation so the caller can refetch. */
export function AvatarRow({
  kind,
  id,
  name,
  hasAvatar,
  onChanged,
  className,
}: {
  kind: "user" | "team" | "project";
  id: string | number;
  name: string;
  hasAvatar?: boolean;
  onChanged?: () => void;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const input = useRef<HTMLInputElement>(null);

  async function upload(f: File) {
    setBusy(true);
    setErr("");
    try {
      if (kind === "user") await api.setAvatar(f);
      else await api.setEntityAvatar(kind, id.toString(), f);
      onChanged?.();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "upload failed");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setErr("");
    try {
      if (kind === "user") await api.deleteAvatar();
      else await api.deleteEntityAvatar(kind, id.toString());
      onChanged?.();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={cn("mb-5 flex flex-wrap items-center gap-3", className)}>
      <Avatar kind={kind} id={id} name={name} hasAvatar={hasAvatar} className="h-12 w-12 text-sm" />
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) upload(f);
          e.target.value = "";
        }}
      />
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}>
        {hasAvatar ? "Change" : "Upload"} avatar
      </Button>
      {hasAvatar && (
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={remove}>
          Remove
        </Button>
      )}
      {err && <span className="text-xs text-stop">{err}</span>}
    </div>
  );
}

export interface ComboOption {
  value: string;
  label: string;
  hint?: string;
}

// Relative time with the absolute timestamp on hover.
export function TimeAgo({ at, className }: { at: string; className?: string }) {
  const d = new Date(at);
  return (
    <time
      dateTime={at}
      className={cn("tabular", className)}
      title={isNaN(d.getTime()) ? undefined : d.toLocaleString()}
    >
      {timeAgo(at)}
    </time>
  );
}

export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        "inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] border border-border bg-raised px-1 text-[10.5px] leading-none text-muted-foreground shadow-[inset_0_-1px_0_var(--rw-rule)]",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

/** Copy-to-clipboard icon button with a confirmed state. */
export function CopyButton({
  value,
  label = "Copy",
  className,
}: {
  value: string;
  label?: string;
  className?: string;
}) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        navigator.clipboard
          .writeText(value)
          .then(() => {
            setDone(true);
            toast("Copied to clipboard", "go");
            setTimeout(() => setDone(false), 1400);
          })
          .catch(() => {});
      }}
      className={cn(
        "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-raised hover:text-foreground",
        className,
      )}
    >
      {done ? <Check className="h-3.5 w-3.5 text-go" /> : <Copy className="h-3.5 w-3.5" />}
    </button>
  );
}

/** Segmented control: a small set of mutually exclusive views. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  className,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: React.ReactNode; title?: string }[];
  className?: string;
  label?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn("inline-flex h-9 items-center rounded-control bg-foreground/[0.055] p-[3px]", className)}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={cn(
            "inline-flex h-full items-center gap-1.5 rounded-[6px] px-2.5 text-[13px] font-medium transition-colors [&_svg]:size-3.5",
            value === o.value
              ? "bg-card text-foreground shadow-card"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** The one page frame: same width and padding on every screen. */
export function Page({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("page-enter mx-auto max-w-[1120px] px-4 pb-20 pt-6 sm:px-8 sm:pt-9", className)}>{children}</div>;
}

/** Page heading: title, at most one plain sentence, actions right. */
export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("mb-6 flex flex-wrap items-start justify-between gap-x-6 gap-y-3", className)}>
      <div className="min-w-0">
        <h1 className="page-title text-[24px] leading-8 text-balance">{title}</h1>
        {description && <p className="mt-1 max-w-[68ch] text-[14px] text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** Environment name. Production reads as ink, everything else is quiet. */
export function EnvChip({ env, className }: { env: string; className?: string }) {
  const prod = env === "prod" || env === "production";
  return (
    <span
      className={cn(
        "inline-flex h-[22px] items-center rounded-chip px-1.5 text-[12px] leading-none",
        prod ? "bg-foreground/[0.07] font-medium text-foreground" : "text-muted-foreground ring-1 ring-border ring-inset",
        className,
      )}
    >
      {envName(env)}
    </span>
  );
}

// Actions dropdown — a trigger button plus an anchored panel of items.
// Items render as menu rows; `danger` marks destructive entries.
export interface MenuItem {
  label: React.ReactNode;
  icon?: React.ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  hint?: string;
}

export function Menu({
  items,
  trigger,
  align = "end",
  title = "Actions",
}: {
  items: MenuItem[];
  trigger?: React.ReactNode;
  align?: "start" | "end";
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      // SAFETY: mousedown targets are DOM nodes.
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label={title}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded-control border border-border bg-card px-2 text-[13px] transition-colors hover:border-rule-strong hover:bg-raised"
      >
        {trigger ?? <MoreHorizontal className="h-4 w-4" />}
      </button>
      {open && (
        <div
          role="menu"
          className={cn(
            "pop-in absolute z-50 mt-1.5 min-w-52 overflow-hidden rounded-card bg-card p-1 shadow-float",
            align === "end" ? "right-0" : "left-0",
          )}
        >
          {items.map((item, i) => (
            <button
              key={i}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
              className={cn(
                "flex w-full items-center justify-between gap-3 rounded-[6px] px-2.5 py-1.5 text-left text-[13px] transition-colors hover:bg-raised disabled:opacity-45 [&_svg]:size-3.5",
                item.danger ? "text-stop" : "text-foreground",
              )}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                {item.icon && <span className="text-muted-foreground">{item.icon}</span>}
                <span className="truncate">{item.label}</span>
              </span>
              {item.hint && (
                <span className="shrink-0 font-mono text-[10.5px] text-faint">{item.hint}</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Searchable dropdown — replaces native <select> (whose popup ignores the
// theme and can't filter). Controlled via value/onChange with string
// values; map numbers/ids at the call site.
export function ComboBox({
  value,
  onChange,
  options,
  placeholder = "Select…",
  searchPlaceholder = "Search…",
  emptyText = "No matches",
  disabled,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  options: ComboOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const selected = options.find((o) => o.value === value);
  const q = query.trim().toLowerCase();
  const filtered = q
    ? options.filter((o) => `${o.label} ${o.hint ?? ""}`.toLowerCase().includes(q))
    : options;

  function close() {
    setOpen(false);
    setQuery("");
    setActive(0);
  }
  function pick(v: string) {
    onChange(v);
    close();
  }

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    const onDown = (e: MouseEvent) => {
      // SAFETY: mousedown targets are DOM nodes.
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function onTriggerKey(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (!open) setOpen(true);
      else if (filtered[active]) pick(filtered[active].value);
    } else if (e.key === "ArrowUp" && open && filtered.length) {
      e.preventDefault();
      setActive((a) => (a - 1 + filtered.length) % filtered.length);
    }
  }

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
        onKeyDown={onTriggerKey}
        className="flex h-9 w-full items-center justify-between gap-2 rounded-control border border-border bg-card px-3 text-[13.5px] transition-colors hover:border-rule-strong focus:border-brand/70 focus:outline-none focus:ring-3 focus:ring-brand/15 disabled:opacity-50"
      >
        <span className={cn("truncate", selected ? "text-foreground" : "text-faint")}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      </button>
      {open && (
        <div className="pop-in absolute z-50 mt-1.5 max-h-72 w-full min-w-56 overflow-hidden rounded-card bg-card shadow-float">
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" && filtered.length) {
                  e.preventDefault();
                  setActive((a) => (a + 1) % filtered.length);
                } else if (e.key === "ArrowUp" && filtered.length) {
                  e.preventDefault();
                  setActive((a) => (a - 1 + filtered.length) % filtered.length);
                } else if (e.key === "Enter" && filtered[active]) {
                  e.preventDefault();
                  pick(filtered[active].value);
                }
              }}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className="h-9 w-full bg-transparent text-[13px] text-foreground placeholder:text-faint focus:outline-none"
            />
          </div>
          <div role="listbox" className="max-h-56 overflow-y-auto p-1">
            {filtered.length === 0 && (
              <p className="px-2 py-4 text-center text-xs text-muted-foreground">{emptyText}</p>
            )}
            {filtered.map((o, i) => {
              const isSel = o.value === value;
              return (
                <button
                  key={o.value}
                  type="button"
                  role="option"
                  aria-selected={isSel}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(o.value)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[13px] transition-colors",
                    i === active && "bg-raised",
                    isSel ? "text-foreground" : "text-muted-foreground",
                  )}
                >
                  <Check
                    className={cn("h-3.5 w-3.5 shrink-0", isSel ? "text-brand-ink" : "text-transparent")}
                  />
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>
                  {o.hint && (
                    <span className="shrink-0 truncate font-mono text-[11px] text-faint">{o.hint}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/** Empty state: a title, one line of direction, and the action that
 *  fills it. */
export function EmptyState({
  icon: Icon,
  title,
  children,
  hint,
  className,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  children?: React.ReactNode;
  hint?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center rounded-panel border border-dashed border-rule-strong px-6 py-14 text-center",
        className,
      )}
    >
      <Icon className="mb-3 h-6 w-6 text-faint" />
      <p className="text-[15px] font-semibold">{title}</p>
      {hint && <p className="mt-1 max-w-sm text-[13.5px] text-muted-foreground">{hint}</p>}
      {children && <div className="mt-5 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}

// Settings card footer: a divided row — "Learn more" doc link left,
// status text + actions right. `doc` is the only honest part: omit it
// rather than link to docs that don't exist.
export function CardFooter({
  doc,
  docLabel,
  children,
}: {
  doc?: string;
  docLabel?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="-mx-5 -mb-5 mt-5 flex min-h-[52px] flex-wrap items-center justify-between gap-3 rounded-b-card border-t border-border bg-foreground/[0.02] px-5 py-2.5">
      {doc ? (
        doc.startsWith("http") ? (
          <a
            href={doc}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[12.5px] text-muted-foreground transition-colors hover:text-foreground"
          >
            {docLabel ?? "Learn more"}
            <ArrowUpRight className="h-3 w-3" />
          </a>
        ) : (
          <Link
            to={doc}
            className="inline-flex items-center gap-1 text-[12.5px] text-muted-foreground transition-colors hover:text-foreground"
          >
            {docLabel ?? "Learn more"}
            <ArrowUpRight className="h-3 w-3" />
          </Link>
        )
      ) : (
        <span />
      )}
      <div className="flex items-center gap-3">{children}</div>
    </div>
  );
}

/** Heading of a settings card: title, one line, optional control. */
export function SectionHead({
  title,
  children,
  action,
  danger,
}: {
  title: string;
  children?: React.ReactNode;
  /** Right-aligned control beside the title, e.g. a toggle or "Add". */
  action?: React.ReactNode;
  danger?: boolean;
}) {
  return (
    <div className="mb-4 flex items-start gap-4">
      <div className="min-w-0 flex-1">
        <h2 className={cn("text-[15px] font-semibold leading-6 tracking-[-0.01em]", danger && "text-stop")}>{title}</h2>
        {children && <div className="mt-0.5 max-w-[68ch] text-[13.5px] text-muted-foreground">{children}</div>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

/** On/off. The label comes from `label`, or from the element that labels it. */
export function Switch({
  checked,
  onChange,
  label,
  className,
  ...props
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onChange">) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={cn(
        "relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-60",
        checked ? "bg-go" : "bg-rule-strong",
        className,
      )}
      {...props}
    >
      <span className={cn("absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition-transform", checked && "translate-x-4")} />
    </button>
  );
}

/** A labelled form control with an optional hint below it. */
export function Field({
  label,
  hint,
  children,
  className,
}: {
  label: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-1.5 block text-[12.5px] font-medium text-foreground/80">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-[12px] text-faint">{hint}</span>}
    </label>
  );
}
