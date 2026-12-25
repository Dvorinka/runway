import { CopyButton, EmptyState, PageHeader, Skeleton } from "@/components/ui";
import { BookOpen, Search } from "@/components/icons";
import { ExternalLink } from "@/components/icons-extra";
import { cn } from "@/lib/utils";
import { resolveDocHref, slugAnchor, slugFromPath, splitLlmsFull, type DocPageMeta } from "@/lib/docs";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";

interface DocPage extends DocPageMeta {
  body: string;
}

interface DocsIndexPayload {
  pages: DocPageMeta[];
}

interface InlineCtx {
  currentPath: string;
  knownPaths: Set<string>;
}

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function scrollToHash(hash: string) {
  const id = decodeURIComponent(hash.replace(/^#/, ""));
  if (!id) return;
  const el = document.getElementById(id);
  if (el) el.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
}

function InlineLink({
  label,
  href,
  ctx,
  keyName,
}: {
  label: string;
  href: string;
  ctx: InlineCtx;
  keyName: string;
}) {
  const resolved = resolveDocHref(href, ctx.currentPath, ctx.knownPaths);
  if (!resolved) return <span key={keyName}>{label}</span>;
  if (resolved.kind === "external") {
    return (
      <a
        key={keyName}
        href={resolved.href}
        target="_blank"
        rel="noreferrer"
        className="font-medium text-brand-ink underline decoration-brand-ink/40 underline-offset-2 hover:decoration-brand-ink"
      >
        {label}
      </a>
    );
  }
  if (resolved.kind === "route") {
    return (
      <Link key={keyName} to={resolved.href} className="font-medium text-brand-ink underline underline-offset-2">
        {label}
      </Link>
    );
  }
  if (resolved.kind === "hash") {
    return (
      <a
        key={keyName}
        href={resolved.hash}
        onClick={(e) => {
          e.preventDefault();
          history.replaceState(null, "", resolved.hash);
          scrollToHash(resolved.hash);
        }}
        className="font-medium text-brand-ink underline decoration-brand-ink/40 underline-offset-2 hover:decoration-brand-ink"
      >
        {label}
      </a>
    );
  }
  return (
    <Link
      key={keyName}
      to={`/docs/${resolved.slug}${resolved.hash ?? ""}`}
      className="font-medium text-brand-ink underline decoration-brand-ink/40 underline-offset-2 hover:decoration-brand-ink"
    >
      {label}
    </Link>
  );
}

function renderInline(text: string, keyPrefix: string, ctx: InlineCtx): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let rest = text;
  let idx = 0;
  const token = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/;
  while (rest.length > 0) {
    const m = token.exec(rest);
    if (!m) {
      out.push(rest);
      break;
    }
    if (m.index > 0) out.push(rest.slice(0, m.index));
    const tok = m[0];
    const keyName = `${keyPrefix}-${idx++}`;
    if (tok.startsWith("`")) {
      out.push(
        <code
          key={keyName}
          className="break-words rounded-[4px] bg-raised px-1.5 py-0.5 font-mono text-[12px] text-foreground"
        >
          {tok.slice(1, -1)}
        </code>,
      );
    } else if (tok.startsWith("**")) {
      out.push(
        <strong key={keyName} className="font-semibold text-foreground">
          {renderInline(tok.slice(2, -2), keyName, ctx)}
        </strong>,
      );
    } else if (tok.startsWith("*")) {
      out.push(
        <em key={keyName} className="italic">
          {renderInline(tok.slice(1, -1), keyName, ctx)}
        </em>,
      );
    } else {
      const lm = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(tok);
      if (lm) {
        out.push(<InlineLink key={keyName} label={lm[1]} href={lm[2]} ctx={ctx} keyName={keyName} />);
      } else {
        out.push(tok);
      }
    }
    rest = rest.slice(m.index + tok.length);
  }
  return out;
}

function MarkdownView({ body, currentPath, knownPaths }: { body: string; currentPath: string; knownPaths: Set<string> }) {
  const ctx = useMemo<InlineCtx>(() => ({ currentPath, knownPaths }), [currentPath, knownPaths]);
  const blocks = useMemo(() => {
    const lines = body.replace(/\r\n/g, "\n").split("\n");
    const out: React.ReactNode[] = [];
    let i = 0;
    let key = 0;

    const isBlockStart = (line: string) =>
      !line.trim() ||
      line.trimStart().startsWith("```") ||
      /^(#{1,6})\s+/.test(line) ||
      /^[-*]\s+/.test(line) ||
      /^\d+\.\s+/.test(line) ||
      /^>\s?/.test(line) ||
      /^(\*\*\*|---|___)\s*$/.test(line.trim()) ||
      (line.includes("|") && i + 1 < lines.length && /^\|?[\s:-]+\|[\s|:-]+\|?$/.test(lines[i + 1].trim()));

    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        i++;
        continue;
      }

      if (line.trimStart().startsWith("```")) {
        const lang = line.trim().slice(3).trim();
        const code: string[] = [];
        i++;
        while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
          code.push(lines[i]);
          i++;
        }
        i++;
        const raw = code.join("\n");
        out.push(
          <div key={key++} className="terminal group relative my-4 overflow-hidden rounded-card">
            <div className="flex items-center justify-between border-b border-[var(--t-rule)] px-3 py-1.5 text-[11px] text-[var(--t-muted)]">
              <span className="font-mono">{lang || "text"}</span>
              <CopyButton
                value={raw}
                label="Copy code block"
                className="h-6 w-6 text-[var(--t-muted)] hover:bg-white/10 hover:text-white"
              />
            </div>
            <pre className="overflow-x-auto px-4 py-3 font-mono text-[12.5px] leading-[1.6] text-[#efefed]">
              <code>{raw}</code>
            </pre>
          </div>,
        );
        continue;
      }

      if (/^(\*\*\*|---|___)\s*$/.test(line.trim())) {
        out.push(<hr key={key++} className="my-6 border-border" />);
        i++;
        continue;
      }

      const hMatch = /^(#{1,6})\s+(.+)$/.exec(line);
      if (hMatch) {
        const level = hMatch[1].length;
        const text = hMatch[2].trim().replace(/\s+#+\s*$/, "");
        const id = slugAnchor(text);
        const anchor = (
          <a
            href={`#${id}`}
            aria-label={`Link to ${text}`}
            onClick={(e) => {
              e.preventDefault();
              history.replaceState(null, "", `#${id}`);
              scrollToHash(`#${id}`);
            }}
            className="ml-2 text-faint no-underline opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
          >
            #
          </a>
        );
        if (level === 1) {
          out.push(
            <h2 key={key++} id={id} className="title-condensed group mt-1 mb-3 scroll-mt-24 text-[24px] leading-tight text-foreground">
              {renderInline(text, `h${key}`, ctx)}
              {anchor}
            </h2>,
          );
        } else if (level === 2) {
          out.push(
            <h3
              key={key++}
              id={id}
              className="group mt-7 mb-2.5 scroll-mt-24 border-b border-border pb-1.5 text-[17px] font-semibold text-foreground"
            >
              {renderInline(text, `h${key}`, ctx)}
              {anchor}
            </h3>,
          );
        } else {
          out.push(
            <h4 key={key++} id={id} className="group mt-5 mb-2 scroll-mt-24 text-[14.5px] font-semibold text-foreground">
              {renderInline(text, `h${key}`, ctx)}
              {anchor}
            </h4>,
          );
        }
        i++;
        continue;
      }

      if (line.includes("|") && i + 1 < lines.length && /^\|?[\s:-]+\|[\s|:-]+\|?$/.test(lines[i + 1].trim())) {
        const parseRow = (r: string) =>
          r
            .trim()
            .replace(/^\|/, "")
            .replace(/\|$/, "")
            .split("|")
            .map((c) => c.trim());
        const head = parseRow(line);
        i += 2;
        const rows: string[][] = [];
        while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
          rows.push(parseRow(lines[i]));
          i++;
        }
        out.push(
          <div key={key++} className="my-4 overflow-x-auto rounded-card border border-border">
            <table className="w-full min-w-[540px] border-collapse text-left text-[13px]">
              <thead className="bg-raised/70">
                <tr>
                  {head.map((cell, ci) => (
                    <th key={ci} className="border-b border-border px-3 py-2 font-medium text-foreground">
                      {renderInline(cell, `th-${key}-${ci}`, ctx)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-card">
                {rows.map((row, ri) => (
                  <tr key={ri}>
                    {row.map((cell, ci) => (
                      <td key={ci} className="px-3 py-2 align-top text-muted-foreground">
                        {renderInline(cell, `td-${key}-${ri}-${ci}`, ctx)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
        continue;
      }

      if (/^>\s?/.test(line)) {
        const quote: string[] = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) {
          quote.push(lines[i].replace(/^>\s?/, ""));
          i++;
        }
        out.push(
          <blockquote
            key={key++}
            className="my-4 rounded-r-card border-l-2 border-brand/60 bg-raised/50 py-2 pl-4 pr-3 text-[13.5px] leading-[1.65] text-muted-foreground"
          >
            {renderInline(quote.join(" "), `q-${key}`, ctx)}
          </blockquote>,
        );
        continue;
      }

      if (/^[-*]\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^[-*]\s+/, ""));
          i++;
        }
        out.push(
          <ul key={key++} className="my-3 list-disc space-y-1.5 pl-5 text-[13.5px] leading-[1.65] text-muted-foreground marker:text-faint">
            {items.map((item, ii) => (
              <li key={ii} className="break-words">
                {renderInline(item, `ul-${key}-${ii}`, ctx)}
              </li>
            ))}
          </ul>,
        );
        continue;
      }

      if (/^\d+\.\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\d+\.\s+/, ""));
          i++;
        }
        out.push(
          <ol key={key++} className="my-3 list-decimal space-y-1.5 pl-5 text-[13.5px] leading-[1.65] text-muted-foreground marker:text-faint">
            {items.map((item, ii) => (
              <li key={ii} className="break-words">
                {renderInline(item, `ol-${key}-${ii}`, ctx)}
              </li>
            ))}
          </ol>,
        );
        continue;
      }

      const para: string[] = [];
      while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) {
        para.push(lines[i].trim());
        i++;
      }
      if (para.length === 0) {
        para.push(lines[i].trim());
        i++;
      }
      out.push(
        <p key={key++} className="my-3 break-words text-[13.5px] leading-[1.68] text-muted-foreground">
          {renderInline(para.join(" "), `p-${key}`, ctx)}
        </p>,
      );
    }
    return out;
  }, [body, ctx]);

  return <article className="min-w-0">{blocks}</article>;
}

export default function DocsPage() {
  const { slug } = useParams<{ slug?: string }>();
  const nav = useNavigate();
  const location = useLocation();
  const [pages, setPages] = useState<DocPage[] | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let gone = false;
    Promise.all([
      fetch("/docs.json").then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<DocsIndexPayload>;
      }),
      fetch("/llms-full.txt").then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.text();
      }),
    ])
      .then(([idx, full]) => {
        if (gone) return;
        const bodies = splitLlmsFull(full);
        setPages(
          idx.pages.map((p) => ({
            ...p,
            body: bodies.get(p.path) ?? "",
          })),
        );
      })
      .catch((e) => {
        if (!gone) setError(e instanceof Error ? e.message : "Failed to load docs");
      });
    return () => {
      gone = true;
    };
  }, []);

  const knownPaths = useMemo(() => new Set((pages ?? []).map((p) => p.path)), [pages]);

  const filtered = useMemo(() => {
    if (!pages) return [];
    const q = query.trim().toLowerCase();
    if (!q) return pages;
    return pages.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.path.toLowerCase().includes(q) ||
        p.body.toLowerCase().includes(q) ||
        p.headings.some((h) => h.text.toLowerCase().includes(q)),
    );
  }, [pages, query]);

  const active = useMemo(() => {
    if (!pages || pages.length === 0) return null;
    if (slug) {
      const clean = slug.replace(/\.md$/, "");
      return pages.find((p) => slugFromPath(p.path) === clean) ?? null;
    }
    return filtered[0] ?? pages[0];
  }, [pages, filtered, slug]);

  useEffect(() => {
    if (!active) return;
    if (location.hash) {
      const t = window.setTimeout(() => scrollToHash(location.hash), 40);
      return () => window.clearTimeout(t);
    }
    return;
  }, [active, location.hash]);

  const toc = useMemo(
    () => (active ? active.headings.filter((h) => h.level >= 2 && h.level <= 4) : []),
    [active],
  );

  function goHash(anchor: string) {
    history.replaceState(null, "", `#${anchor}`);
    scrollToHash(`#${anchor}`);
  }

  return (
    <div
      className="page-enter mx-auto max-w-[1240px] px-4 pb-16 pt-6 sm:px-8 sm:pt-8"
      data-testid="docs-page"
    >
      <PageHeader
        title="Documentation"
        description="Served straight from this Runway instance. Zero external docs dependency."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/llms-full.txt"
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center rounded-control bg-card px-3 text-[13px] font-medium text-foreground shadow-card transition-colors hover:bg-raised"
            >
              llms-full.txt
            </a>
            <a
              href="/docs.json"
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center rounded-control px-3 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-raised hover:text-foreground"
            >
              docs.json
            </a>
            <a
              href="https://github.com/Dvorinka/runway/tree/main/docs"
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-control px-3 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-raised hover:text-foreground"
            >
              GitHub <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        }
      />

      {error && <EmptyState icon={BookOpen} title="Documentation unavailable" hint={error} />}

      {!pages && !error && (
        <div className="grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
          <Skeleton className="h-72 rounded-panel" />
          <Skeleton className="h-96 rounded-panel" />
        </div>
      )}

      {pages && (
        <div className="grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
          <aside className="min-w-0 lg:sticky lg:top-6 lg:self-start">
            <label className="mb-3 flex h-9 items-center gap-2 rounded-control border border-border bg-card px-2.5 transition-[border-color,box-shadow] focus-within:border-brand/70 focus-within:ring-2 focus-within:ring-brand/25">
              <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search docs..."
                aria-label="Search documentation"
                className="w-full min-w-0 bg-transparent text-[13px] text-foreground placeholder:text-faint focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Clear docs search"
                  className="rounded-chip px-1.5 text-[12px] text-muted-foreground hover:bg-raised hover:text-foreground"
                >
                  Clear
                </button>
              )}
            </label>
            <nav
              aria-label="Documentation pages"
              className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar lg:flex-col lg:gap-0.5 lg:overflow-visible lg:pb-0"
            >
              {filtered.map((p) => {
                const s = slugFromPath(p.path);
                const on = active?.path === p.path;
                return (
                  <button
                    key={p.path}
                    type="button"
                    aria-current={on ? "page" : undefined}
                    onClick={() => nav(`/docs/${s}${location.hash}`)}
                    className={cn(
                      "shrink-0 rounded-control px-2.5 py-1.5 text-left text-[13px] transition-colors lg:w-full",
                      on
                        ? "bg-foreground/[0.08] font-medium text-foreground"
                        : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground",
                    )}
                  >
                    <span className="block max-w-[220px] truncate lg:max-w-none">{p.title}</span>
                  </button>
                );
              })}
              {filtered.length === 0 && (
                <p className="px-2.5 py-2 text-[12.5px] text-muted-foreground">No matching docs.</p>
              )}
            </nav>
            <div className="mt-4 hidden border-t border-border pt-3 lg:block">
              <a
                href="/docs.json"
                target="_blank"
                rel="noreferrer"
                className="text-[12px] text-muted-foreground hover:text-foreground"
              >
                Machine index (/docs.json)
              </a>
            </div>
          </aside>

          <section className="surface min-w-0 rounded-panel p-5 sm:p-8" aria-label={active?.title ?? "Documentation"}>
            {active ? (
              <>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                  <span className="min-w-0 truncate font-mono text-[12px] text-muted-foreground">{active.path}</span>
                  <CopyButton value={active.body} label="Copy markdown source" />
                </div>
                {toc.length > 1 && (
                  <details className="mb-5 rounded-card border border-border bg-raised/40 px-3 py-2 lg:hidden">
                    <summary className="cursor-pointer text-[12.5px] font-medium text-foreground">On this page</summary>
                    <ul className="mt-2 space-y-1">
                      {toc.map((h) => (
                        <li key={h.anchor} style={{ paddingLeft: `${Math.max(0, h.level - 2) * 10}px` }}>
                          <button
                            type="button"
                            onClick={() => goHash(h.anchor)}
                            className="text-left text-[12.5px] text-muted-foreground hover:text-foreground"
                          >
                            {h.text}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                <div className={cn("min-w-0", toc.length > 1 && "lg:grid lg:grid-cols-[minmax(0,1fr)_150px] lg:gap-7")}>
                  <MarkdownView body={active.body} currentPath={active.path} knownPaths={knownPaths} />
                  {toc.length > 1 && (
                    <aside className="hidden min-w-0 lg:block">
                      <nav aria-label="On this page" className="sticky top-6">
                        <div className="mb-2 text-[11.5px] font-medium text-faint">On this page</div>
                        <ul className="space-y-1 border-l border-border">
                          {toc.map((h) => (
                            <li key={h.anchor} style={{ paddingLeft: `${Math.max(0, h.level - 2) * 8}px` }}>
                              <button
                                type="button"
                                onClick={() => goHash(h.anchor)}
                                className="block w-full truncate border-l-2 border-transparent py-0.5 pl-2.5 text-left text-[12px] text-muted-foreground transition-colors hover:border-brand/60 hover:text-foreground"
                                title={h.text}
                              >
                                {h.text}
                              </button>
                            </li>
                          ))}
                        </ul>
                      </nav>
                    </aside>
                  )}
                </div>
              </>
            ) : (
              <EmptyState
                icon={BookOpen}
                title="Page not found"
                hint={
                  slug
                    ? `No embedded doc matches /docs/${slug}.`
                    : "Choose a guide from the index."
                }
              />
            )}
          </section>
        </div>
      )}
    </div>
  );
}
