import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { adminNotificationsKeys, markAdminNotificationRead } from "@/lib/api/notifications";
import { withAuthRetry } from "@/lib/api/with-auth";
import { useAuth } from "@/lib/auth";
import { useGoToBusiness } from "@/lib/business-nav";
import { subscribePushTargets, takePushTarget } from "@/lib/push/push-open";
import { disablePushRegistration, syncPushRegistration } from "@/lib/push/register";
import { setForegroundPushHandler } from "@/lib/push/web-push";
import { isAdminSocketConnected } from "@/lib/realtime/admin-orders-socket";
import { desktopAlertsState, subscribeDesktopAlerts } from "@/lib/realtime/attention";
import { refreshPendingSummarySoon, setUnreadCounts } from "@/hooks/use-cross-business";

/**
 * FCM web push for the signed-in admin. Mount once in the `_app` shell.
 * - Re-registers this browser's token on every load (tokens rotate; the user may have changed).
 * - Follows the Desktop alerts switch: on → register, off → unregister.
 * - Pushes while a tab is visible: the admin WebSocket already updates the inbox, so they are
 *   ignored unless the socket is down (then only the inbox is refreshed, no extra alert).
 */
export function useWebPush(ready: boolean) {
  const queryClient = useQueryClient();
  const userId = useAuth((s) => s.user?.publicId ?? null);

  useEffect(() => {
    if (!ready || !userId) return;
    void syncPushRegistration();
    let last = desktopAlertsState();
    return subscribeDesktopAlerts(() => {
      const next = desktopAlertsState();
      if (next === last) return;
      last = next;
      if (next === "on") void syncPushRegistration();
      else if (next === "off") void disablePushRegistration();
    });
  }, [ready, userId]);

  useEffect(
    () =>
      setForegroundPushHandler(() => {
        if (isAdminSocketConnected()) return;
        void queryClient.invalidateQueries({ queryKey: adminNotificationsKeys.all });
        refreshPendingSummarySoon(queryClient);
      }),
    [queryClient],
  );
}

/** Opens the page a clicked push notification points to (switching business if needed). */
export function usePushOpen(enabled: boolean) {
  const goTo = useGoToBusiness();
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled) return;
    const consume = () => {
      const target = takePushTarget();
      if (!target) return;
      const notificationId = target.notificationId;
      if (notificationId) {
        void withAuthRetry((t) => markAdminNotificationRead(t, notificationId))
          .then((data) => {
            setUnreadCounts(queryClient, data);
            void queryClient.invalidateQueries({
              queryKey: adminNotificationsKeys.all,
              predicate: (q) => q.queryKey[1] !== "unread-count",
            });
          })
          .catch(() => undefined);
      }
      void goTo({
        businessPublicId: target.businessPublicId,
        businessType: target.businessType,
        to: target.to,
        search: target.search,
      });
    };
    consume();
    return subscribePushTargets(consume);
  }, [enabled, goTo, queryClient]);
}
