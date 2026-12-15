import { useCallback, useEffect, useRef, useState } from "react";

interface Entry<T = unknown> {
  data: T;
  at: number;
}

const DEFAULT_TTL = 15_000;
const store = new Map<string, Entry>();
const inflight = new Map<string, Promise<unknown>>();
const listeners = new Map<string, Set<() => void>>();

function notify(key: string) {
  const set = listeners.get(key);
  if (!set) return;
  for (const fn of set) fn();
}

export function peek<T>(key: string): T | undefined {
  return store.get(key)?.data as T | undefined;
}

export function setCache<T>(key: string, data: T): void {
  store.set(key, { data, at: Date.now() });
  notify(key);
}

/** Coalesce concurrent identical async requests into a single network round-trip. */
export function dedupe<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const p = fn().finally(() => {
    if (inflight.get(key) === p) inflight.delete(key);
  });
  inflight.set(key, p);
  return p;
}

export function fetchCached<T>(
  key: string,
  fetcher: () => Promise<T>,
  opts?: { ttl?: number; force?: boolean },
): Promise<T> {
  const ttl = opts?.ttl ?? DEFAULT_TTL;
  if (!opts?.force) {
    const entry = store.get(key);
    if (entry && Date.now() - entry.at < ttl) {
      return Promise.resolve(entry.data as T);
    }
  }
  return dedupe(`fetch:${key}`, async () => {
    const data = await fetcher();
    setCache(key, data);
    return data;
  });
}

export function invalidate(prefix?: string): void {
  if (!prefix) {
    const keys = [...new Set([...store.keys(), ...listeners.keys()])];
    store.clear();
    for (const k of keys) notify(k);
    return;
  }
  const affected = new Set<string>();
  for (const k of store.keys()) {
    if (k.startsWith(prefix)) {
      store.delete(k);
      affected.add(k);
    }
  }
  for (const k of listeners.keys()) {
    if (k.startsWith(prefix)) affected.add(k);
  }
  for (const k of affected) notify(k);
}

export function useCached<T>(
  key: string | null,
  fetcher: () => Promise<T>,
  opts?: { ttl?: number; interval?: number },
): { data: T | undefined; error: Error | null; refresh: (force?: boolean) => void } {
  const ttl = opts?.ttl ?? DEFAULT_TTL;
  const interval = opts?.interval;
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const activeKey = useRef(key);
  activeKey.current = key;

  const [data, setData] = useState<T | undefined>(() => (key ? peek<T>(key) : undefined));
  const [error, setError] = useState<Error | null>(null);

  const load = useCallback(
    (force = false) => {
      if (!key) return;
      fetchCached(key, () => fetcherRef.current(), { ttl, force })
        .then((d) => {
          if (activeKey.current !== key) return;
          setData(d);
          setError(null);
        })
        .catch((e) => {
          if (activeKey.current !== key) return;
          setError(e instanceof Error ? e : new Error(String(e)));
        });
    },
    [key, ttl],
  );

  useEffect(() => {
    if (!key) {
      setData(undefined);
      setError(null);
      return;
    }
    setData(peek<T>(key));
    setError(null);
    load(false);

    const onUpdate = () => {
      const next = peek<T>(key);
      if (next !== undefined) setData(next);
      else load(false);
    };
    let set = listeners.get(key);
    if (!set) {
      set = new Set();
      listeners.set(key, set);
    }
    set.add(onUpdate);

    let timer: number | undefined;
    const onVis = () => {
      if (document.visibilityState === "visible") load(false);
    };
    if (interval && interval > 0) {
      timer = window.setInterval(() => {
        if (document.visibilityState === "visible") load(true);
      }, interval);
      document.addEventListener("visibilitychange", onVis);
    }
    return () => {
      set?.delete(onUpdate);
      if (set && set.size === 0) listeners.delete(key);
      if (timer !== undefined) window.clearInterval(timer);
      if (interval && interval > 0) document.removeEventListener("visibilitychange", onVis);
    };
  }, [key, interval, load]);

  return { data, error, refresh: (force = true) => load(force) };
}
