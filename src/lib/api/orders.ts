import { apiRequest } from "./client";
import { ApiError } from "./types";
import type {
  AdminOrder,
  AdminOrderListData,
  AdminOrderListParams,
  AdminOrderStatus,
  AdminOrderTab,
} from "./types";

function normalizeOrder(order: AdminOrder): AdminOrder {
  return {
    ...order,
    payment_method: order.payment_method ?? null,
    payment_status: order.payment_status ?? null,
    subtotal: order.subtotal ?? 0,
    discount_amount: order.discount_amount ?? 0,
    coins_redeemed: order.coins_redeemed ?? 0,
    coin_discount: order.coin_discount ?? 0,
    tip_amount: order.tip_amount ?? 0,
    tip_source: order.tip_source ?? null,
    applied_offer: order.applied_offer ?? null,
    distance_km: order.distance_km ?? null,
    delivery_fee: order.delivery_fee ?? null,
    total: order.total ?? null,
    fulfillment_type: order.fulfillment_type ?? null,
    table: order.table ?? null,
    customer: order.customer ?? null,
    preparation_minutes: order.preparation_minutes ?? null,
    item_count: order.item_count ?? null,
    order_number: order.order_number ?? null,
    order_code: order.order_code ?? null,
    reject_reason: order.reject_reason ?? null,
    cancelled_at: order.cancelled_at ?? null,
    cancel_reason: order.cancel_reason ?? null,
    cancelled_by: order.cancelled_by ?? null,
    amount_due: Number(order.amount_due ?? 0) || 0,
    created_at: order.created_at ?? order.ordered_at ?? "",
    ordered_at: order.ordered_at ?? order.created_at ?? null,
    delivered_at: order.delivered_at ?? null,
    waiting_seconds: order.waiting_seconds ?? null,
    delivery_status: order.delivery_status ?? null,
    driver_accepted_at: order.driver_accepted_at ?? null,
    accepted_at: order.accepted_at ?? null,
    driver: order.driver ?? null,
    address: order.address ?? null,
    pickup: order.pickup ?? null,
    businesses: order.businesses ?? [],
    items: order.items ?? [],
    pickup_photo_url: order.pickup_photo_url ?? null,
    delivery_photo_url: order.delivery_photo_url ?? null,
    cancel_photo_url: order.cancel_photo_url ?? null,
  };
}

export function listAdminOrders(accessToken: string, params: AdminOrderListParams) {
  const qs = new URLSearchParams();
  qs.set("tab", params.tab);
  if (params.page != null) qs.set("page", String(params.page));
  if (params.page_size != null) qs.set("page_size", String(params.page_size));
  return apiRequest<AdminOrderListData>(`/api/admin/orders/?${qs.toString()}`, {
    method: "GET",
    accessToken,
  }).then((data) => ({
    ...data,
    results: (data.results ?? []).map(normalizeOrder),
  }));
}

export function acceptAdminOrder(
  accessToken: string,
  publicId: string,
  preparationMinutes: number,
) {
  return apiRequest<AdminOrder>(`/api/admin/orders/${publicId}/accept/`, {
    method: "POST",
    accessToken,
    body: { preparation_minutes: preparationMinutes },
  }).then(normalizeOrder);
}

export function rejectAdminOrder(accessToken: string, publicId: string, reason?: string) {
  const trimmed = reason?.trim() ?? "";
  return apiRequest<AdminOrder>(`/api/admin/orders/${publicId}/reject/`, {
    method: "POST",
    accessToken,
    body: { reason: trimmed ? trimmed : null },
  }).then(normalizeOrder);
}

export function markAdminOrderReady(accessToken: string, publicId: string) {
  return apiRequest<AdminOrder>(`/api/admin/orders/${publicId}/ready/`, {
    method: "POST",
    accessToken,
  }).then(normalizeOrder);
}

export function startAdminOrderPreparing(accessToken: string, publicId: string) {
  return apiRequest<AdminOrder>(`/api/admin/orders/${publicId}/preparing/`, {
    method: "POST",
    accessToken,
  }).then(normalizeOrder);
}

/**
 * POST /api/admin/orders/{public_id}/collected/ — completes a ready app takeaway
 * order (no dining table). Status → delivered; GST invoice is issued.
 */
export function collectAdminOrder(accessToken: string, publicId: string) {
  return apiRequest<AdminOrder>(`/api/admin/orders/${publicId}/collected/`, {
    method: "POST",
    accessToken,
  }).then(normalizeOrder);
}

