import { Kbd } from "@/components/ui";
import { useEffect, useState } from "react";

export const GO_TO: { key: string; label: string; to: string }[] = [
  { key: "o", label: "Overview", to: "/" },
  { key: "p", label: "Projects", to: "/projects" },
  { key: "d", label: "Deployments", to: "/deployments" },
  { key: "a", label: "Activity", to: "/activity" },
  { key: "u", label: "Usage", to: "/usage" },
  { key: "n", label: "Notifications", to: "/notifications" },
  { key: "t", label: "Teams", to: "/teams" },
  { key: "s", label: "Settings", to: "/settings" },
];

function typingTarget(el: EventTarget | null): boolean {
  const node = el as HTMLElement | null;
  return !!node && (node.tagName === "INPUT" || node.tagName === "TEXTAREA" || node.isContentEditable);
}

export function Shortcuts() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        return;
      }
      if (typingTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key !== "?") return;
      if (!open && document.querySelector("[role=dialog]")) return;
      e.preventDefault();
      setOpen((v) => !v);
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("runway:shortcuts", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("runway:shortcuts", onOpen);
    };
  }, [open]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-[#0f131a]/55 px-4 pt-[16vh] backdrop-blur-[2px]"
      onMouseDown={() => setOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        className="pop-in w-full max-w-sm overflow-hidden rounded-panel bg-card shadow-float"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <span className="text-[14px] font-semibold">Keyboard shortcuts</span>
          <Kbd>esc</Kbd>
        </div>
        <ul className="px-4 py-2 text-[13.5px]">
          <li className="flex items-center justify-between py-1.5">
            <span>Find anything</span>
            <span className="flex gap-1">
              <Kbd>⌘K</Kbd>
              <Kbd>F</Kbd>
            </span>
          </li>
          <li className="flex items-center justify-between py-1.5">
            <span>Collapse sidebar</span>
            <Kbd>[</Kbd>
          </li>
          {GO_TO.map((g) => (
            <li key={g.key} className="flex items-center justify-between py-1.5">
              <span className="text-muted-foreground">Go to {g.label.toLowerCase()}</span>
              <span className="flex items-center gap-1">
                <Kbd>G</Kbd>
                <Kbd>{g.key.toUpperCase()}</Kbd>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
