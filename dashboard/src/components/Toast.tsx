import { Lamp, type Tone } from "@/components/brand";
import { cn } from "@/lib/utils";
import { useEffect, useState } from "react";

interface ToastItem {
  id: number;
  message: string;
  tone: Tone;
}

let seq = 1;
const subscribers = new Set<(item: ToastItem) => void>();

/** Announce a clearance or confirmation in the lower-right corner. */
export function toast(message: string, tone: Tone = "go"): void {
  const item: ToastItem = { id: seq++, message, tone };
  for (const fn of subscribers) fn(item);
}

export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => {
    const timers = new Map<number, number>();
    const onToast = (item: ToastItem) => {
      setItems((cur) => [...cur.slice(-2), item]);
      const t = window.setTimeout(() => {
        setItems((cur) => cur.filter((x) => x.id !== item.id));
        timers.delete(item.id);
      }, 2600);
      timers.set(item.id, t);
    };
    subscribers.add(onToast);
    return () => {
      subscribers.delete(onToast);
      for (const t of timers.values()) window.clearTimeout(t);
    };
  }, []);

  if (items.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-4 right-4 z-[60] flex max-w-xs flex-col items-end gap-2"
    >
      {items.map((it) => (
        <div
          key={it.id}
          className={cn(
            "asphalt pop-in pointer-events-auto flex items-center gap-2.5 rounded-[10px] px-3.5 py-2 text-[13px] font-medium text-[#efefed] shadow-float",
          )}
        >
          <Lamp tone={it.tone} size={7} pulse={it.tone === "intent"} />
          <span>{it.message}</span>
        </div>
      ))}
    </div>
  );
}
