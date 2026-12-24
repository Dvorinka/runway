(() => {
  const script = document.currentScript;
  if (!script) return;
  if (script.dataset.parentOrigin) {
    window.parent.postMessage("runway-toolbar-ready", script.dataset.parentOrigin);
    return;
  }
  if (window.parent !== window || document.querySelector("script[data-runway-toolbar-v2]")) return;
  // Delegate to the same-origin v2 toolbar loader routed by Traefik.
  const s = document.createElement("script");
  s.defer = true;
  s.dataset.runwayToolbarV2 = "";
  s.src = "/_runway/toolbar/loader.js";
  (document.head || document.documentElement).append(s);
})();

