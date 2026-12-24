(() => {
  const s = document.currentScript;
  if (!s) return;
  const origin = s.dataset.origin;
  const code = s.dataset.code;
  if (!origin || window.parent === window) return;
  if (code) {
    window.parent.postMessage({ type: "runway-tb-code", code }, origin);
  } else {
    window.parent.postMessage({ type: "runway-tb-none" }, origin);
  }
})();
