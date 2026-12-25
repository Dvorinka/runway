import { Button, CopyButton, EmptyState, PageHeader, Skeleton } from "@/components/ui";
import { BookOpen, ExternalLink, Search } from "@/components/icons";
import { cn } from "@/lib/utils";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

interface DocHeading {
  text: string;
  level: number;
  anchor: string;
}

interface DocPage {
  path: string;
  title: string;
  headings: DocHeading[];
  body: string;
}

interface DocsIndexPayload {
  pages: { path: string; title: string; headings: DocHeading[] }[];
}

function slugFromPath(path: string): string {
  return path.replace(/^docs\//, "").replace(/\.md$/, "").replace(/\//g, "--");
}

function splitLlmsFull(raw: string): Map<string, string> {
  const out = new Map<string, string>();
  const sections = raw.split(/\n\n---\n\n/);
  for (const section of sections) {
    const trimmed = section.trim();
    if (!trimmed.startsWith("# ")) continue;
    const nl = trimmed.indexOf("\n");
    if (nl < 0) continue;
    const header = trimmed.slice(2, nl).trim();
    const body = trimmed.slice(nl + 1).trim();
    if (header.endsWith(".md")) out.set(header, body);
  }
  return out;
}

function slugAnchor(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let rest = text;
  let idx = 0;
  const token = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/;
  while (rest.length > 0) {
    const m = token.exec(rest);
    if (!m || m.index === undefined) {
      out.push(rest);
      break;
    }
    if (m.index > 0) out.push(rest.slice(0, m.index));
    const tok = m[0];
    if (tok.startsWith("`")) {
      out.push(
        <code
          key={`${keyPrefix}-${idx++}`}
          className="rounded-[4px] bg-raised px-1.5 py-0.5 font-mono text-[12px] text-foreground"
        >
          {tok.slice(1, -1)}
        </code>,
      );
    } else if (tok.startsWith("**")) {
      out.push(
        <strong key={`${keyPrefix}-${idx++}`} className="font-semibold text-foreground">
          {tok.slice(2, -2)}
        </strong>,
      );
    } else {
      const lm = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(tok);
      if (lm) {
        const [, label, href] = lm;
        const safe = /^(https?:\/\/|\/|#|[a-z0-9._-]+\.md)/i.test(href);
        if (safe && href.startsWith("http")) {
          out.push(
            <a
              key={`${keyPrefix}-${idx++}`}
              href={href}
              target="_blank"
              rel="noreferrer"
              className="text-brand-ink underline underline-offset-2 hover:opacity-80"
            >
              {label}
            </a>,
          );
        } else {
          out.push(
            <span key={`${keyPrefix}-${idx++}`} className="font-medium text-foreground">
              {label}
            </span>,
          );
        }
      } else {
        out.push(tok);
      }
    }
    rest = rest.slice(m.index + tok.length);
  }
  return out;
}

function MarkdownView({ body }: { body: string }) {
  const blocks = useMemo(() => {
    const lines = body.split("\n");
    const out: React.ReactNode[] = [];
    let i = 0;
    let key = 0;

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
            <pre className="overflow-x-auto px-4 py-3 font-mono text-[12.5px] leading-[1.6] text-[#e8ecf1]">
              <code>{raw}</code>
            </pre>
          </div>,
        );
        continue;
      }

      const hMatch = /^(#{1,6})\s+(.+)$/.exec(line);
      if (hMatch) {
        const level = hMatch[1].length;
        const text = hMatch[2].trim();
        const id = slugAnchor(text);
        if (level === 1) {
          out.push(
            <h2 key={key++} id={id} className="title-condensed mt-1 mb-3 text-[24px] leading-tight text-foreground">
              {renderInline(text, `h${key}`)}
            </h2>,
          );
        } else if (level === 2) {
          out.push(
            <h3 key={key++} id={id} className="mt-7 mb-2.5 border-b border-border pb-1.5 text-[17px] font-semibold text-foreground">
              {renderInline(text, `h${key}`)}
            </h3>,
          );
        } else {
          out.push(
            <h4 key={key++} id={id} className="mt-5 mb-2 text-[14.5px] font-semibold text-foreground">
              {renderInline(text, `h${key}`)}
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
                      {renderInline(cell, `th-${key}-${ci}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-card">
                {rows.map((row, ri) => (
                  <tr key={ri}>
                    {row.map((cell, ci) => (
                      <td key={ci} className="px-3 py-2 align-top text-muted-foreground">
                        {renderInline(cell, `td-${key}-${ri}-${ci}`)}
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

      if (/^[-*]\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^[-*]\s+/, ""));
          i++;
        }
        out.push(
          <ul key={key++} className="my-3 list-disc space-y-1.5 pl-5 text-[13.5px] leading-[1.6] text-muted-foreground">
            {items.map((item, ii) => (
              <li key={ii}>{renderInline(item, `ul-${key}-${ii}`)}</li>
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
          <ol key={key++} className="my-3 list-decimal space-y-1.5 pl-5 text-[13.5px] leading-[1.6] text-muted-foreground">
            {items.map((item, ii) => (
              <li key={ii}>{renderInline(item, `ol-${key}-${ii}`)}</li>
            ))}
          </ol>,
        );
        continue;
      }

      const para: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !lines[i].trimStart().startsWith("```") &&
        !/^(#{1,6})\s+/.test(lines[i]) &&
        !/^[-*]\s+/.test(lines[i]) &&
        !/^\d+\.\s+/.test(lines[i])
      ) {
        para.push(lines[i].trim());
        i++;
      }
      out.push(
        <p key={key++} className="my-3 text-[13.5px] leading-[1.65] text-muted-foreground">
          {renderInline(para.join(" "), `p-${key}`)}
        </p>,
      );
    }
    return out;
  }, [body]);

  return <article className="min-w-0">{blocks}</article>;
}

export default function DocsPage() {
  const { slug } = useParams<{ slug?: string }>();
  const nav = useNavigate();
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
      const hit = pages.find((p) => slugFromPath(p.path) === clean);
      if (hit) return hit;
    }
    return filtered[0] ?? pages[0];
  }, [pages, filtered, slug]);

  return (
    <div className="page-enter mx-auto max-w-[1240px] px-4 pb-16 pt-6 sm:px-8 sm:pt-8">
      <PageHeader
        title="Documentation"
        description="Served straight from this Runway instance. Zero external docs dependency."
        actions={
          <div className="flex items-center gap-2">
            <a href="/llms-full.txt" target="_blank" rel="noreferrer">
              <Button variant="outline" size="sm">
                llms-full.txt
              </Button>
            </a>
            <a href="https://github.com/Dvorinka/runway/tree/main/docs" target="_blank" rel="noreferrer">
              <Button variant="ghost" size="sm">
                GitHub <ExternalLink className="h-3.5 w-3.5" />
              </Button>
            </a>
          </div>
        }
      />

      {error && (
        <EmptyState icon={BookOpen} title="Documentation unavailable" hint={error} />
      )}

      {!pages && !error && (
        <div className="grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
          <Skeleton className="h-72 rounded-panel" />
          <Skeleton className="h-96 rounded-panel" />
        </div>
      )}

      {pages && (
        <div className="grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
          <aside className="min-w-0 lg:sticky lg:top-6 lg:self-start">
            <label className="mb-3 flex h-9 items-center gap-2 rounded-control border border-border bg-card px-2.5">
              <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search docs..."
                aria-label="Search documentation"
                className="w-full min-w-0 bg-transparent text-[13px] text-foreground placeholder:text-faint focus:outline-none"
              />
            </label>
            <nav aria-label="Documentation pages" className="flex gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:gap-0.5 lg:overflow-visible">
              {filtered.map((p) => {
                const s = slugFromPath(p.path);
                const on = active?.path === p.path;
                return (
                  <button
                    key={p.path}
                    type="button"
                    onClick={() => nav(`/docs/${s}`)}
                    className={cn(
                      "shrink-0 rounded-control px-2.5 py-1.5 text-left text-[13px] transition-colors lg:w-full",
                      on
                        ? "bg-foreground/[0.08] font-medium text-foreground"
                        : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground",
                    )}
                  >
                    <span className="block truncate">{p.title}</span>
                  </button>
                );
              })}
              {filtered.length === 0 && (
                <p className="px-2.5 py-2 text-[12.5px] text-muted-foreground">No matching docs.</p>
              )}
            </nav>
            <div className="mt-4 hidden border-t border-border pt-3 lg:block">
              <a href="/docs.json" target="_blank" rel="noreferrer" className="text-[12px] text-muted-foreground hover:text-foreground">
                Machine index (/docs.json)
              </a>
            </div>
          </aside>

          <section className="surface min-w-0 rounded-panel p-5 sm:p-8">
            {active ? (
              <>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                  <span className="font-mono text-[12px] text-muted-foreground">{active.path}</span>
                  <CopyButton value={active.body} label="Copy markdown source" />
                </div>
                <MarkdownView body={active.body} />
              </>
            ) : (
              <EmptyState icon={BookOpen} title="Select a page" hint="Choose a guide from the left index." />
            )}
          </section>
        </div>
      )}
    </div>
  );
}
