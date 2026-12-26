import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

/** Width and height of an element, measured before paint and kept up to date. */
export function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number, number] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState([0, 0]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setSize([el.clientWidth, el.clientHeight]);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size[0], size[1]];
}

const PHONE = "(width < 40rem)";
const watchPhone = (cb: () => void) => {
  const m = window.matchMedia(PHONE);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};

/** Below the `sm` breakpoint, for sizes that CSS cannot carry. */
export const usePhone = () => useSyncExternalStore(watchPhone, () => window.matchMedia(PHONE).matches);
