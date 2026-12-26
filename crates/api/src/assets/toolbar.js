(() => {
  if (window.parent !== window || window.__runwayToolbarLoaded) return;
  window.__runwayToolbarLoaded = true;

  const MARK_SVG =
    '<svg class="rw-mark" viewBox="20 20 216 216" fill="#ff4d00" aria-hidden="true">' +
    '<path d="M61.8 213.3A108 108 0 0 1 154.5 23.3ZM182.8 35.0A108 108 0 0 1 141.5 235.1Z"/></svg>';

  let state = null;
  let hostEl = null;
  let shadow = null;
  let expanded = false;
  let activeTab = "stats";
  let logsOpen = false;
  let logsLines = null;
  let confirmAction = null;
  let notice = null;
  let busy = false;
  let side = "right";
  try {
    if (localStorage.getItem("runway-tb-side") === "left") side = "left";
  } catch {
    // ignore storage errors
  }

  const pageVitals = { lcp: null, fcp: null, cls: 0, ttfb: null };
  try {
    const nav = performance.getEntriesByType("navigation")[0];
    if (nav && typeof nav.responseStart === "number") {
      pageVitals.ttfb = Math.round(nav.responseStart);
    }
    new PerformanceObserver((l) => {
      const e = l.getEntries();
      if (e.length) pageVitals.lcp = Math.round(e[e.length - 1].startTime);
    }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) {
        if (e.name === "first-contentful-paint") pageVitals.fcp = Math.round(e.startTime);
      }
    }).observe({ type: "paint", buffered: true });
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) {
        if (!e.hadRecentInput) pageVitals.cls = Math.round((pageVitals.cls + e.value) * 1000) / 1000;
      }
    }).observe({ type: "layout-shift", buffered: true });
  } catch {
    // PerformanceObserver not supported
  }

  function esc(v) {
    return String(v ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[c]);
  }

  function fmtBytes(n) {
    if (!n || n <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    let i = 0;
    let v = n;
    while (v >= 1024 && i < units.length - 1) {
      v /= 1024;
      i += 1;
    }
    return `${v >= 10 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
  }

  function fmtMs(v) {
    if (v == null || !isFinite(v)) return "--";
    return v >= 1000 ? `${(v / 1000).toFixed(2)}s` : `${Math.round(v)}ms`;
  }

  function timeAgo(iso) {
    if (!iso) return "";
    const diff = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
    if (diff < 60) return `${diff}s ago`;
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return `${Math.floor(diff / 86400)}d ago`;
  }

  function lampClass(dep) {
    if (!dep) return "rw-lamp";
    const s = dep.computed_status || dep.conclusion || dep.status || "";
    if (s === "running" || s === "succeeded") return "rw-lamp rw-lamp-go";
    if (["failed", "crashed", "dead", "exited"].includes(s)) return "rw-lamp rw-lamp-stop";
    if (["unhealthy", "missing", "orphaned"].includes(s)) return "rw-lamp rw-lamp-hold";
    if (["prepare", "deploy", "finalize", "queued", "building", "deploying"].includes(s)) {
      return "rw-lamp rw-lamp-intent";
    }
    return "rw-lamp";
  }

  function statusLabel(dep) {
    if (!dep) return "No deploy";
    const s = dep.computed_status || dep.conclusion || dep.status || "unknown";
    if (s === "running" || s === "succeeded") return "Ready";
    if (s === "prepare") return "Queued";
    if (s === "deploy") return "Deploying";
    if (s === "finalize") return "Finalizing";
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function copy(text, label) {
    navigator.clipboard?.writeText(text).then(() => {
      notice = { ok: true, text: `${label} copied` };
      render();
      setTimeout(() => {
        if (notice?.text === `${label} copied`) {
          notice = null;
          render();
        }
      }, 2000);
    }).catch(() => {});
  }

  async function fetchState() {
    const r = await fetch(`/_runway/toolbar/state?path=${encodeURIComponent(location.pathname)}`, {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!r.ok) return null;
    return r.json();
  }

  async function mutate(endpoint, body) {
    busy = true;
    notice = null;
    render();
    try {
      const r = await fetch(endpoint, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "content-type": "application/json",
          "x-runway-toolbar": "1",
        },
        body: body ? JSON.stringify(body) : "{}",
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        notice = { ok: false, text: data.error || `Request failed (${r.status})` };
      }
      return { ok: r.ok, data };
    } catch (e) {
      notice = { ok: false, text: String(e.message || e) };
      return { ok: false, data: {} };
    } finally {
      busy = false;
      confirmAction = null;
      render();
    }
  }

  async function loadLogs() {
    logsOpen = true;
    logsLines = ["Loading logs..."];
    render();
    try {
      const r = await fetch("/_runway/toolbar/logs", { credentials: "same-origin", cache: "no-store" });
      const data = await r.json().catch(() => ({}));
      logsLines = Array.isArray(data.lines) && data.lines.length ? data.lines : ["No log output yet."];
    } catch {
      logsLines = ["Could not load logs."];
    }
    render();
  }

  function ensureHost() {
    if (hostEl) return;
    hostEl = document.createElement("div");
    hostEl.dataset.runwayToolbarHost = "";
    shadow = hostEl.attachShadow({ mode: "open" });
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "/_runway/toolbar/toolbar.css";
    shadow.appendChild(link);
    const root = document.createElement("div");
    root.className = "rw-root";
    shadow.appendChild(root);
    (document.body || document.documentElement).appendChild(hostEl);
  }

  function render() {
    if (!state || !state.authenticated) return;
    ensureHost();
    const root = shadow.querySelector(".rw-root");
    root.className = side === "left" ? "rw-root rw-left" : "rw-root";

    const p = state.project;
    const d = state.deployment;
    const st = state.stats || {};
    const sp = state.speed || {};
    const an = state.analytics || {};
    const dash = state.dashboard_origin;
    const pUrl = `${dash}/projects/${encodeURIComponent(p.id)}`;
    const sha = d?.commit_sha ? d.commit_sha.slice(0, 7) : "";
    const envId = d?.environment_id || "prod";
    const miniMetric = an.views > 0
      ? `${an.views} views`
      : sp.lcp != null
        ? `LCP ${fmtMs(sp.lcp)}`
        : st.running
          ? `CPU ${Number(st.cpu_pct || 0).toFixed(1)}%`
          : "";

    let bodyHtml = "";
    if (expanded) {
      let tabContent = "";
      if (activeTab === "stats") {
        tabContent = `
          <div>
            <div class="rw-section-label">
              <span>Container (${st.source === "live" ? "live" : st.source === "sample" ? "recent sample" : "offline"})</span>
              <button class="rw-btn rw-btn-ghost" data-act="refresh" type="button"${busy ? " disabled" : ""}>Refresh</button>
            </div>
            ${st.running || st.source === "sample" ? `
              <div class="rw-grid-4">
                <div class="rw-card"><div class="rw-stat-k">CPU</div><div class="rw-stat-v rw-stat-sm">${Number(st.cpu_pct || 0).toFixed(1)}%</div></div>
                <div class="rw-card"><div class="rw-stat-k">Mem</div><div class="rw-stat-v rw-stat-sm">${esc(fmtBytes(st.mem_used))}</div></div>
                <div class="rw-card"><div class="rw-stat-k">Net in</div><div class="rw-stat-v rw-stat-sm">${esc(fmtBytes(st.net_rx))}</div></div>
                <div class="rw-card"><div class="rw-stat-k">Net out</div><div class="rw-stat-v rw-stat-sm">${esc(fmtBytes(st.net_tx))}</div></div>
              </div>
            ` : `<p class="rw-empty">Container metrics unavailable.</p>`}
          </div>
          <div>
            <div class="rw-section-label"><span>This page (live browser)</span><span class="rw-mono">${esc(location.pathname)}</span></div>
            <div class="rw-grid-4">
              <div class="rw-card"><div class="rw-stat-k">LCP</div><div class="rw-stat-v rw-stat-sm">${esc(fmtMs(pageVitals.lcp))}</div></div>
              <div class="rw-card"><div class="rw-stat-k">FCP</div><div class="rw-stat-v rw-stat-sm">${esc(fmtMs(pageVitals.fcp))}</div></div>
              <div class="rw-card"><div class="rw-stat-k">CLS</div><div class="rw-stat-v rw-stat-sm">${esc(pageVitals.cls)}</div></div>
              <div class="rw-card"><div class="rw-stat-k">TTFB</div><div class="rw-stat-v rw-stat-sm">${esc(fmtMs(pageVitals.ttfb))}</div></div>
            </div>
          </div>
          <div>
            <div class="rw-section-label"><span>Analytics (7d)</span><a class="rw-empty" href="${pUrl}?tab=analytics" target="_blank" rel="noreferrer">Open</a></div>
            ${p.web_analytics_enabled || an.views > 0 ? `
              <div class="rw-grid">
                <div class="rw-card"><div class="rw-stat-k">Pageviews</div><div class="rw-stat-v">${an.views || 0}</div></div>
                <div class="rw-card"><div class="rw-stat-k">Visitors</div><div class="rw-stat-v">${an.visitors || 0}</div></div>
              </div>
              <div class="rw-muted" style="margin-top:4px;font-size:12.5px">This path: ${an.path_views || 0} views</div>
            ` : `<p class="rw-empty">Web analytics is off. <a href="${pUrl}?tab=analytics" target="_blank" rel="noreferrer">Enable in dashboard</a>.</p>`}
          </div>
          <div>
            <div class="rw-section-label"><span>Speed insights (7d p75)</span><a class="rw-empty" href="${pUrl}?tab=speed" target="_blank" rel="noreferrer">Open</a></div>
            ${p.speed_insights_enabled || sp.views > 0 ? `
              <div class="rw-grid-4">
                <div class="rw-card"><div class="rw-stat-k">LCP</div><div class="rw-stat-v rw-stat-sm">${esc(fmtMs(sp.lcp))}</div></div>
                <div class="rw-card"><div class="rw-stat-k">INP</div><div class="rw-stat-v rw-stat-sm">${esc(fmtMs(sp.inp))}</div></div>
                <div class="rw-card"><div class="rw-stat-k">CLS</div><div class="rw-stat-v rw-stat-sm">${sp.cls != null ? esc(Number(sp.cls).toFixed(3)) : "--"}</div></div>
                <div class="rw-card"><div class="rw-stat-k">TTFB</div><div class="rw-stat-v rw-stat-sm">${esc(fmtMs(sp.ttfb))}</div></div>
              </div>
            ` : `<p class="rw-empty">Speed insights is off. <a href="${pUrl}?tab=speed" target="_blank" rel="noreferrer">Enable in dashboard</a>.</p>`}
          </div>
        `;
      } else if (activeTab === "deployments") {
        const recent = (state.recent_deployments || []).map((r) => `
          <a class="rw-row" href="${dash}/deployments/${encodeURIComponent(r.id)}" target="_blank" rel="noreferrer">
            <span class="${lampClass(r)}" role="img" aria-label="${esc(statusLabel(r))}" title="${esc(statusLabel(r))}"></span>
            <span class="rw-row-main">
              <span class="rw-row-title">${esc(r.commit_message || r.commit_sha?.slice(0, 7) || r.id.slice(0, 7))}</span>
              <span class="rw-row-meta"><span class="rw-mono">${esc(r.commit_sha?.slice(0, 7))}</span><span>${esc(r.environment_id)}</span><span>${esc(timeAgo(r.created_at))}</span></span>
            </span>
          </a>
        `).join("");
        tabContent = `
          <div class="rw-actions">
            <button class="rw-btn rw-btn-intent" data-act="ask-redeploy" type="button"${!d || busy ? " disabled" : ""}>Redeploy</button>
            ${d?.can_rollback ? `<button class="rw-btn" data-act="ask-rollback" type="button"${busy ? " disabled" : ""}>Rollback</button>` : ""}
            <button class="rw-btn" data-act="reconcile" type="button"${busy ? " disabled" : ""}>Check status</button>
            <button class="rw-btn" data-act="logs" type="button">${logsOpen ? "Refresh logs" : "Logs"}</button>
          </div>
          ${confirmAction ? `
            <div class="rw-confirm">
              <span>${confirmAction === "redeploy" ? "Queue a fresh deployment now?" : "Roll back to the previous deployment?"}</span>
              <div class="rw-actions">
                <button class="rw-btn rw-btn-danger" data-act="confirm-${confirmAction}" type="button"${busy ? " disabled" : ""}>Confirm</button>
                <button class="rw-btn rw-btn-ghost" data-act="cancel-confirm" type="button">Cancel</button>
              </div>
            </div>
          ` : ""}
          <div>
            <div class="rw-section-label"><span>Recent deployments</span><a class="rw-empty" href="${pUrl}?tab=deployments" target="_blank" rel="noreferrer">All</a></div>
            <div class="rw-list">${recent || '<div class="rw-row rw-muted">No deployments found.</div>'}</div>
          </div>
          ${logsOpen ? `
            <div>
              <div class="rw-section-label"><span>Recent logs</span><button class="rw-btn rw-btn-ghost" data-act="close-logs" type="button">Hide</button></div>
              <pre class="rw-logs">${esc((logsLines || []).join("\n"))}</pre>
            </div>
          ` : ""}
        `;
      } else {
        const tabs = [
          ["Overview", ""],
          ["Deployments", "?tab=deployments"],
          ["Logs", "?tab=logs"],
          ["Domains", "?tab=domains"],
          ["Env vars", "?tab=environment"],
          ["Analytics", "?tab=analytics"],
          ["Speed", "?tab=speed"],
          ["Services", "?tab=services"],
          ["Cron", "?tab=cron"],
          ["Settings", "?tab=settings"],
        ];
        tabContent = `
          <div class="rw-links">
            ${tabs.map(([label, q]) => `<a class="rw-link" href="${pUrl}${q}" target="_blank" rel="noreferrer"><span>${label}</span></a>`).join("")}
          </div>
          <div>
            <div class="rw-section-label"><span>Copy</span></div>
            <div class="rw-actions">
              <button class="rw-btn" data-act="copy-url" type="button">Current URL</button>
              ${d?.immutable_url ? `<button class="rw-btn" data-act="copy-imm" type="button">Deploy URL</button>` : ""}
              ${d?.id ? `<button class="rw-btn" data-act="copy-id" type="button">Deploy ID</button>` : ""}
            </div>
          </div>
          <div>
            <div class="rw-section-label"><span>Toolbar</span></div>
            <div class="rw-actions">
              <button class="rw-btn" data-act="dock" type="button">Dock ${side === "right" ? "left" : "right"}</button>
              <button class="rw-btn" data-act="hide" type="button">Hide for session</button>
              <button class="rw-btn rw-btn-danger" data-act="logout" type="button">Sign out</button>
            </div>
            <p class="rw-muted" style="margin:6px 0 0;font-size:12px">Shortcut: Alt+Shift+R toggles this panel on any Runway site.</p>
          </div>
        `;
      }

      bodyHtml = `
        <div class="rw-drawer" role="dialog" aria-label="Runway site toolbar">
          <div class="rw-head">
            <div class="rw-head-top">
              <div class="rw-title-wrap">
                <span class="${lampClass(d)}" role="img" aria-label="${esc(statusLabel(d))}" title="${esc(statusLabel(d))}"></span>
                <span class="rw-title">${esc(p.name)}</span>
              </div>
              <div class="rw-head-actions">
                <a class="rw-btn" href="${pUrl}" target="_blank" rel="noreferrer">Dashboard</a>
                <button class="rw-btn rw-btn-ghost" data-act="toggle" type="button" aria-label="Collapse">x</button>
              </div>
            </div>
            <div class="rw-sub">
              <span>${esc(statusLabel(d))}</span>
              <span class="rw-chip${envId === "prod" ? " rw-chip-prod" : ""}">${esc(envId)}</span>
              ${d?.branch ? `<span class="rw-mono">${esc(d.branch)}</span>` : ""}
              ${sha ? `<span class="rw-mono">${esc(sha)}</span>` : ""}
              ${d?.created_at ? `<span>${esc(timeAgo(d.created_at))}</span>` : ""}
            </div>
            ${d?.commit_message ? `<div class="rw-commit-msg">${esc(d.commit_message)}</div>` : ""}
          </div>
          <div class="rw-tabs" role="tablist">
            <button class="rw-tab${activeTab === "stats" ? " rw-active" : ""}" data-tab="stats" type="button">Stats</button>
            <button class="rw-tab${activeTab === "deployments" ? " rw-active" : ""}" data-tab="deployments" type="button">Deployments</button>
            <button class="rw-tab${activeTab === "manage" ? " rw-active" : ""}" data-tab="manage" type="button">Manage</button>
          </div>
          <div class="rw-body">
            ${notice ? `<div class="rw-notice ${notice.ok ? "rw-notice-ok" : "rw-notice-err"}">${esc(notice.text)}</div>` : ""}
            ${tabContent}
          </div>
        </div>
      `;
    }

    root.innerHTML = `
      ${bodyHtml}
      <button class="rw-pill" data-act="toggle" type="button" aria-expanded="${expanded ? "true" : "false"}" aria-label="Toggle Runway toolbar">
        ${MARK_SVG}
        <span class="${lampClass(d)}" role="img" aria-label="${esc(statusLabel(d))}" title="${esc(statusLabel(d))}"></span>
        <span>${esc(p.name)}</span>
        <span class="rw-chip${envId === "prod" ? " rw-chip-prod" : ""}">${esc(envId)}</span>
        ${sha ? `<span class="rw-mono rw-muted">${esc(sha)}</span>` : ""}
        ${miniMetric ? `<span class="rw-sep"></span><span class="rw-mono rw-muted">${esc(miniMetric)}</span>` : ""}
      </button>
    `;

    root.querySelectorAll("[data-tab]").forEach((el) => {
      el.addEventListener("click", () => {
        activeTab = el.dataset.tab;
        confirmAction = null;
        render();
      });
    });

    root.querySelectorAll("[data-act]").forEach((el) => {
      el.addEventListener("click", async () => {
        const act = el.dataset.act;
        if (act === "toggle") {
          expanded = !expanded;
          confirmAction = null;
          render();
          if (expanded) {
            const fresh = await fetchState();
            if (fresh && fresh.authenticated) {
              state = fresh;
              render();
            }
          }
        } else if (act === "refresh") {
          const fresh = await fetchState();
          if (fresh && fresh.authenticated) state = fresh;
          render();
        } else if (act === "ask-redeploy") {
          confirmAction = "redeploy";
          render();
        } else if (act === "ask-rollback") {
          confirmAction = "rollback";
          render();
        } else if (act === "cancel-confirm") {
          confirmAction = null;
          render();
        } else if (act === "confirm-redeploy") {
          const res = await mutate("/_runway/toolbar/redeploy");
          if (res.ok) {
            notice = { ok: true, text: `Redeploy queued (${(res.data.id || "").slice(0, 7)})` };
            const fresh = await fetchState();
            if (fresh && fresh.authenticated) state = fresh;
            render();
          }
        } else if (act === "confirm-rollback") {
          const res = await mutate("/_runway/toolbar/rollback");
          if (res.ok) {
            notice = { ok: true, text: "Rolled back environment alias" };
            const fresh = await fetchState();
            if (fresh && fresh.authenticated) state = fresh;
            render();
          }
        } else if (act === "reconcile") {
          const res = await mutate("/_runway/toolbar/reconcile");
          if (res.ok && res.data.authenticated) {
            state = res.data;
            notice = { ok: true, text: "Status refreshed" };
            render();
          }
        } else if (act === "logs") {
          await loadLogs();
        } else if (act === "close-logs") {
          logsOpen = false;
          render();
        } else if (act === "copy-url") {
          copy(location.href, "URL");
        } else if (act === "copy-imm" && d?.immutable_url) {
          copy(d.immutable_url, "Deploy URL");
        } else if (act === "copy-id" && d?.id) {
          copy(d.id, "Deploy ID");
        } else if (act === "dock") {
          side = side === "right" ? "left" : "right";
          try { localStorage.setItem("runway-tb-side", side); } catch { /* ignore */ }
          render();
        } else if (act === "hide") {
          hostEl?.remove();
          hostEl = null;
          shadow = null;
        } else if (act === "logout") {
          await mutate("/_runway/toolbar/logout");
          hostEl?.remove();
          hostEl = null;
          shadow = null;
          state = null;
        }
      });
    });
  }

  function tryHandshake(dashboardOrigin) {
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;border:0";
    frame.setAttribute("aria-hidden", "true");
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      window.removeEventListener("message", onMsg);
      frame.remove();
    };
    const onMsg = async (ev) => {
      if (ev.origin !== dashboardOrigin || ev.source !== frame.contentWindow) return;
      if (ev.data?.type === "runway-tb-none") {
        finish();
        return;
      }
      if (ev.data?.type === "runway-tb-code" && typeof ev.data.code === "string") {
        const code = ev.data.code;
        finish();
        const r = await fetch("/_runway/toolbar/exchange", {
          method: "POST",
          credentials: "same-origin",
          headers: {
            "content-type": "application/json",
            "x-runway-toolbar": "1",
          },
          body: JSON.stringify({ code, path: location.pathname }),
        });
        if (r.ok) {
          const data = await r.json().catch(() => null);
          if (data && data.authenticated) {
            state = data;
            render();
          }
        }
      }
    };
    const timer = setTimeout(finish, 4000);
    window.addEventListener("message", onMsg);
    frame.src = `${dashboardOrigin}/api/v1/site-toolbar/handshake?origin=${encodeURIComponent(location.origin)}`;
    (document.body || document.documentElement).appendChild(frame);
  }

  window.addEventListener("keydown", (e) => {
    if (e.altKey && e.shiftKey && e.key.toLowerCase() === "r") {
      e.preventDefault();
      if (state && state.authenticated) {
        expanded = !expanded;
        render();
      } else {
        const next = `${location.pathname}${location.search}`;
        location.href = `/_runway/toolbar/login?next=${encodeURIComponent(next)}`;
      }
    }
  });

  fetchState().then((data) => {
    if (!data) return;
    if (data.authenticated) {
      state = data;
      render();
    } else if (data.same_site && data.dashboard_origin) {
      tryHandshake(data.dashboard_origin);
    }
  }).catch(() => {});
})();
