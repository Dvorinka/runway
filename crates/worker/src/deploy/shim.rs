//! Static + api/ functions shim image build.

use super::artifact::tar_context;
use super::images::run_image_build;
use super::*;

/// True when `dir` contains at least one handler source — drives whether
/// a static project gets the functions shim or the plain SWS arm.
pub(super) fn dir_has_code_files(dir: &std::path::Path) -> bool {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return false;
    };
    let mut stack: Vec<std::path::PathBuf> =
        entries.filter_map(|e| e.ok()).map(|e| e.path()).collect();
    while let Some(p) = stack.pop() {
        if p.is_dir() {
            if p.file_name().and_then(|n| n.to_str()) == Some("node_modules") {
                continue;
            }
            if let Ok(more) = std::fs::read_dir(&p) {
                stack.extend(more.filter_map(|e| e.ok()).map(|e| e.path()));
            }
            continue;
        }
        if matches!(
            p.extension().and_then(|e| e.to_str()),
            Some("js" | "ts" | "mjs" | "cjs")
        ) {
            return true;
        }
    }
    false
}

/// Build the functions-shim image: static output + bundled `api/`
/// handlers + the zero-dependency dispatcher. The image builds on the
/// deployment's daemon (`docker` may be a remote node) so it serves
/// from wherever the deployment is pinned.
pub(super) async fn functions_shim_build<F, Fut>(
    ctx: &Ctx,
    docker: &bollard::Docker,
    deployment_id: &str,
    project_id: &str,
    fn_dir: &std::path::Path,
    static_dir: &std::path::Path,
    log: &F,
) -> anyhow::Result<String>
where
    F: Fn(&str) -> Fut,
    Fut: std::future::Future<Output = ()>,
{
    let build_network = runway_core::deploy::build_network_name(deployment_id);
    dkr::ensure_network(
        docker,
        &build_network,
        HashMap::from([
            ("runway.network_role".into(), "build".into()),
            ("runway.deployment_id".into(), deployment_id.to_string()),
        ]),
    )
    .await?;
    let base_image = match ensure_functions_base_image(
        ctx,
        docker,
        deployment_id,
        project_id,
        log,
        &build_network,
    )
    .await
    {
        Ok(img) => img,
        Err(e) => {
            let _ = dkr::remove_network_if_empty(docker, &build_network).await;
            return Err(e);
        }
    };
    let ctx_dir = std::path::PathBuf::from(&ctx.settings.data_dir)
        .join("buildctx")
        .join(deployment_id);
    let _ = tokio::fs::remove_dir_all(&ctx_dir).await;
    tokio::fs::create_dir_all(&ctx_dir).await?;
    tokio::fs::write(ctx_dir.join("Dockerfile"), shim_dockerfile(&base_image)).await?;
    tokio::fs::write(ctx_dir.join("server.mjs"), SHIM_SERVER).await?;
    for (src, dst) in [
        (fn_dir, ctx_dir.join("api")),
        (static_dir, ctx_dir.join("public")),
    ] {
        tokio::fs::create_dir_all(&dst).await?;
        let out = tokio::process::Command::new("sh")
            .arg("-c")
            .arg(format!("cp -a '{}'/. '{}/'", src.display(), dst.display()))
            .output()
            .await?;
        if !out.status.success() {
            anyhow::bail!(
                "shim context copy failed: {}",
                String::from_utf8_lossy(&out.stderr)
            );
        }
    }
    let tar = tar_context(&ctx_dir).await?;
    let tag = format!(
        "runway-dep-{}:latest",
        &deployment_id[..12.min(deployment_id.len())]
    );
    let build_result = run_image_build(
        docker,
        "Dockerfile",
        &tag,
        deployment_id,
        project_id,
        HashMap::new(),
        tar,
        log,
        ctx.settings.deployment_timeout_seconds,
        &build_network,
    )
    .await;
    let _ = dkr::remove_network_if_empty(docker, &build_network).await;
    let _ = tokio::fs::remove_dir_all(&ctx_dir).await;
    build_result?;
    log(&format!("Functions image built ({tag})")).await;
    Ok(tag)
}

