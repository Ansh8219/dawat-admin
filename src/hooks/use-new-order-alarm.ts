import { useEffect, useMemo } from "react";
import { usePendingSummary } from "@/hooks/use-cross-business";
import { useAuth } from "@/lib/auth";
import { useNewOrderAlarm } from "@/lib/new-order-alarm";
import { startNewOrderAlarm, stopNewOrderAlarm } from "@/lib/realtime/new-order-chime";

/** Socket entries this much older than the last summary are left to the summary. */
const SUMMARY_GRACE_MS = 5_000;
const TITLE_PREFIX = "🔔 NEW ORDER · ";

export type NewOrderAlarmBusiness = {
  businessPublicId: string | null;
  businessType: string | null;
  businessName: string | null;
  count: number;
};

export type NewOrderAlarmView = {
  total: number;
  /** Businesses with orders waiting, the current business first. */
  businesses: NewOrderAlarmBusiness[];
};

/**
 * Who is waiting to be accepted right now, across every business this admin can see:
 * the server's pending summary, topped up by socket events it hasn't caught up with yet.
 */
export function useNewOrderAlarmView(): NewOrderAlarmView {
  const { data: summary, dataUpdatedAt } = usePendingSummary();
  const local = useNewOrderAlarm((s) => s.orders);
  const currentId = useAuth((s) => s.business?.publicId ?? null);

  return useMemo(() => {
    const byBusiness = new Map<string, NewOrderAlarmBusiness>();
    for (const b of summary?.businesses ?? []) {
      if (b.new_orders <= 0) continue;
      byBusiness.set(b.business_public_id, {
        businessPublicId: b.business_public_id,
        businessType: b.business_type,
        businessName: b.business_name,
        count: b.new_orders,
      });
    }

    // Count socket orders the summary may not include yet. Per business, take whichever is
    // higher, since the summary may or may not already contain them.
    const fresh = new Map<string, NewOrderAlarmBusiness>();
    for (const o of Object.values(local)) {
      if (summary && o.addedAt < dataUpdatedAt - SUMMARY_GRACE_MS) continue;
      const key = o.businessPublicId ?? "";
      const row = fresh.get(key) ?? {
        businessPublicId: o.businessPublicId,
        businessType: o.businessType,
        businessName: null,
        count: 0,
      };
      row.count += 1;
      fresh.set(key, row);
    }
    for (const [key, row] of fresh) {
      const known = byBusiness.get(key);
      if (!known) byBusiness.set(key, row);
      else if (row.count > known.count) known.count = row.count;
    }

    const businesses = [...byBusiness.values()].sort(
      (a, b) => Number(b.businessPublicId === currentId) - Number(a.businessPublicId === currentId),
    );
    return { total: businesses.reduce((n, b) => n + b.count, 0), businesses };
  }, [summary, dataUpdatedAt, local, currentId]);
}

/**
 * Mount once in the admin layout: rings continuously and flashes the tab title while any order
 * waits to be accepted; goes quiet the moment the last one is accepted, rejected or cancelled.
 */
export function useNewOrderAlarmDriver() {
  const view = useNewOrderAlarmView();
  const { dataUpdatedAt, data: summary } = usePendingSummary();
  const prune = useNewOrderAlarm((s) => s.prune);
  const signedIn = useAuth((s) => Boolean(s.tokens?.access));
  const resetAlarm = useNewOrderAlarm((s) => s.reset);

  const muted = useNewOrderAlarm((s) => s.muted);
  const setMuted = useNewOrderAlarm((s) => s.setMuted);

  const active = signedIn && view.total > 0;
  const variant = view.businesses[0]?.businessType ?? null;

  // Mute lasts until the queue is cleared or a new order arrives (see store.add).
  useEffect(() => {
    if (!active && muted) setMuted(false);
  }, [active, muted, setMuted]);

  // Once the summary has caught up, it speaks for the socket entries.
  useEffect(() => {
    if (summary && dataUpdatedAt) prune(dataUpdatedAt - SUMMARY_GRACE_MS);
  }, [summary, dataUpdatedAt, prune]);

  useEffect(() => {
    if (!signedIn) resetAlarm();
  }, [signedIn, resetAlarm]);

  useEffect(() => {
    if (active && !muted) startNewOrderAlarm(variant);
    else stopNewOrderAlarm();
  }, [active, muted, variant]);

  // Stop on unmount (logout / leaving the admin shell).
  useEffect(() => () => stopNewOrderAlarm(), []);

  // Flash the tab title so a staffer on another tab notices too.
  useEffect(() => {
    if (!active || typeof document === "undefined") return;
    const strip = () => {
      if (document.title.includes(TITLE_PREFIX)) {
        document.title = document.title.replace(TITLE_PREFIX, "");
      }
    };
    let on = false;
    const timer = window.setInterval(() => {
      on = !on;
      if (on && !document.title.includes(TITLE_PREFIX)) {
        // Keep the "(N) " unread count (from useTabAttention) in front.
        const m = /^(\(\d+\+?\)\s)?(.*)$/.exec(document.title);
        document.title = `${m?.[1] ?? ""}${TITLE_PREFIX}${m?.[2] ?? document.title}`;
      } else if (!on) {
        strip();
      }
    }, 1_000);
    return () => {
      window.clearInterval(timer);
      strip();
    };
  }, [active]);

  return view;
}
