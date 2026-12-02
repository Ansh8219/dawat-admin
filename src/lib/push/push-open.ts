import type { BusinessDestination } from "@/lib/business-nav";

/**
 * Clicking a push notification lands here. The service worker (public/firebase-messaging-sw.js)
 * builds a real panel URL with markers, e.g.
 *   /orders?order=<id>&push=1&push_biz=<business>&push_biz_type=bakery&push_nid=<notification>
 * and either opens it in a new tab or posts it to an open tab. The target is queued (it may
 * belong to another business, or the admin may need to sign in first) and the app shell
 * opens it once it is ready.
 */

export type PushOpenTarget = BusinessDestination & {
  search: Record<string, string>;
  notificationId?: string;
};

/** Message the service worker posts to an already open tab. */
export const PUSH_OPEN_MESSAGE = "daawat:push-open";

const PENDING_KEY = "daawat-push-open";
const listeners = new Set<() => void>();

/** Reads a push-click URL; null when it isn't one (or not on this site). */
export function pushTargetFromUrl(href: string): PushOpenTarget | null {
  if (typeof window === "undefined") return null;
  let url: URL;
  try {
    url = new URL(href, window.location.origin);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin) return null;
  const params = url.searchParams;
  if (params.get("push") !== "1") return null;
  const search: Record<string, string> = {};
  params.forEach((value, key) => {
    if (key !== "push" && !key.startsWith("push_")) search[key] = value;
  });
  return {
    to: url.pathname || "/",
    search,
    businessPublicId: params.get("push_biz") || null,
    businessType: params.get("push_biz_type") || null,
    notificationId: params.get("push_nid") || undefined,
  };
}

export function queuePushTarget(target: PushOpenTarget) {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(target));
  } catch {
    return;
  }
  listeners.forEach((fn) => fn());
}

/** Returns and clears the queued target. */
export function takePushTarget(): PushOpenTarget | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(PENDING_KEY);
    const parsed = JSON.parse(raw) as PushOpenTarget;
    return typeof parsed?.to === "string" && parsed.to.startsWith("/") ? parsed : null;
  } catch {
    return null;
  }
}

export function subscribePushTargets(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Listens for clicks the service worker forwards to this (already open) tab. */
export function installPushOpenListener(): () => void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return () => {};
  const onMessage = (event: MessageEvent) => {
    const data = event.data as { type?: unknown; url?: unknown } | null;
    if (data?.type !== PUSH_OPEN_MESSAGE || typeof data.url !== "string") return;
    const target = pushTargetFromUrl(data.url);
    if (target) queuePushTarget(target);
  };
  navigator.serviceWorker.addEventListener("message", onMessage);
  return () => navigator.serviceWorker.removeEventListener("message", onMessage);
}
