// Apply the stored Day/Night choice before first paint (no flash).
// A file, not inline: the instance CSP is script-src 'self'.
(function () {
  var t = null;
  try {
    t = localStorage.getItem("runway-theme");
  } catch (e) {}
  if (t !== "light" && t !== "dark")
    t = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  document.documentElement.dataset.theme = t;
})();
