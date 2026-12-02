import type { MessagePayload, Messaging } from "firebase/messaging";
import { refreshAccessToken } from "@/lib/api/auth";
import { removePushDevice } from "@/lib/api/notifications";
import { ApiError } from "@/lib/api/types";

/**
 * Browser side of FCM web push: the service worker, this browser's token, and cleanup.
 * Talking to our backend (PUT) lives in ./register.ts, which needs the auth store.
 * This file must not import the auth store: the store imports it for logout.
 *
 * Never log the FCM token or the auth token.
 */

/** localStorage key for this browser's FCM token. */
export const FCM_TOKEN_KEY = "fcm_token";
const SW_PATH = "/firebase-messaging-sw.js";

type FirebaseWebConfig = {
  apiKey: string;
  authDomain: string;
  projectId: string;
  messagingSenderId: string;
  appId: string;
};

function readConfig(): { firebase: FirebaseWebConfig; vapidKey: string } | null {
  const env = import.meta.env;
  const firebase: FirebaseWebConfig = {
    apiKey: env.VITE_FIREBASE_API_KEY?.trim() ?? "",
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN?.trim() ?? "",
    projectId: env.VITE_FIREBASE_PROJECT_ID?.trim() ?? "",
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() ?? "",
    appId: env.VITE_FIREBASE_APP_ID?.trim() ?? "",
  };
  const vapidKey = env.VITE_FIREBASE_VAPID_KEY?.trim() ?? "";
  if (!vapidKey || Object.values(firebase).some((v) => !v)) return null;
  return { firebase, vapidKey };
}

/**
 * Push can work here: config present, HTTPS (or localhost), and the browser has the APIs.
 * iOS Safari only has them once the panel is installed to the Home Screen (16.4+).
 */
export function pushSupported(): boolean {
  if (typeof window === "undefined" || !readConfig()) return false;
  return (
    window.isSecureContext &&
    "Notification" in window &&
    "serviceWorker" in navigator &&
    "PushManager" in window
  );
}

// ── Active flag (token registered with the backend in this session) ──────────

let active = false;

/** True once this browser's token is registered for the signed-in admin. */
export function isPushActive(): boolean {
  return active;
}

export function setPushActive(value: boolean) {
  active = value;
}

// ── Firebase (loaded lazily, client only) ─────────────────────────────────────

type MessagingSdk = typeof import("firebase/messaging");
type Ctx = { messaging: Messaging; sdk: MessagingSdk };
let ctxPromise: Promise<Ctx | null> | null = null;

function loadMessaging(): Promise<Ctx | null> {
  const config = readConfig();
  if (!config || !pushSupported()) return Promise.resolve(null);
  ctxPromise ??= (async () => {
    const [{ getApps, initializeApp }, sdk] = await Promise.all([
      import("firebase/app"),
      import("firebase/messaging"),
    ]);
    if (!(await sdk.isSupported())) return null;
    const app = getApps()[0] ?? initializeApp(config.firebase);
    return { messaging: sdk.getMessaging(app), sdk };
  })().catch(() => null);
  return ctxPromise;
}

/** The worker reads the Firebase web config from its own URL (public files aren't built). */
function registerWorker(config: FirebaseWebConfig) {
  const qs = new URLSearchParams(config).toString();
  return navigator.serviceWorker.register(`${SW_PATH}?${qs}`, { scope: "/" });
}

let foregroundBound = false;
let foregroundHandler: ((payload: MessagePayload) => void) | null = null;

/**
 * Called for pushes that arrive while a panel tab is visible (no system notification then).
 * Returns an unsubscribe function.
 */
export function setForegroundPushHandler(fn: (payload: MessagePayload) => void): () => void {
  foregroundHandler = fn;
  return () => {
    if (foregroundHandler === fn) foregroundHandler = null;
  };
}

/**
 * Registers the worker and returns this browser's FCM token (also kept in localStorage).
 * Needs notification permission already granted; returns null otherwise.
 */
export async function getPushToken(): Promise<string | null> {
  const config = readConfig();
  if (!config || !pushSupported() || Notification.permission !== "granted") return null;
  const ctx = await loadMessaging();
  if (!ctx) return null;
  const registration = await registerWorker(config.firebase);
  const token = await ctx.sdk.getToken(ctx.messaging, {
    vapidKey: config.vapidKey,
    serviceWorkerRegistration: registration,
  });
  if (!token) return null;
  localStorage.setItem(FCM_TOKEN_KEY, token);
  if (!foregroundBound) {
    foregroundBound = true;
    ctx.sdk.onMessage(ctx.messaging, (payload) => foregroundHandler?.(payload));
  }
  return token;
}

export function storedPushToken(): string | null {
  try {
    return localStorage.getItem(FCM_TOKEN_KEY);
  } catch {
    return null;
  }
}

// ── Cleanup (logout / turning alerts off) ─────────────────────────────────────

let cleanupInFlight: Promise<void> | null = null;

/** Resolves when a running cleanup is done, so a new login doesn't race `deleteToken`. */
export function waitForPushCleanup(): Promise<void> {
  return cleanupInFlight ?? Promise.resolve();
}

/** Invalidates the token at FCM so this browser gets no more pushes. */
async function deleteBrowserToken() {
  const config = readConfig();
  if (!config || !pushSupported() || Notification.permission !== "granted") return;
  const ctx = await loadMessaging();
  if (!ctx) return;
  const registration = await navigator.serviceWorker.getRegistration("/");
  if (!registration) return;
  // deleteToken needs our worker attached; getToken does that (returns the cached token).
  await ctx.sdk.getToken(ctx.messaging, {
    vapidKey: config.vapidKey,
    serviceWorkerRegistration: registration,
  });
  await ctx.sdk.deleteToken(ctx.messaging);
}

/**
 * Stops pushes on this browser: DELETE on the backend (via `removeFromBackend`, called first
 * and with the auth it captured), then `deleteToken`, then drops `fcm_token`. Never throws;
 * callers don't wait for it, so it never blocks logout.
 */
export function cleanupPush(
  removeFromBackend: ((fcmToken: string) => Promise<unknown>) | null,
): Promise<void> {
  active = false;
  const token = storedPushToken();
  if (!token) return waitForPushCleanup();
  try {
    localStorage.removeItem(FCM_TOKEN_KEY);
  } catch {
    // ignore
  }
  // Start the DELETE right away (it carries the auth captured by the caller).
  const removed = removeFromBackend ? removeFromBackend(token).catch(() => undefined) : null;
  const previous = waitForPushCleanup();
  const run: Promise<void> = (async () => {
    await previous;
    await removed;
    await deleteBrowserToken().catch(() => undefined);
  })().finally(() => {
    if (cleanupInFlight === run) cleanupInFlight = null;
  });
  cleanupInFlight = run;
  return run;
}

/**
 * Logout variant of the backend DELETE: uses the tokens captured before the session was
 * cleared, refreshing once if the access token has expired.
 */
export function removeDeviceWithTokens(tokens: { access: string; refresh?: string | null }) {
  return async (fcmToken: string) => {
    try {
      await removePushDevice(tokens.access, fcmToken);
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 401 || !tokens.refresh) return;
      const next = await refreshAccessToken(tokens.refresh);
      await removePushDevice(next.access, fcmToken);
    }
  };
}
