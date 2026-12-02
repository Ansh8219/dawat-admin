/* Daawat admin panel: FCM web push service worker.
 *
 * Registered by src/lib/push/web-push.ts as /firebase-messaging-sw.js?apiKey=…&projectId=…
 * (public files aren't built, so the Firebase web config comes in on the URL).
 * Background pushes are shown by the Firebase SDK. This file only routes clicks.
 *
 * Keep the compat version in step with the `firebase` npm package.
 */

/* global importScripts, firebase */

const FIREBASE_VERSION = "13.4.0";
const PUSH_OPEN_MESSAGE = "daawat:push-open";

/** Panel page for a push's `data` (all values are strings). Mirrors notificationTarget(). */
function destinationFor(data) {
  if (data.type === "counter_payment") return { to: "/pos", search: { tab: "counter" } };
  if (data.order_public_id) return { to: "/orders", search: { order: data.order_public_id } };
  // Before the hall check: table-booking pushes may also carry `booking_public_id`.
  if (data.type === "table_booking" || data.entity_type === "table_booking") {
    return { to: "/bookings", search: {} };
  }
  if (data.booking_public_id) {
    return { to: "/hall-bookings", search: { booking: data.booking_public_id } };
  }
  if (data.enquiry_public_id) return { to: "/hall-enquiries", search: {} };
  if (data.inventory_item_public_id) {
    return { to: "/inventory", search: { item: data.inventory_item_public_id } };
  }
  return { to: "/notifications", search: {} };
}

/** Real route plus `push*` markers the app uses to switch business and mark it read. */
function urlFor(data) {
  const dest = destinationFor(data);
  const params = new URLSearchParams(dest.search);
  params.set("push", "1");
  if (data.business_public_id) params.set("push_biz", data.business_public_id);
  if (data.business_type) params.set("push_biz_type", data.business_type);
  if (data.notification_public_id) params.set("push_nid", data.notification_public_id);
  return new URL(`${dest.to}?${params.toString()}`, self.location.origin).href;
}

async function openPanel(data) {
  const url = urlFor(data);
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const panels = windows.filter((c) => new URL(c.url).origin === self.location.origin);
  const tab =
    panels.find((c) => c.focused) ||
    panels.find((c) => c.visibilityState === "visible") ||
    panels[0];
  if (tab) {
    // Focus the open panel and let it navigate in-app (no reload, alarms keep running).
    try {
      await tab.focus();
    } catch (_) {
      // Focus can be refused; still hand over the target.
    }
    tab.postMessage({ type: PUSH_OPEN_MESSAGE, url });
    return;
  }
  await self.clients.openWindow(url);
}

// Must be added before firebase.messaging(): the SDK's own click handler stops propagation.
self.addEventListener("notificationclick", (event) => {
  const notification = event.notification;
  const raw = notification.data || {};
  // Notifications shown by the Firebase SDK keep the payload under FCM_MSG.
  const data = (raw.FCM_MSG && raw.FCM_MSG.data) || raw.data || raw || {};
  event.stopImmediatePropagation();
  notification.close();
  event.waitUntil(openPanel(data));
});

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

const params = new URL(self.location.href).searchParams;
const config = {
  apiKey: params.get("apiKey"),
  authDomain: params.get("authDomain"),
  projectId: params.get("projectId"),
  messagingSenderId: params.get("messagingSenderId"),
  appId: params.get("appId"),
};

if (Object.values(config).every(Boolean)) {
  importScripts(
    `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-app-compat.js`,
    `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-messaging-compat.js`,
  );
  firebase.initializeApp(config);
  // Shows background pushes (tab closed or hidden) automatically.
  firebase.messaging();
}
