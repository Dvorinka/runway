import { useEffect, useState } from "react";

// Day / Night / follow the system. index.html applies the stored choice
// before first paint; this module keeps it in sync afterwards.
export type ThemePref = "system" | "light" | "dark";

const KEY = "runway-theme";
const media = () => window.matchMedia("(prefers-color-scheme: dark)");

function read(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

function apply(pref: ThemePref) {
  const dark = pref === "dark" || (pref === "system" && media().matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

export function useTheme(): [ThemePref, (p: ThemePref) => void, "light" | "dark"] {
  const [pref, setPref] = useState<ThemePref>(read);
  const [resolved, setResolved] = useState<"light" | "dark">(() =>
    document.documentElement.dataset.theme === "dark" ? "dark" : "light",
  );

  useEffect(() => {
    apply(pref);
    setResolved(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
    if (pref !== "system") return;
    const m = media();
    const onChange = () => {
      apply("system");
      setResolved(m.matches ? "dark" : "light");
    };
    m.addEventListener("change", onChange);
    return () => m.removeEventListener("change", onChange);
  }, [pref]);

  const set = (p: ThemePref) => {
    try {
      if (p === "system") localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, p);
    } catch {
      // storage blocked: the choice still applies for this page view
    }
    setPref(p);
  };

  return [pref, set, resolved];
}
