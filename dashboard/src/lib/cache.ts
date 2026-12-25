import { useCallback, useEffect, useRef, useState } from "react";

interface Entry<T = unknown> {
  data: T;
  at: number;
}

const DEFAULT_TTL = 15_000;
const store = new Map<string, Entry>();
const etags = new Map<string, string>();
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

export function getEtag(key: string): string | undefined {
  return etags.get(key);
}

export function setEtag(key: string, etag: string): void {
  etags.set(key, etag);
}

export function setCache<T>(key: string, data: T): void {
  const previous = store.get(key);
  store.set(key, { data, at: Date.now() });
  // 304 refreshes preserve the same object reference; no need to re-render.
  if (!previous || !Object.is(previous.data, data)) notify(key);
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
  const flightKey = `fetch:${key}`;
  const request: Promise<T> = dedupe(flightKey, async () => {
    const data = await fetcher();
    if (inflight.get(flightKey) === request) setCache(key, data);
    return data;
  });
  return request;
}

export function invalidate(prefix?: string): void {
  for (const key of inflight.keys()) {
    const path = key.slice(key.indexOf(":") + 1);
    if (!prefix || path.startsWith(prefix)) inflight.delete(key);
  }
  if (!prefix) {
    const keys = [...new Set([...store.keys(), ...listeners.keys()])];
    store.clear();
    etags.clear();
    for (const k of keys) notify(k);
    return;
  }
  const affected = new Set<string>();
  for (const k of store.keys()) {
    if (k.startsWith(prefix)) {
      store.delete(k);
      etags.delete(k);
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

  const [snapshot, setSnapshot] = useState<{ key: string | null; data: T | undefined; error: Error | null }>(() => ({
    key,
    data: key ? peek<T>(key) : undefined,
    error: null,
  }));
  const latest = useRef<Promise<T> | null>(null);
  const data = snapshot.key === key ? snapshot.data : key ? peek<T>(key) : undefined;
  const error = snapshot.key === key ? snapshot.error : null;

  const load = useCallback(
    (force = false) => {
      if (!key || activeKey.current !== key) return;
      const request = fetchCached(key, () => fetcherRef.current(), { ttl, force });
      latest.current = request;
      request
        .then((d) => {
          if (activeKey.current !== key || latest.current !== request) return;
          setSnapshot((prev) =>
            prev.key === key && Object.is(prev.data, d) && prev.error === null
              ? prev
              : { key, data: d, error: null },
          );
        })
        .catch((e) => {
          if (activeKey.current !== key || latest.current !== request) return;
          setSnapshot((prev) => ({
            key,
            data: prev.key === key ? prev.data : peek<T>(key),
            error: e instanceof Error ? e : new Error(String(e)),
          }));
        });
    },
    [key, ttl],
  );

  useEffect(() => {
    if (!key) return;
    setSnapshot({ key, data: peek<T>(key), error: null });
    load(false);

    const onUpdate = () => {
      if (activeKey.current !== key) return;
      const next = peek<T>(key);
      if (next !== undefined)
        setSnapshot((prev) =>
          prev.key === key && Object.is(prev.data, next) && prev.error === null
            ? prev
            : { key, data: next, error: null },
        );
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

  const refresh = useCallback((force = true) => load(force), [load]);
  return { data, error, refresh };
}
