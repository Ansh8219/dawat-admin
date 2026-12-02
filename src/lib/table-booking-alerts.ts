import { create } from "zustand";

/**
 * Bumped by the admin socket on `table_booking.*` events and on reconnect; the Table Bookings
 * page refetches when `tick` changes.
 */
interface TableBookingAlertsState {
  tick: number;
  bump: () => void;
  reset: () => void;
}

export const useTableBookingAlerts = create<TableBookingAlertsState>((set) => ({
  tick: 0,
  bump: () => set((s) => ({ tick: s.tick + 1 })),
  reset: () => set({ tick: 0 }),
}));