/// Ensure the functions base image (Node + esbuild) exists locally. The
/// default tag is built once per daemon from the pinned Node digest and
/// cached; `functions_base` in runner-overrides.json can point at a
/// mirrored/prebuilt image instead.
async fn ensure_functions_base_image<F, Fut>(
    ctx: &Ctx,
    docker: &bollard::Docker,
    deployment_id: &str,
    project_id: &str,
    log: &F,
    build_network: &str,
) -> anyhow::Result<String>
where
    F: Fn(&str) -> Fut,
    Fut: std::future::Future<Output = ()>,
{
    let img = presets::functions_base_resolved(&ctx.settings.data_dir).ok_or_else(|| {
        anyhow::anyhow!(
            "functions_base is disabled in runner-overrides.json; enable it or remove the override"
        )
    })?;
    if docker.inspect_image(&img).await.is_ok() {
        return Ok(img);
    }
    if img == presets::FUNCTIONS_BASE_TAG {
        log("Building functions base image (esbuild baked in)...").await;
        let dir = std::path::PathBuf::from(&ctx.settings.data_dir)
            .join("buildctx")
            .join(format!("fnbase-{}", uuid::Uuid::new_v4()));
        tokio::fs::create_dir_all(&dir).await?;
        let dockerfile = format!(
            "FROM {}\nRUN npm install -g esbuild@{} && npm cache clean --force\n",
            presets::FUNCTIONS_NODE_IMAGE,
            presets::ESBUILD_VERSION
        );
        tokio::fs::write(dir.join("Dockerfile"), dockerfile).await?;
        let tar = tar_context(&dir).await?;
        let res = run_image_build(
            docker,
            "Dockerfile",
            &img,
            deployment_id,
            project_id,
            HashMap::new(),
            tar,
            log,
            ctx.settings.deployment_timeout_seconds,
            build_network,
        )
        .await;
        let _ = tokio::fs::remove_dir_all(&dir).await;
        res?;
    } else {
        log(&format!("Pulling functions base image ({img})...")).await;
        pull_image(docker, &img).await?;
    }
    Ok(img)
}

/// Generated Dockerfile for the functions shim. Stage 1 bundles every
/// `api/*.{js,ts,mjs,cjs}` handler to CJS with the esbuild baked into
/// the base image — no `npx` fetch at deploy time. Stage 2 serves the
/// dispatcher + static output + bundles with zero runtime install.
fn shim_dockerfile(base_image: &str) -> String {
    format!(
        r#"FROM {base_image} AS fnsrc
WORKDIR /w
COPY api/ /w/
RUN (npm ci --omit=dev || npm install --omit=dev || true) \
 && files=$(find . -path ./node_modules -prune -o -type f \
      \( -name '*.ts' -o -name '*.js' -o -name '*.mjs' -o -name '*.cjs' \) -print) \
 && [ -z "$files" ] \
 || esbuild $files --bundle --platform=node --format=cjs \
      --outbase=. --outdir=/fn-dist --out-extension:.js=.cjs --log-level=warning
FROM {base_image}
WORKDIR /srv
COPY public/ /srv/public/
COPY server.mjs /srv/server.mjs
COPY --from=fnsrc /fn-dist/ /srv/fn/
ENV PORT=3000 SERVER_ROOT=/srv/public RUNWAY_FN_DIR=/srv/fn
EXPOSE 3000
CMD ["node","/srv/server.mjs"]
"#
    )
}

/// Zero-dependency dispatcher baked into the shim image. Implements the
/// Vercel function contract on plain `node:http`: `api/foo.ts` →
/// `/api/foo`, `api/[id].ts` → one segment, `api/[...r].ts` →
/// catch-all, `api/index.ts` → `/api`; handlers get `(req,res)` with
/// the Vercel helpers (`req.query`, `req.body`, `req.cookies`,
/// `res.status/json/send/redirect`). Non-`/api` traffic serves static
/// output with a minimal mime map + optional SPA fallback.
// jarvis: single-runtime (node only), no per-function isolation or cold
// start accounting — ceiling for #86 until a real function runtime.
const SHIM_SERVER: &str = r##"import http from 'node:http';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const FN_DIR = process.env.RUNWAY_FN_DIR || '/srv/fn';
const ROOT = process.env.SERVER_ROOT || '/srv/public';
const PORT = parseInt(process.env.PORT || '3000', 10);
const SPA = process.env.RUNWAY_SPA_FALLBACK === '1';
const require = createRequire(import.meta.url);

function collect(dir, rel, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue;
    if (e.isDirectory()) { collect(path.join(dir, e.name), rel + '/' + e.name, out); continue; }
    if (!/\.(cjs|js|mjs|ts)$/.test(e.name)) continue;
    out.push(rel + '/' + e.name.replace(/\.[^.]+$/, ''));
  }
}
const entries = [];
if (fs.existsSync(FN_DIR)) collect(FN_DIR, '', entries);

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const routes = entries.map(rel => {
  const names = [];
  const segs = rel.split('/').filter(Boolean);
  let literals = 0, catchall = 0;
  const parts = segs.map(s => {
    let m = s.match(/^\[\.\.\.(.+)\]$/);
    if (m) { names.push(m[1]); catchall++; return '(.+)'; }
    m = s.match(/^\[(.+)\]$/);
    if (m) { names.push(m[1]); return '([^/]+)'; }
    literals++; return esc(s);
  });
  let src;
  if (segs[segs.length - 1] === 'index') {
    const base = parts.slice(0, -1).join('/');
    src = base ? '^/' + base + '(?:/index)?$' : '^/(?:index)?$';
  } else {
    src = '^/' + parts.join('/') + '$';
  }
  return { re: new RegExp(src), names, file: path.join(FN_DIR, rel + '.cjs'),
           score: literals * 10 - catchall * 100 };
});
routes.sort((a, b) => b.score - a.score);

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css',
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.webp': 'image/webp', '.avif': 'image/avif', '.txt': 'text/plain',
  '.xml': 'application/xml', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.pdf': 'application/pdf', '.map': 'application/json',
  '.wasm': 'application/wasm', '.mp4': 'video/mp4', '.webm': 'video/webm',
};

