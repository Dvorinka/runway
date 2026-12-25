import { GO_TO } from "@/lib/shortcuts";
import { Kbd } from "@/components/ui";
import { useEffect } from "react";

export { GO_TO };

export function Shortcuts({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-[#0f131a]/55 px-4 pt-[16vh] backdrop-blur-[2px]"
      onMouseDown={onClose}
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
          <li className="flex items-center justify-between py-1.5">
            <span>Filter deployment logs</span>
            <Kbd>/</Kbd>
          </li>
          <li className="flex items-center justify-between py-1.5">
            <span>Toggle live log follow</span>
            <Kbd>F</Kbd>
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
