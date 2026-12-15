(() => {
  const script = document.currentScript;
  if (!script) return;

  if (script.dataset.parentOrigin) {
    window.parent.postMessage("runway-toolbar-ready", script.dataset.parentOrigin);
    return;
  }

  const project = script.dataset.project;
  const dashboard = new URL(script.src);
  if (!/^[a-zA-Z0-9_-]+$/.test(project ?? "") || window.parent !== window || dashboard.hostname === location.hostname) return;
  if (document.querySelector("iframe[data-runway-toolbar]")) return;

  const url = new URL(`/api/v1/projects/${project}/site-toolbar`, dashboard);
  url.searchParams.set("origin", location.origin);
  const frame = document.createElement("iframe");
  frame.dataset.runwayToolbar = "";
  frame.title = "Runway site toolbar";
  frame.referrerPolicy = "no-referrer";
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox");
  Object.assign(frame.style, {
    position: "fixed", right: "12px", bottom: "12px", zIndex: "2147483647",
    width: "min(310px, calc(100vw - 24px))", height: "46px",
    border: "0", visibility: "hidden", colorScheme: "dark",
  });

  const show = (event) => {
    if (event.origin !== dashboard.origin || event.source !== frame.contentWindow || event.data !== "runway-toolbar-ready") return;
    clearTimeout(timeout);
    window.removeEventListener("message", show);
    frame.style.visibility = "visible";
  };
  const timeout = setTimeout(() => {
    window.removeEventListener("message", show);
    frame.remove();
  }, 10000);
  window.addEventListener("message", show);
  frame.src = url.href;
  (document.body || document.documentElement).append(frame);
})();
