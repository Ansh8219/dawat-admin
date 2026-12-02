import { registerPushDevice, removePushDevice } from "@/lib/api/notifications";
import { withAuthRetry } from "@/lib/api/with-auth";
import { desktopAlertsState } from "@/lib/realtime/attention";
import {
  cleanupPush,
  getPushToken,
  pushSupported,
  setPushActive,
  storedPushToken,
  waitForPushCleanup,
} from "./web-push";

let syncing: Promise<boolean> | null = null;

/**
 * Gets this browser's FCM token and upserts it for the signed-in admin
 * (PUT /api/notifications/device/). Safe to call often: on every app load, after login,
 * and when desktop alerts are turned on. Skips silently when push can't work here, the
 * permission isn't granted, or the admin turned desktop alerts off on this device.
 */
export function syncPushRegistration(): Promise<boolean> {
  if (syncing) return syncing;
  syncing = (async () => {
    if (!pushSupported() || desktopAlertsState() !== "on") return false;
    try {
      await waitForPushCleanup();
      const previous = storedPushToken();
      const token = await getPushToken();
      if (!token) return false;
      await withAuthRetry((t) => registerPushDevice(t, token));
      setPushActive(true);
      // The token rotated: drop the old one so the backend stops sending to it.
      if (previous && previous !== token) {
        void withAuthRetry((t) => removePushDevice(t, previous)).catch(() => undefined);
      }
      return true;
    } catch {
      return false;
    }
  })().finally(() => {
    syncing = null;
  });
  return syncing;
}

/** Desktop alerts turned off while signed in: stop pushes to this browser. */
export function disablePushRegistration(): Promise<void> {
  return cleanupPush((fcmToken) => withAuthRetry((t) => removePushDevice(t, fcmToken)));
}