function serveStatic(req, res) {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.includes('..')) { res.statusCode = 403; return res.end(); }
  let f = path.join(ROOT, p);
  try {
    if (fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  } catch {}
  if (!fs.existsSync(f) && SPA) f = path.join(ROOT, 'index.html');
  if (!fs.existsSync(f) || !fs.statSync(f).isFile()) {
    res.statusCode = 404; return res.end('Not Found');
  }
  res.setHeader('content-type', MIME[path.extname(f).toLowerCase()] || 'application/octet-stream');
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(f).pipe(res);
}

function readBody(req) {
  return new Promise(resolve => {
    const chunks = [];
    req.on('data', d => chunks.push(d));
    req.on('error', () => resolve({ raw: null, parsed: {} }));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      if (!raw.length) return resolve({ raw: null, parsed: {} });
      const ct = req.headers['content-type'] || '';
      if (ct.includes('application/json')) {
        try { return resolve({ raw, parsed: JSON.parse(raw.toString()) }); }
        catch { return resolve({ raw, parsed: raw.toString() }); }
      }
      resolve({ raw, parsed: raw.toString() });
    });
  });
}

http.createServer(async (req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p !== '/api' && !p.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405; return res.end();
    }
    return serveStatic(req, res);
  }
  const rel = p.slice(4) || '/';
  const route = routes.find(r => r.re.test(rel));
  if (!route) { res.statusCode = 404; return res.end('Not Found'); }
  try {
    const mod = require(route.file);
    const h = mod.default || mod.handler || mod;
    if (typeof h !== 'function') {
      res.statusCode = 500; return res.end('Handler is not a function');
    }
    const u = new URL(req.url, 'http://x');
    req.query = Object.fromEntries(u.searchParams);
    const m = rel.match(route.re);
    if (m) route.names.forEach((n, i) => { req.query[n] = m[i + 1]; });
    req.cookies = {};
    for (const c of (req.headers.cookie || '').split(';')) {
      const i = c.indexOf('=');
      if (i > 0) req.cookies[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim());
    }
    const { raw, parsed } = await readBody(req);
    req.body = parsed;
    res.status = c => (res.statusCode = c, res);
    res.json = o => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
    res.send = b => {
      if (b !== null && typeof b === 'object') return res.json(b);
      res.end(b == null ? '' : String(b));
    };
    res.redirect = (a, b) => {
      const code = typeof a === 'number' ? a : 307, loc = typeof a === 'number' ? b : a;
      res.statusCode = code; res.setHeader('location', loc); res.end();
    };
    // Two Vercel contracts: `(req,res)` handlers (declared arity ≥ 2) get
    // the node:http objects with helpers; single-arg handlers are the
    // edge-style `handler(req: Request): Promise<Response>` — built on
    // the Web globals Node ships since 18.
    if (h.length <= 1) {
      const hop = new Set(['host', 'connection', 'content-length', 'transfer-encoding']);
      const headers = Object.fromEntries(
        Object.entries(req.headers).filter(([k]) => !hop.has(k)));
      const init = { method: req.method, headers };
      if (raw && req.method !== 'GET' && req.method !== 'HEAD') init.body = raw;
      const out = await h(new Request(u.href, init));
      if (out instanceof Response) {
        res.statusCode = out.status;
        out.headers.forEach((v, k) => res.setHeader(k, v));
        if (out.body) for await (const chunk of out.body) res.write(chunk);
      } else if (out !== undefined && out !== null) {
        res.setHeader('content-type', 'application/json');
        res.write(JSON.stringify(out));
      }
    } else {
      await h(req, res);
    }
    if (!res.writableEnded) res.end();
  } catch (e) {
    console.error('handler error:', e);
    if (!res.headersSent) res.statusCode = 500;
    if (!res.writableEnded) res.end('Internal Server Error');
  }
}).listen(PORT, () => console.log(`runway fn shim :${PORT} (${routes.length} routes)`));
"##;