/**
 * POST /api/admin/orders/{public_id}/handover/ — completes a ready QR table order
 * (status → delivered). The GST invoice is issued at this moment.
 */
export function handoverAdminOrder(accessToken: string, publicId: string) {
  return apiRequest<AdminOrder>(`/api/admin/orders/${publicId}/handover/`, {
    method: "POST",
    accessToken,
  }).then(normalizeOrder);
}

/**
 * There is no GET /api/admin/orders/{public_id}/ on the backend today.
 * Callers (invoice deep-link) must handle 404 and fall back to the board.
 */
export function getAdminOrder(accessToken: string, publicId: string) {
  return apiRequest<AdminOrder>(`/api/admin/orders/${publicId}/`, {
    method: "GET",
    accessToken,
  }).then(normalizeOrder);
}

/** QR table order: placed from a dining-table QR (dine-in or counter takeaway). */
export function isQrTableOrder(order: Pick<AdminOrder, "table">): boolean {
  return Boolean(order.table);
}

/**
 * App takeaway / pickup: takeaway fulfillment with no dining table.
 * Staff mark these collected at the counter (not handover, not driver).
 */
export function isAppTakeawayOrder(order: Pick<AdminOrder, "table" | "fulfillment_type">): boolean {
  return order.fulfillment_type === "takeaway" && !order.table;
}

export function isDeliveryOrder(order: Pick<AdminOrder, "fulfillment_type">): boolean {
  return order.fulfillment_type === "delivery";
}

/** Only ready QR table orders are handed over by staff. */
export function canHandoverOrder(
  order: Pick<AdminOrder, "status" | "table" | "fulfillment_type">,
): boolean {
  return isReadyForStaffComplete(order.status) && isQrTableOrder(order);
}

/** Only ready app takeaway orders are marked collected by staff. */
export function canCollectOrder(
  order: Pick<AdminOrder, "status" | "table" | "fulfillment_type">,
): boolean {
  return isReadyForStaffComplete(order.status) && isAppTakeawayOrder(order);
}

function isReadyForStaffComplete(status: string | undefined): boolean {
  return status === "ready_for_pickup" || status === "ready";
}

