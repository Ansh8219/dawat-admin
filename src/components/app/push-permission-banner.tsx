import { BellOff, BellRing, X } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { pushSupported } from "@/lib/push/web-push";
import {
  desktopAlertsState,
  enableDesktopAlerts,
  subscribeDesktopAlerts,
  type DesktopAlertsState,
} from "@/lib/realtime/attention";

const DISMISS_KEY = "daawat-push-banner";
/** "Not now" hides the ask for a week. A dismissed "blocked" hint stays hidden. */
const ASK_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

type Dismissed = { state: "ask" | "denied"; at: number } | null;

function readDismissed(): Dismissed {
  try {
    const raw = localStorage.getItem(DISMISS_KEY);
    return raw ? (JSON.parse(raw) as Dismissed) : null;
  } catch {
    return null;
  }
}

function isHidden(state: "ask" | "denied", dismissed: Dismissed): boolean {
  if (!dismissed || dismissed.state !== state) return false;
  return state === "denied" || Date.now() - dismissed.at < ASK_SNOOZE_MS;
}

/**
 * Asks once (from a click: browsers block prompts on page load) to turn on notifications that
 * reach the admin even with the panel closed. When the browser has blocked them, shows how to
 * unblock instead of prompting again. Hidden where push can't work.
 */
export function PushPermissionBanner() {
  const state = useSyncExternalStore<DesktopAlertsState>(
    subscribeDesktopAlerts,
    desktopAlertsState,
    () => "unsupported",
  );
  const [dismissed, setDismissed] = useState<Dismissed>(readDismissed);
  const [busy, setBusy] = useState(false);

  if (!pushSupported() || (state !== "ask" && state !== "denied")) return null;
  if (isHidden(state, dismissed)) return null;

  const dismiss = () => {
    const next = { state, at: Date.now() } as const;
    try {
      localStorage.setItem(DISMISS_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    setDismissed(next);
  };

  const enable = async () => {
    setBusy(true);
    try {
      const next = await enableDesktopAlerts();
      if (next === "on") toast.success("Notifications are on for this browser");
    } finally {
      setBusy(false);
    }
  };

  const denied = state === "denied";

  return (
    <div
      className="flex items-center gap-2 border-b border-border bg-muted/40 px-4 py-2 text-xs sm:px-6 print:hidden"
      role="status"
    >
      {denied ? (
        <BellOff className="h-4 w-4 shrink-0 text-muted-foreground" />
      ) : (
        <BellRing className="h-4 w-4 shrink-0 text-primary" />
      )}
      <span className="min-w-0 flex-1 text-foreground/80">
        {denied ? (
          <>
            <span className="font-semibold text-foreground">Notifications are blocked.</span> To get
            order alerts with the panel closed, click the icon left of the address bar, set
            Notifications to Allow, then reload.
          </>
        ) : (
          <>
            <span className="font-semibold text-foreground">Get alerts with the panel closed.</span>{" "}
            New orders, cancellations, counter payments, hall enquiries and stock alerts.
          </>
        )}
      </span>
      {!denied && (
        <Button
          size="sm"
          className="h-7 shrink-0 rounded-lg px-3 text-xs"
          disabled={busy}
          onClick={() => void enable()}
        >
          Enable notifications
        </Button>
      )}
      <Button
        size="icon"
        variant="ghost"
        className="h-7 w-7 shrink-0"
        aria-label={denied ? "Dismiss" : "Not now"}
        title={denied ? "Dismiss" : "Not now"}
        onClick={dismiss}
      >
        <X className="h-4 w-4" />
      </Button>
    </div>
  );
}
