import { useRouterState } from "@tanstack/react-router";
import { ArrowRight, BellRing, Volume2, VolumeX } from "lucide-react";
import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import type { NewOrderAlarmView } from "@/hooks/use-new-order-alarm";
import { BUSINESS_TAG, isBusinessType, isOtherBusiness, useGoToBusiness } from "@/lib/business-nav";
import { useNewOrderAlarm } from "@/lib/new-order-alarm";
import { isAudioUnlocked, subscribeAudioState } from "@/lib/realtime/new-order-chime";

/**
 * Blinking red bar on every admin page while an order waits to be accepted. It cannot be
 * dismissed: it goes away (and the ring stops) only when the order is accepted or rejected.
 */
export function NewOrderAlarmBanner({ view }: { view: NewOrderAlarmView }) {
  const goTo = useGoToBusiness();
  const pathname = useRouterState({ select: (r) => r.location.pathname });
  const soundOn = useSyncExternalStore(subscribeAudioState, isAudioUnlocked, () => true);
  const muted = useNewOrderAlarm((s) => s.muted);
  const setMuted = useNewOrderAlarm((s) => s.setMuted);

  if (view.total <= 0) return null;

  const multi = view.businesses.length > 1;

  return (
    <div
      className="new-order-alarm-blink border-b border-destructive/40 print:hidden"
      role="alert"
      aria-live="assertive"
    >
      {view.businesses.map((b, i) => {
        const tag = isBusinessType(b.businessType) ? BUSINESS_TAG[b.businessType] : null;
        const dest = {
          businessPublicId: b.businessPublicId,
          businessType: b.businessType,
          to: "/orders",
        };
        const here = !isOtherBusiness(dest) && pathname === "/orders";
        const label = `${b.count} new ${b.count === 1 ? "order" : "orders"} waiting to be accepted`;
        return (
          <div
            key={b.businessPublicId ?? "current"}
            className="flex items-center gap-2 px-4 py-2 text-sm sm:px-6"
          >
            <BellRing className="h-4 w-4 shrink-0 animate-bounce text-destructive" />
            <span className="min-w-0 flex-1 truncate font-semibold text-destructive">
              {multi && tag ? `${tag.emoji} ${b.businessName || tag.label}: ` : ""}
              {label}
            </span>
            {i === 0 && soundOn && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 shrink-0 gap-1 rounded-lg border-destructive/30 bg-background px-3 text-xs"
                onClick={() => setMuted(!muted)}
              >
                {muted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                {muted ? "Unmute" : "Mute"}
              </Button>
            )}
            {i === 0 && !soundOn && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 shrink-0 gap-1 rounded-lg border-destructive/30 bg-background px-3 text-xs"
                title="The browser blocks sound until you click on the page"
              >
                <VolumeX className="h-3 w-3" /> Turn on sound
              </Button>
            )}
            {!here && (
              <Button
                size="sm"
                variant="destructive"
                className="h-7 shrink-0 gap-1 rounded-lg px-3 text-xs"
                onClick={() => void goTo(dest)}
              >
                {isOtherBusiness(dest) ? "Switch & accept" : "Accept now"}
                <ArrowRight className="h-3 w-3" />
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}
