import { create } from "zustand";
import type { QueryClient } from "@tanstack/react-query";
import { pendingSummaryKeys } from "@/lib/api/notifications";
import type { PendingSummaryData } from "@/lib/api/types";

/**
 * New orders this tab has heard about over the socket and not yet seen accepted / rejected.
 * The pending summary (server count of orders on the "new" tab) is the source of truth; these
 * entries only cover the second or two before the summary refetch catches up, and the case of
 * an older backend without the summary endpoint.
 */
export type AlarmOrder = {
  publicId: string;
  businessPublicId: string | null;
  businessType: string | null;
  addedAt: number;
};

interface NewOrderAlarmState {
  orders: Record<string, AlarmOrder>;
  /** Sound silenced by the admin; the next new order rings again. Blinking stays. */
  muted: boolean;
  setMuted: (muted: boolean) => void;
  add: (order: Omit<AlarmOrder, "addedAt">) => void;
  remove: (publicId: string) => void;
  /** Drop entries the summary already accounts for (added before `before`). */
  prune: (before: number) => void;
  reset: () => void;
}

export const useNewOrderAlarm = create<NewOrderAlarmState>((set) => ({
  orders: {},
  muted: false,
  setMuted: (muted) => set({ muted }),
  add: (order) =>
    set((s) =>
      s.orders[order.publicId]
        ? s
        : {
            orders: { ...s.orders, [order.publicId]: { ...order, addedAt: Date.now() } },
            muted: false,
          },
    ),
  remove: (publicId) =>
    set((s) => {
      if (!s.orders[publicId]) return s;
      const next = { ...s.orders };
      delete next[publicId];
      return { orders: next };
    }),
  prune: (before) =>
    set((s) => {
      const kept = Object.values(s.orders).filter((o) => o.addedAt >= before);
      if (kept.length === Object.keys(s.orders).length) return s;
      return { orders: Object.fromEntries(kept.map((o) => [o.publicId, o])) };
    }),
  reset: () => set({ orders: {}, muted: false }),
}));

/** Ids already taken off the summary count, so a later socket event doesn't subtract twice. */
const handled = new Map<string, number>();
const HANDLED_TTL_MS = 60_000;

/**
 * An order left the "new" tab (accepted, rejected or cancelled): silence it right away instead
 * of waiting for the summary refetch. `businessPublicId` lets us lower that business's count.
 */
export function resolveNewOrder(
  queryClient: QueryClient,
  publicId: string,
  businessPublicId: string | null,
) {
  const now = Date.now();
  for (const [id, at] of handled) if (now - at > HANDLED_TTL_MS) handled.delete(id);
  useNewOrderAlarm.getState().remove(publicId);
  if (!businessPublicId || handled.has(publicId)) return;
  handled.set(publicId, now);
  queryClient.setQueryData<PendingSummaryData | null>(pendingSummaryKeys.all, (prev) =>
    prev
      ? {
          ...prev,
          businesses: prev.businesses.map((b) =>
            b.business_public_id === businessPublicId && b.new_orders > 0
              ? { ...b, new_orders: b.new_orders - 1 }
              : b,
          ),
        }
      : prev,
  );
}