export function fulfillmentLabel(type: string | null | undefined): string {
  const key = type?.trim().toLowerCase();
  if (!key) return "—";
  const known: Record<string, string> = {
    delivery: "Delivery",
    pickup: "Pickup",
    dine_in: "Dine-in",
    takeaway: "Takeaway",
  };
  return known[key] ?? key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/** "Table T04 · Dine-in" for QR orders, else null. */
export function orderTableLabel(
  order: Pick<AdminOrder, "table" | "fulfillment_type">,
): string | null {
  if (!isQrTableOrder(order)) return null;
  const number = order.table?.table_number?.trim();
  const kind = order.fulfillment_type ? fulfillmentLabel(order.fulfillment_type) : "QR order";
  return number ? `Table ${number} · ${kind}` : kind;
}

/**
 * The order ID people see: "#1043". "—" when the number is missing.
 * Never falls back to `public_id` (that stays for routes, API calls and keys).
 */
export function formatOrderNumber(n: number | string | null | undefined): string {
  if (n == null) return "—";
  const value = String(n).trim().replace(/^#/, "");
  return value ? `#${value}` : "—";
}

/** "Order #1043", or just "Order" when the number is missing (toasts, alerts). */
export function orderRef(n: number | string | null | undefined): string {
  const number = formatOrderNumber(n);
  return number === "—" ? "Order" : `Order ${number}`;
}

export function isCancelledStatus(status: string | undefined): boolean {
  return status === "cancelled";
}

/** "Cancelled by driver" / "Cancelled by customer" / "Cancelled" when the server didn't say. */
export function cancelledByLabel(cancelledBy: string | null | undefined): string {
  if (cancelledBy === "driver") return "Cancelled by driver";
  if (cancelledBy === "customer") return "Cancelled by customer";
  return "Cancelled";
}

function isCashPayment(method: string | null | undefined): boolean {
  const key = method?.trim().toLowerCase();
  return key === "cod" || key === "cash";
}

/**
 * Payment line for a COD order the driver cancelled at the address: what the customer still
 * owes, or that they settled it online. Null for every other order.
 */
export function driverCancelDues(
  order: Pick<
    AdminOrder,
    "status" | "cancelled_by" | "payment_method" | "payment_status" | "amount_due"
  >,
): { kind: "unpaid"; amount: number } | { kind: "paid" } | null {
  if (!isCancelledStatus(order.status) || order.cancelled_by !== "driver") return null;
  if (!isCashPayment(order.payment_method)) return null;
  const due = order.amount_due ?? 0;
  if (due > 0) return { kind: "unpaid", amount: due };
  if (order.payment_status?.trim().toLowerCase() === "paid") return { kind: "paid" };
  return null;
}

/** Wallet / online orders are refunded automatically on reject; COD is not. */
export function isAutoRefundPayment(method: string | null | undefined): boolean {
  const key = method?.trim().toLowerCase();
  if (!key) return false;
  return key !== "cod" && key !== "cash" && key !== "pay_at_counter";
}

/** QR dine-in order the guest will pay for at the counter after handover. */
export function isPayAtCounterUnpaid(order: {
  payment_method?: string | null;
  payment_status?: string | null;
}): boolean {
  return (
    order.payment_method?.trim().toLowerCase() === "pay_at_counter" &&
    order.payment_status?.trim().toLowerCase() === "unpaid"
  );
}

/** "table01" → "Table 01". */
export function tableLabel(tableNumber: string | null | undefined): string {
  const raw = tableNumber?.trim();
  if (!raw) return "Table —";
  return raw.replace(/^table[\s_-]*/i, "Table ").replace(/^(?!Table )/, "Table ");
}

/** Staff action raced a customer cancel (or another status change). */
export function isOrderStatusConflict(err: unknown): boolean {
  return err instanceof ApiError && err.code === "invalid_order_status";
}

export function formatCancelledAt(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const time = date.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  return `Cancelled at ${time}`;
}

export function orderCustomerName(order: AdminOrder): string {
  return order.customer?.full_name?.trim() || order.address?.full_name?.trim() || "Customer";
}

export function orderPhone(order: AdminOrder): string {
  const fromAddress = order.address?.phone?.trim();
  if (fromAddress) return fromAddress;
  const code = order.customer?.country_code?.trim() ?? "";
  const number = order.customer?.phone_number?.trim() ?? "";
  const combined = `${code}${number}`.trim();
  return combined || "—";
}

export function orderAddressLine(order: AdminOrder): string {
  const address = order.address;
  if (!address) return "";
  return [address.house_flat, address.landmark, address.formatted_address]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(", ");
}

export function orderItemCount(order: AdminOrder): number {
  if (order.item_count != null) return order.item_count;
  return (order.items ?? []).reduce((sum, item) => sum + (item.quantity || 0), 0);
}

/** Admin-facing "new" tab status (DB `new` is mapped to `placed`). */
export function isPlacedStatus(status: string | undefined): boolean {
  return status === "placed" || status === "new";
}

export function isReadyTrackStatus(status: string | undefined): boolean {
  return (
    status === "ready" ||
    status === "ready_for_pickup" ||
    status === "driver_assigned" ||
    status === "driver_at_restaurant"
  );
}

/** Driver has the food: the kitchen is done, so the order sits in Past until delivered. */
export function isPickedUpStatus(status: string | undefined): boolean {
  return status === "picked_up" || status === "on_the_way";
}

/** Live countdown belongs on new and preparing only. Past `waiting_seconds` is null. */
export function showsCountdown(tab: AdminOrderTab): boolean {
  return tab === "new" || tab === "preparing";
}

export function sincePlacedSeconds(
  order: Pick<AdminOrder, "created_at" | "ordered_at" | "waiting_seconds">,
  now: number,
  loadedAt: number,
): number | null {
  const raw = order.created_at || order.ordered_at;
  const created = raw ? new Date(raw).getTime() : NaN;
  if (!Number.isNaN(created)) {
    return Math.max(0, Math.floor((now - created) / 1000));
  }
  if (order.waiting_seconds == null) return null;
  return Math.max(0, order.waiting_seconds + Math.floor((now - loadedAt) / 1000));
}

/** Un-accepted orders turn late after this many minutes (the accept countdown starts here). */
export const NEW_ORDER_LATE_MINUTES = 3;
/** Preparing orders with no prep time set turn late after this many minutes. */
export const DEFAULT_PREP_LATE_MINUTES = 30;

/** Seconds after which an active order counts as delayed (null = never late). */
export function orderLateAfterSeconds(
  order: Pick<AdminOrder, "status" | "preparation_minutes">,
  tab: AdminOrderTab,
): number | null {
  if (tab === "new") return NEW_ORDER_LATE_MINUTES * 60;
  if (tab === "preparing") {
    return (order.preparation_minutes ?? DEFAULT_PREP_LATE_MINUTES) * 60;
  }
  return null;
}

export function isOrderLate(
  order: Pick<
    AdminOrder,
    | "status"
    | "preparation_minutes"
    | "created_at"
    | "ordered_at"
    | "waiting_seconds"
    | "accepted_at"
  >,
  tab: AdminOrderTab,
  now: number,
  loadedAt: number,
): boolean {
  return orderSecondsLeft(order, tab, now, loadedAt) === 0;
}

/**
 * Countdown on the New and Preparing tabs: seconds left until the order is late, stopping
 * at 0 (null when there is no limit or the start time is unknown).
 */
export function orderSecondsLeft(
  order: Pick<
    AdminOrder,
    | "status"
    | "preparation_minutes"
    | "created_at"
    | "ordered_at"
    | "waiting_seconds"
    | "accepted_at"
  >,
  tab: AdminOrderTab,
  now: number,
  loadedAt: number,
): number | null {
  const limit = orderLateAfterSeconds(order, tab);
  if (limit == null) return null;
  // Prep timer starts when the kitchen accepted, not when the customer placed.
  const acceptedMs = order.accepted_at ? new Date(order.accepted_at).getTime() : NaN;
  const elapsed =
    tab === "preparing" && !Number.isNaN(acceptedMs)
      ? Math.max(0, Math.floor((now - acceptedMs) / 1000))
      : sincePlacedSeconds(order, now, loadedAt);
  return elapsed == null ? null : Math.max(0, limit - elapsed);
}

/** Accept countdown for a new order: seconds left, stopping at 0 (null when unknown). */
export function acceptSecondsLeft(
  order: Pick<AdminOrder, "created_at" | "ordered_at" | "waiting_seconds">,
  now: number,
  loadedAt: number,
): number | null {
  const waited = sincePlacedSeconds(order, now, loadedAt);
  return waited == null ? null : Math.max(0, NEW_ORDER_LATE_MINUTES * 60 - waited);
}

/** The countdown turns amber in its last minute. */
export const ACCEPT_WARN_SECONDS = 60;

export function orderBillTotal(order: Pick<AdminOrder, "total" | "subtotal">): number {
  return order.total ?? order.subtotal ?? 0;
}

export function formatOrderMoney(amount: number): string {
  return "₹" + amount.toLocaleString("en-IN", { maximumFractionDigits: 1 });
}

export function paymentLabel(method: string | null | undefined): string {
  if (!method?.trim()) return "—";
  const key = method.trim().toLowerCase();
  const known: Record<string, string> = {
    cod: "COD",
    online: "Online",
    wallet: "Wallet",
    upi: "UPI",
    card: "Card",
    cash: "Cash",
    pay_at_counter: "Pay at counter",
  };
  return known[key] ?? key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Display the API payment status. Delivery does not settle COD. */
export function paymentStatusLabel(status: string | null | undefined): string {
  const key = status?.trim().toLowerCase();
  if (!key) return "—";
  if (key === "unpaid") return "Unpaid";
  if (key === "pending") return "Pending";
  if (key === "paid") return "Paid";
  if (key === "failed") return "Failed";
  return key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatDeliveredAt(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const time = date.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  return `Delivered at ${time}`;
}

export function orderStatusLabel(status: AdminOrderStatus | string | undefined): string {
  switch (status) {
    case "placed":
    case "new":
      return "New";
    case "accepted":
      return "Accepted";
    case "preparing":
      return "Preparing";
    case "ready":
    case "ready_for_pickup":
      return "Ready for pickup";
    case "driver_assigned":
      return "Driver accepted";
    case "driver_at_restaurant":
      return "Driver at restaurant";
    // The trip after pickup is the customer's to track; the restaurant only sees "Picked up".
    case "picked_up":
    case "on_the_way":
      return "Picked up";
    case "rejected":
      return "Rejected";
    case "delivered":
    case "past":
      return "Delivered";
    case "cancelled":
      return "Cancelled";
    default: {
      const raw = status?.replace(/_/g, " ").trim();
      if (!raw) return "Unknown";
      return raw.replace(/\b\w/g, (c) => c.toUpperCase());
    }
  }
}

export function tabForStatus(status: string): AdminOrderTab | null {
  if (isPlacedStatus(status)) return "new";
  if (status === "accepted" || status === "preparing") return "preparing";
  if (isReadyTrackStatus(status)) return "ready";
  if (
    isPickedUpStatus(status) ||
    status === "rejected" ||
    status === "delivered" ||
    status === "cancelled" ||
    status === "past"
  ) {
    return "past";
  }
  return null;
}
