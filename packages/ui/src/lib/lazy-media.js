import { useEffect, useRef, useState } from "react";

// Signed URLs stay valid for an hour: keep them for 50 minutes so paging back,
// re-sorting or re-rendering never asks again, and share in-flight requests.
const URL_TTL_MS = 50 * 60 * 1000;
const urlCache = new Map();
const scopedCaches = new WeakMap();
const MAX_URLS = 512;
function cacheFor(scope) {
  if (!scope) return urlCache;
  if (!scopedCaches.has(scope)) scopedCaches.set(scope, new Map());
  return scopedCaches.get(scope);
}

// scope is a stable resolver function or identity object. Replace it whenever
// identity/company changes; include the file revision and variant in key.
export function cachedUrl(key, load, scope) {
  const cache = cacheFor(scope);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < URL_TTL_MS) return hit.promise;
  const promise = Promise.resolve().then(load).catch(() => null).then((url) => {
    if (!url && cache.get(key)?.promise === promise) cache.delete(key);
    return url;
  });
  for (const [id, entry] of cache) if (Date.now() - entry.at >= URL_TTL_MS) cache.delete(id);
  cache.delete(key);
  while (cache.size >= MAX_URLS) cache.delete(cache.keys().next().value);
  cache.set(key, { at: Date.now(), promise });
  return promise;
}

// True once the element is (about to be) on screen; stays true afterwards.
export function useInView(rootMargin = "200px") {
  const ref = useRef(null);
  const [inView, setInView] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const node = ref.current;
    if (inView || !node) return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setInView(true);
        observer.disconnect();
      }
    }, { rootMargin });
    observer.observe(node);
    return () => observer.disconnect();
  }, [inView, rootMargin]);
  return [ref, inView];
}

export function forgetUrl(key, scope) {
  cacheFor(scope).delete(key);
}

// One shared IntersectionObserver per margin (a grid can hold thousands of
// tiles; one observer each is costly). Unlike useInView this is NOT sticky:
// `near` flips back to false when the tile scrolls far away so the caller can
// drop the <img> and let the browser free the decoded bitmap.
const observers = new Map();
function sharedObserver(rootMargin) {
  let entry = observers.get(rootMargin);
  if (!entry) {
    const callbacks = new Map();
    const observer = new IntersectionObserver((records) => {
      for (const record of records) callbacks.get(record.target)?.(record.isIntersecting);
    }, { rootMargin });
    entry = { observer, callbacks };
    observers.set(rootMargin, entry);
  }
  return entry;
}

export function useNearViewport(rootMargin = "600px") {
  const ref = useRef(null);
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return undefined;
    const { observer, callbacks } = sharedObserver(rootMargin);
    callbacks.set(node, setNear);
    observer.observe(node);
    return () => {
      callbacks.delete(node);
      observer.unobserve(node);
    };
  }, [rootMargin]);
  return [ref, near];
}

// Coalesces single lookups into batched requests: every id asked for within
// `delay` ms goes out as one fetchMany(ids, variant) call (max `size` ids,
// the files API accepts 50). Returns (id, variant) => Promise<url | null>.
export function createUrlBatcher(fetchMany, { delay = 20, size = 50 } = {}) {
  const queues = new Map();
  const pending = new Map();
  const flush = (variant) => {
    const queue = queues.get(variant);
    queues.delete(variant);
    if (!queue) return;
    const ids = [...queue.keys()];
    for (let i = 0; i < ids.length; i += size) {
      const chunk = ids.slice(i, i + size);
      Promise.resolve().then(() => fetchMany(chunk, variant))
        .then((map) => chunk.forEach((id) => queue.get(id).forEach((waiter) => waiter.resolve(map?.[id] ?? null))))
        .catch(() => chunk.forEach((id) => queue.get(id).forEach((waiter) => waiter.resolve(null))));
    }
  };
  return (id, variant) => {
    let inFlight = pending.get(variant);
    if (!inFlight) { inFlight = new Map(); pending.set(variant, inFlight); }
    if (inFlight.has(id)) return inFlight.get(id);
    const promise = new Promise((resolve) => {
      let queue = queues.get(variant);
      if (!queue) {
        queue = new Map();
        queues.set(variant, queue);
        setTimeout(() => flush(variant), delay);
      }
      if (!queue.has(id)) queue.set(id, []);
      queue.get(id).push({ resolve });
    });
    inFlight.set(id, promise);
    promise.finally(() => {
      inFlight.delete(id);
      if (!inFlight.size) pending.delete(variant);
    });
    return promise;
  };
}
