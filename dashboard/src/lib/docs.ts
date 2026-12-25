export interface DocHeading {
  text: string;
  level: number;
  anchor: string;
}

export interface DocPageMeta {
  path: string;
  title: string;
  headings: DocHeading[];
}

export function slugAnchor(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function slugFromPath(path: string): string {
  return path
    .replace(/^\.?\//, "")
    .replace(/^docs\//, "")
    .replace(/\.md$/, "")
    .replace(/\//g, "--");
}

/** Parse /llms-full.txt into path -> markdown body. Suspends only on the
 *  explicit `# docs/...md` separator headers emitted by runway-api, so
 *  horizontal rules inside docs cannot split a page. */
export function splitLlmsFull(raw: string): Map<string, string> {
  const out = new Map<string, string>();
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  let current: string | null = null;
  let buf: string[] = [];
  const flush = () => {
    if (!current) return;
    const body = buf.join("\n").trim().replace(/\n+---\s*$/, "").trim();
    out.set(current, body);
  };
  for (const line of lines) {
    const m = /^# (docs\/[^\s]+\.md)\s*$/.exec(line);
    if (m) {
      flush();
      current = m[1];
      buf = [];
      continue;
    }
    if (current) buf.push(line);
  }
  flush();
  return out;
}

export type ResolvedHref =
  | { kind: "external"; href: string }
  | { kind: "hash"; hash: string }
  | { kind: "doc"; slug: string; hash?: string }
  | { kind: "route"; href: string };

function normalizePath(path: string): string {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

/** Resolve a Markdown link from a docs page to an in-app doc route,
 *  same-page anchor, external URL, or GitHub fallback for unembedded files. */
export function resolveDocHref(
  href: string,
  currentPath: string,
  knownPaths?: Iterable<string>,
): ResolvedHref | null {
  const raw = href.trim();
  if (!raw) return null;
  if (/^(https?:|mailto:)/i.test(raw)) return { kind: "external", href: raw };
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return null;
  const hashAt = raw.indexOf("#");
  const target = hashAt >= 0 ? raw.slice(0, hashAt) : raw;
  const rawHash = hashAt >= 0 ? raw.slice(hashAt + 1) : "";
  const hash = rawHash ? `#${slugAnchor(decodeURIComponent(rawHash))}` : undefined;
  if (!target) return hash ? { kind: "hash", hash } : null;
  if (target.startsWith("/docs/")) {
    const p = target.slice(1);
    return { kind: "doc", slug: slugFromPath(p), ...(hash ? { hash } : {}) };
  }
  if (target.startsWith("/")) return { kind: "route", href: `${target}${hash ?? ""}` };
  if (!/\.md$/i.test(target) && !target.includes("/")) return { kind: "hash", hash: hash ?? `#${slugAnchor(target)}` };

  const baseDir = currentPath.includes("/") ? currentPath.slice(0, currentPath.lastIndexOf("/")) : "";
  const joined = target.startsWith("docs/")
    ? normalizePath(target)
    : normalizePath(baseDir ? `${baseDir}/${target}` : target);
  const known = knownPaths ? new Set(knownPaths) : null;
  if (joined.startsWith("docs/") && (!known || known.has(joined))) {
    return { kind: "doc", slug: slugFromPath(joined), ...(hash ? { hash } : {}) };
  }
  if (/\.md$/i.test(joined)) {
    return {
      kind: "external",
      href: `https://github.com/Dvorinka/runway/blob/main/${joined}${hash ?? ""}`,
    };
  }
  return null;
}
