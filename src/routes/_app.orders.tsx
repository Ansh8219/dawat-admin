import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useAccess } from "@/lib/access";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { DeliveryProof } from "@/components/app/delivery-proof";
import { OrderInvoices } from "@/components/app/order-invoices";
import {
  AcceptCountdownButton,
  OrderSlipBill,
  OrderSlipItems,
  OrderTypeStrip,
  PrepTimePicker,
} from "@/components/app/order-slip";
import { formatDuration, formatOrderTime, formatPlacedAt } from "@/lib/order-format";
import { adminOrdersKeys } from "@/lib/api/admin-orders-keys";
import {
  acceptAdminOrder,
  canCollectOrder,
  canHandoverOrder,
  collectAdminOrder,
  formatOrderMoney,
  getAdminOrder,
  handoverAdminOrder,
  isAppTakeawayOrder,
  isQrTableOrder,
  isPlacedStatus,
  listAdminOrders,
  markAdminOrderReady,
  orderAddressLine,
  orderBillTotal,
  orderCustomerName,
  orderItemCount,
  orderPhone,
  orderStatusLabel,
  rejectAdminOrder,
  showsSincePlacedClock,
  isOrderLate,
  sincePlacedSeconds,
  acceptSecondsLeft,
  ACCEPT_WARN_SECONDS,
  startAdminOrderPreparing,
  cancelledByLabel,
  driverCancelDues,
  formatCancelledAt,
  formatDeliveredAt,
  isAutoRefundPayment,
  isCancelledStatus,
  isOrderStatusConflict,
  isReadyTrackStatus,
  formatOrderNumber,
  orderRef,
} from "@/lib/api/orders";
import { ApiError } from "@/lib/api/types";
import type { AdminOrder, AdminOrderTab } from "@/lib/api/types";
import { withAuthRetry } from "@/lib/api/with-auth";
import { BUSINESS_ACCESS_DENIED_MESSAGE } from "@/lib/api/client";
import { isBusinessAccessDenied } from "@/lib/business-scope";
import { useAuth } from "@/lib/auth";
import { useKitchenAlerts } from "@/lib/kitchen-alerts";
import { resolveNewOrder } from "@/lib/new-order-alarm";
import { usePanelMeta } from "@/lib/use-panel";
import { cn } from "@/lib/utils";
import {
  Ban,
  Search,
  Timer,
  MapPin,
  Phone,
  Plus,
  Bell,
  Bike,
  ChefHat,
  CheckCircle2,
  XCircle,
  ChevronLeft,
  ChevronRight,
  HandPlatter,
} from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";

const ordersSearchSchema = z.object({
  /** Open this order's detail sheet (linked from invoices). */
  order: z.string().min(1).optional().catch(undefined),
});

export const Route = createFileRoute("/_app/orders")({
  component: OrdersPage,
  validateSearch: ordersSearchSchema,
  head: () => ({ meta: [{ title: "Orders — Daawat Baker's" }] }),
});

const PAGE_SIZE = 20;
const TABS: { id: AdminOrderTab; label: string; short: string }[] = [
  { id: "new", label: "New Orders", short: "New" },
  { id: "preparing", label: "Food Preparing", short: "Preparing" },
  { id: "ready", label: "Food Ready", short: "Ready" },
  { id: "past", label: "Past Orders", short: "Past" },
];

const currentBusinessId = () => useAuth.getState().business?.publicId ?? null;

function OrdersPage() {
  const manageOrders = useAccess().canManage("orders");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const meta = usePanelMeta();
  const [tab, setTab] = useState<AdminOrderTab>("new");
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [count, setCount] = useState(0);
  const [tabCounts, setTabCounts] = useState<Record<AdminOrderTab, number>>({
    new: 0,
    preparing: 0,
    ready: 0,
    past: 0,
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [loadedAt, setLoadedAt] = useState(() => Date.now());
  const [selected, setSelected] = useState<AdminOrder | null>(null);
  const [acceptTarget, setAcceptTarget] = useState<AdminOrder | null>(null);
  const [rejectTarget, setRejectTarget] = useState<AdminOrder | null>(null);
  const [prepChoice, setPrepChoice] = useState(20);
  const [prepCustom, setPrepCustom] = useState("");
  const [rejectReason, setRejectReason] = useState("");
  const [actingId, setActingId] = useState<string | null>(null);
  const [highlightedIds, setHighlightedIds] = useState<Set<string>>(() => new Set());
  const boardTick = useKitchenAlerts((s) => s.boardTick);
  const clearNewOrderBadge = useKitchenAlerts((s) => s.clearNewOrderBadge);
  const consumeHighlight = useKitchenAlerts((s) => s.consumeHighlight);
  const consumeCancelled = useKitchenAlerts((s) => s.consumeCancelled);
  const { order: orderParam } = Route.useSearch();

  const handleAuthError = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 401) {
        useAuth.getState().logout();
        void navigate({ to: "/login" });
        return true;
      }
      return false;
    },
    [navigate],
  );

  const refreshSeq = useRef(0);

  const refresh = useCallback(
    async (options?: { showLoading?: boolean }) => {
      const showLoading = options?.showLoading ?? false;
      const seq = ++refreshSeq.current;
      // Transient network failures (e.g. burst of parallel requests right after an action)
      // get one quiet retry before surfacing an error.
      const withNetworkRetry = async <T,>(fn: () => Promise<T>): Promise<T> => {
        try {
          return await fn();
        } catch (err) {
          if (err instanceof ApiError && err.code === "network_error") {
            await new Promise((resolve) => setTimeout(resolve, 600));
            return fn();
          }
          throw err;
        }
      };
      if (showLoading) {
        setLoading(true);
        setLoadError("");
      }
      try {
        const [active, ...rest] = await Promise.all([
          withNetworkRetry(() =>
            withAuthRetry((token) => listAdminOrders(token, { tab, page, page_size: PAGE_SIZE })),
          ),
          ...TABS.filter((item) => item.id !== tab).map((item) =>
            withNetworkRetry(() =>
              withAuthRetry((token) =>
                listAdminOrders(token, { tab: item.id, page: 1, page_size: 1 }),
              ),
            )
              // Badge counts are secondary: a failed count must not fail the whole board.
              // Auth failures still surface via the main request.
              .catch(() => null),
          ),
        ]);
        if (seq !== refreshSeq.current) return; // a newer refresh superseded this one
        setOrders(active.results);
        setCount(active.count ?? 0);
        setLoadedAt(Date.now());
        queryClient.setQueryData(adminOrdersKeys.board(tab, page), active);
        setTabCounts((prev) => {
          const next = { ...prev, [tab]: active.count ?? 0 };
          const otherTabs = TABS.filter((item) => item.id !== tab);
          otherTabs.forEach((item, index) => {
            next[item.id] = rest[index]?.count ?? prev[item.id];
          });
          return next;
        });
        setSelected((current) => {
          if (!current) return null;
          return active.results.find((order) => order.public_id === current.public_id) ?? current;
        });
      } catch (err) {
        if (seq !== refreshSeq.current) return;
        if (handleAuthError(err)) return;
        const message = err instanceof ApiError ? err.message : "Unable to load orders.";
        if (showLoading) setLoadError(message);
        else toast.error(message);
      } finally {
        if (seq === refreshSeq.current) setLoading(false);
      }
    },
    [tab, page, handleAuthError, queryClient],
  );

  useEffect(() => {
    void refresh({ showLoading: true });
  }, [refresh]);

  // Deep link from an invoice: /orders?order=<public_id> opens that order's sheet.
  useEffect(() => {
    if (!orderParam) return;
    let cancelled = false;
    setTab("past");
    setPage(1);
    withAuthRetry((token) => getAdminOrder(token, orderParam))
      .then((order) => {
        if (!cancelled) setSelected(order);
      })
      .catch((err) => {
        if (cancelled || handleAuthError(err)) return;
        if (isBusinessAccessDenied(err)) {
          toast.error(BUSINESS_ACCESS_DENIED_MESSAGE);
          return;
        }
        toast.error("Couldn't open that order directly. Look for it under Past Orders.");
      })
      .finally(() => {
        if (!cancelled) void navigate({ to: "/orders", search: {}, replace: true });
      });
    return () => {
      cancelled = true;
    };
  }, [orderParam, handleAuthError, navigate]);

  // Clear nav badge while staff is on the kitchen board.
  useEffect(() => {
    clearNewOrderBadge();
  }, [clearNewOrderBadge]);

  // Soft-refresh + highlight when global kitchen WS ticks (layout-owned socket).
  useEffect(() => {
    if (boardTick === 0) return;
    const cancelled = new Set(consumeCancelled());
    if (cancelled.size > 0 && tab !== "past") {
      setOrders((prev) => prev.filter((order) => !cancelled.has(order.public_id)));
      const drop = (current: AdminOrder | null) =>
        current && cancelled.has(current.public_id) ? null : current;
      setSelected(drop);
      setAcceptTarget(drop);
      setRejectTarget(drop);
    }
    void refresh({ showLoading: false });
    const highlightId = consumeHighlight();
    if (!highlightId) return;
    setHighlightedIds((prev) => {
      const next = new Set(prev);
      next.add(highlightId);
      return next;
    });
    const timer = window.setTimeout(() => {
      setHighlightedIds((prev) => {
        if (!prev.has(highlightId)) return prev;
        const next = new Set(prev);
        next.delete(highlightId);
        return next;
      });
    }, 8_000);
    return () => window.clearTimeout(timer);
  }, [boardTick, refresh, consumeHighlight, consumeCancelled, tab]);

  useEffect(() => {
    if (!showsSincePlacedClock(tab)) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [tab]);

  const filtered = useMemo(() => {
    // "#1043" and "1043" both find order 1043.
    const needle = q.trim().toLowerCase().replace(/^#\s*/, "");
    if (!needle) return orders;
    return orders.filter((order) => {
      const haystack = [
        order.order_number != null ? String(order.order_number) : "",
        order.cancel_reason ?? "",
        order.table?.table_number ?? "",
        orderCustomerName(order),
        orderPhone(order),
        orderAddressLine(order),
        order.driver?.full_name ?? "",
        order.driver?.phone ?? "",
        ...(order.items ?? []).map((item) => `${item.item_code ?? ""} ${item.name ?? ""}`),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [orders, q]);

  const totalPages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const prepMinutes = prepCustom.trim() ? Number(prepCustom) : prepChoice;
  const selectedSince = selected ? sincePlacedSeconds(selected, now, loadedAt) : null;
  const selectedLeft =
    selected && tab === "new" && isPlacedStatus(selected.status)
      ? acceptSecondsLeft(selected, now, loadedAt)
      : null;
  const selectedTimeLabel = !selected
    ? ""
    : selectedLeft != null
      ? selectedLeft > 0
        ? `Accept within ${formatDuration(selectedLeft)}`
        : "Late · 00:00"
      : showsSincePlacedClock(tab) && selectedSince != null
        ? `Since placed ${formatDuration(selectedSince)}`
        : (formatDeliveredAt(selected.delivered_at) ??
          `Placed ${formatPlacedAt(selected.created_at)}`);

  function handleActionError(err: unknown, fallback: string) {
    if (handleAuthError(err)) return;
    // Other business's order: close it and go back to the (filtered) list.
    if (isOrderStatusConflict(err) || isBusinessAccessDenied(err)) {
      toast.error(err instanceof ApiError ? err.message : fallback);
      setAcceptTarget(null);
      setRejectTarget(null);
      setSelected(null);
      void queryClient.invalidateQueries({ queryKey: adminOrdersKeys.all });
      void refresh();
      return;
    }
    toast.error(err instanceof ApiError ? err.message : fallback);
  }

  function openAccept(order: AdminOrder) {
    setPrepChoice(20);
    setPrepCustom("");
    setAcceptTarget(order);
  }

  function openReject(order: AdminOrder) {
    setRejectReason("");
    setRejectTarget(order);
    setAcceptTarget(null);
  }

  async function confirmAccept() {
    if (!acceptTarget) return;
    if (!Number.isInteger(prepMinutes) || prepMinutes < 1) {
      toast.error("Preparation time must be at least 1 minute.");
      return;
    }
    setActingId(acceptTarget.public_id);
    try {
      await withAuthRetry((token) => acceptAdminOrder(token, acceptTarget.public_id, prepMinutes));
      resolveNewOrder(queryClient, acceptTarget.public_id, currentBusinessId());
      toast.success(`${orderRef(acceptTarget.order_number)} accepted · prep ${prepMinutes} min`);
      setAcceptTarget(null);
      setSelected(null);
      setTab("preparing");
      setPage(1);
      void queryClient.invalidateQueries({ queryKey: adminOrdersKeys.all });
      if (tab === "preparing" && page === 1) void refresh();
    } catch (err) {
      handleActionError(err, "Unable to accept order");
    } finally {
      setActingId(null);
    }
  }

  async function confirmReject() {
    if (!rejectTarget) return;
    if (rejectReason.trim().length > 255) {
      toast.error("Reason must be 255 characters or less.");
      return;
    }
    setActingId(rejectTarget.public_id);
    try {
      await withAuthRetry((token) => rejectAdminOrder(token, rejectTarget.public_id, rejectReason));
      if (isPlacedStatus(rejectTarget.status)) {
        resolveNewOrder(queryClient, rejectTarget.public_id, currentBusinessId());
      }
      toast.success(`${orderRef(rejectTarget.order_number)} rejected`);
      setRejectTarget(null);
      setSelected(null);
      setTab("past");
      setPage(1);
      void queryClient.invalidateQueries({ queryKey: adminOrdersKeys.all });
      if (tab === "past" && page === 1) void refresh();
    } catch (err) {
      handleActionError(err, "Unable to reject order");
    } finally {
      setActingId(null);
    }
  }

  async function startPreparing(order: AdminOrder) {
    if (order.status !== "accepted") return;
    setActingId(order.public_id);
    try {
      await withAuthRetry((token) => startAdminOrderPreparing(token, order.public_id));
      toast.success(`${orderRef(order.order_number)} started preparing`);
      setSelected(null);
      setTab("preparing");
      setPage(1);
      void queryClient.invalidateQueries({ queryKey: adminOrdersKeys.all });
      if (tab === "preparing" && page === 1) void refresh();
    } catch (err) {
      handleActionError(err, "Unable to start preparing");
    } finally {
      setActingId(null);
    }
  }

  async function markReady(order: AdminOrder) {
    if (order.status !== "preparing") return;
    setActingId(order.public_id);
    try {
      await withAuthRetry((token) => markAdminOrderReady(token, order.public_id));
      toast.success(`${orderRef(order.order_number)} marked ready`);
      setSelected(null);
      setTab("ready");
      setPage(1);
      void queryClient.invalidateQueries({ queryKey: adminOrdersKeys.all });
      if (tab === "ready" && page === 1) void refresh();
    } catch (err) {
      handleActionError(err, "Unable to mark order ready");
    } finally {
      setActingId(null);
    }
  }

  /** QR table order handed to the guest → delivered; invoice is issued now. */
  async function handover(order: AdminOrder) {
    if (!canHandoverOrder(order)) return;
    setActingId(order.public_id);
    try {
      await withAuthRetry((token) => handoverAdminOrder(token, order.public_id));
      toast.success(`${orderRef(order.order_number)} handed over · invoice created`);
      setOrders((prev) => prev.filter((o) => o.public_id !== order.public_id));
      setCount((c) => Math.max(0, c - 1));
      setSelected(null);
      void queryClient.invalidateQueries({ queryKey: adminOrdersKeys.all });
      void refresh();
    } catch (err) {
      handleActionError(err, "Unable to hand over order");
    } finally {
      setActingId(null);
    }
  }

  /** App takeaway: customer picks up at the counter → delivered; invoice issued. */
  async function markCollected(order: AdminOrder) {
    if (!canCollectOrder(order)) return;
    setActingId(order.public_id);
    try {
      await withAuthRetry((token) => collectAdminOrder(token, order.public_id));
      toast.success(`${orderRef(order.order_number)} collected · invoice created`);
      setOrders((prev) => prev.filter((o) => o.public_id !== order.public_id));
      setCount((c) => Math.max(0, c - 1));
      setSelected(null);
      void queryClient.invalidateQueries({ queryKey: adminOrdersKeys.all });
      void refresh();
    } catch (err) {
      handleActionError(err, "Unable to mark order collected");
    } finally {
      setActingId(null);
    }
  }

  return (
    <div className="flex min-h-full flex-col bg-muted/20">
      <header className="sticky top-0 z-20 border-b border-border/80 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Orders</h1>
              {tabCounts.new > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">
                  <Bell className="h-3 w-3 animate-pulse" />
                  {tabCounts.new} new
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">{meta.label} · kitchen board</p>
          </div>

          <Button
            className={cn("rounded-lg gap-2", !manageOrders && "hidden")}
            onClick={() => void navigate({ to: "/pos" })}
          >
            <Plus className="h-4 w-4" />
            New Order
          </Button>
        </div>

        <div className="flex items-end gap-1 overflow-x-auto px-4 sm:px-6 lg:px-8">
          {TABS.map((item) => {
            const active = tab === item.id;
            const tabCount = tabCounts[item.id];
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setPage(1);
                }}
                className={cn(
                  "relative flex shrink-0 items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold transition-colors",
                  active
                    ? "border-primary text-primary"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                  item.id === "new" && tabCount > 0 && !active && "text-primary",
                )}
              >
                {item.id === "new" && tabCount > 0 && <Bell className="h-4 w-4" />}
                {item.id === "preparing" && <ChefHat className="h-4 w-4" />}
                <span className="hidden sm:inline">{item.label}</span>
                <span className="sm:hidden">{item.short}</span>
                <span
                  className={cn(
                    "inline-flex min-w-5 items-center justify-center rounded-full px-2 py-0.5 text-[11px] font-semibold",
                    active
                      ? "bg-primary text-primary-foreground"
                      : item.id === "new" && tabCount > 0
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted text-muted-foreground",
                  )}
                >
                  {tabCount}
                </span>
              </button>
            );
          })}
        </div>
      </header>

      <div className="flex flex-1 flex-col gap-4 p-4 sm:p-6 lg:p-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-end">
          <div className="relative w-full max-w-xs">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Search this page…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="rounded-lg border-border/80 bg-card pl-9"
            />
          </div>
        </div>

        {tab === "new" && tabCounts.new > 0 && (
          <div className="flex items-center gap-3 rounded-2xl border border-primary/30 bg-primary/8 px-4 py-3 text-sm">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-primary text-primary-foreground">
              <Bell className="h-4 w-4 animate-pulse" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-foreground">
                {tabCounts.new} new {tabCounts.new === 1 ? "order" : "orders"} waiting
              </div>
              <div className="text-xs text-muted-foreground">
                Accept quickly to keep prep times accurate
              </div>
            </div>
          </div>
        )}

        {loading ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 py-24 text-muted-foreground">
            <p className="text-sm">Loading orders…</p>
          </div>
        ) : loadError ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 py-24 text-center">
            <div className="max-w-md rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {loadError}
            </div>
            <Button
              type="button"
              variant="outline"
              className="rounded-lg"
              onClick={() => void refresh({ showLoading: true })}
            >
              Try again
            </Button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card px-6 py-20 text-center">
            <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-muted">
              <ChefHat className="h-7 w-7 text-muted-foreground" />
            </div>
            <h2 className="text-lg font-semibold">
              {tab === "new"
                ? "No new orders"
                : `No ${TABS.find((item) => item.id === tab)?.label.toLowerCase()}`}
            </h2>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">
              {tab === "new"
                ? "Incoming orders will appear here for accept / reject."
                : "Orders in this stage will show up as kitchen tickets."}
            </p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
              {filtered.map((order) => (
                <OrderTicket
                  key={order.public_id}
                  order={order}
                  tab={tab}
                  now={now}
                  loadedAt={loadedAt}
                  busy={actingId === order.public_id}
                  highlighted={highlightedIds.has(order.public_id)}
                  onOpen={() => setSelected(order)}
                  onAccept={() => openAccept(order)}
                  onReject={() => openReject(order)}
                  onStartPreparing={() => void startPreparing(order)}
                  onReady={() => void markReady(order)}
                  onHandover={() => void handover(order)}
                  onCollect={() => void markCollected(order)}
                />
              ))}
            </div>
            {count > PAGE_SIZE && (
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-muted-foreground">
                  Page {safePage} of {totalPages} · {count} orders
                </p>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="rounded-lg"
                    disabled={safePage <= 1}
                    onClick={() => setPage((current) => Math.max(1, current - 1))}
                  >
                    <ChevronLeft className="h-4 w-4" /> Prev
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="rounded-lg"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((current) => current + 1)}
                  >
                    Next <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <Dialog open={!!acceptTarget} onOpenChange={(open) => !open && setAcceptTarget(null)}>
        <DialogContent className="rounded-2xl sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Accept order</DialogTitle>
          </DialogHeader>
          {acceptTarget && (
            <div className="space-y-4">
              <div className="rounded-lg border bg-muted/30 p-3">
                <div className="text-sm font-semibold">{orderRef(acceptTarget.order_number)}</div>
                <div className="text-xs text-muted-foreground">
                  {orderCustomerName(acceptTarget)} · {orderItemCount(acceptTarget)}{" "}
                  {orderItemCount(acceptTarget) === 1 ? "item" : "items"} ·{" "}
                  {formatOrderMoney(orderBillTotal(acceptTarget))}
                </div>
              </div>
              <PrepTimePicker
                choice={prepChoice}
                custom={prepCustom}
                onChoice={setPrepChoice}
                onCustom={setPrepCustom}
              />
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  className="flex-1 rounded-lg text-destructive hover:bg-destructive/10"
                  disabled={actingId === acceptTarget.public_id}
                  onClick={() => openReject(acceptTarget)}
                >
                  Reject
                </Button>
                <Button
                  className="flex-[1.4] rounded-lg"
                  disabled={actingId === acceptTarget.public_id}
                  onClick={() => void confirmAccept()}
                >
                  {actingId === acceptTarget.public_id
                    ? "Accepting…"
                    : `Accept · ${prepMinutes || "—"} min`}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!rejectTarget} onOpenChange={(open) => !open && setRejectTarget(null)}>
        <DialogContent className="rounded-2xl sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              Reject{" "}
              {rejectTarget?.order_number != null
                ? `order ${formatOrderNumber(rejectTarget.order_number)}`
                : "order"}
            </DialogTitle>
          </DialogHeader>
          {rejectTarget && (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Only a new order can be rejected. Reason is optional, up to 255 characters.
              </p>
              {isAutoRefundPayment(rejectTarget.payment_method) && (
                <p className="rounded-lg border border-info/30 bg-info/10 px-3 py-2 text-sm text-info">
                  Customer will be refunded automatically (wallet: instantly, online: 5–7 working
                  days).
                </p>
              )}
              <Textarea
                value={rejectReason}
                maxLength={255}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Out of stock"
                className="min-h-24 rounded-lg"
              />
              <div className="flex justify-end text-[11px] text-muted-foreground">
                {rejectReason.length}/255
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  className="flex-1 rounded-lg"
                  onClick={() => setRejectTarget(null)}
                >
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  className="flex-1 rounded-lg"
                  disabled={actingId === rejectTarget.public_id}
                  onClick={() => void confirmReject()}
                >
                  {actingId === rejectTarget.public_id ? "Rejecting…" : "Reject order"}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Sheet open={!!selected} onOpenChange={(open) => !open && setSelected(null)}>
        <SheetContent className="w-full overflow-y-auto px-4 pb-6 sm:max-w-lg">
          {selected && (
            <>
              <SheetHeader>
                <SheetTitle className="flex items-center justify-between gap-3 pr-6">
                  <span>Order details</span>
                  <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium">
                    {orderStatusLabel(selected.status)}
                  </span>
                </SheetTitle>
              </SheetHeader>
              <div className="mt-4 space-y-4">
                <div className="overflow-hidden rounded-xl border bg-card">
                  <OrderTypeStrip order={selected} />
                  <div className="space-y-3 p-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b pb-3">
                      <div className="text-sm text-muted-foreground">
                        Order{" "}
                        <span className="font-semibold text-foreground">
                          {formatOrderNumber(selected.order_number)}
                        </span>
                        <span className="mx-2 text-border">|</span>
                        {formatOrderTime(selected.created_at)}
                      </div>
                      <div className="text-[11px] font-medium text-muted-foreground">
                        {selectedTimeLabel}
                      </div>
                    </div>
                    <div>
                      <div className="font-semibold">{orderCustomerName(selected)}</div>
                      <div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                        <Phone className="h-3 w-3" /> {orderPhone(selected)}
                      </div>
                      {selected.address?.formatted_address && (
                        <div className="mt-1 flex items-start gap-1 text-xs text-muted-foreground">
                          <MapPin className="mt-0.5 h-3 w-3 shrink-0" />
                          {selected.address.formatted_address}
                          {selected.address.address_type
                            ? ` · ${selected.address.address_type}`
                            : ""}
                        </div>
                      )}
                    </div>
                    <div className="border-t pt-3">
                      <OrderSlipItems order={selected} large />
                    </div>
                    <div className="border-t pt-3">
                      <OrderSlipBill order={selected} />
                    </div>
                  </div>
                </div>

                {isReadyTrackStatus(selected.status) && <ReadyTrack order={selected} />}

                <DeliveryProof order={selected} />

                {isCancelledStatus(selected.status) && (
                  <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CancelledBadge order={selected} />
                      {formatCancelledAt(selected.cancelled_at) && (
                        <span className="text-xs text-muted-foreground">
                          {formatCancelledAt(selected.cancelled_at)}
                        </span>
                      )}
                    </div>
                    <div className="mt-2">
                      {selected.cancel_reason?.trim() || (
                        <span className="text-muted-foreground">No reason given</span>
                      )}
                    </div>
                    {selected.cancelled_by === "driver" && (
                      <div className="mt-3 border-t border-destructive/20 pt-3">
                        <div className="text-[11px] font-semibold text-muted-foreground">
                          Assigned driver
                        </div>
                        {selected.driver ? (
                          <DriverRow driver={selected.driver} />
                        ) : (
                          <div className="mt-1 text-xs text-muted-foreground">Not available</div>
                        )}
                      </div>
                    )}
                    <CustomerDues order={selected} className="mt-3" />
                  </div>
                )}

                {selected.reject_reason && (
                  <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
                    <div className="text-xs font-semibold text-destructive">Reject reason</div>
                    <div className="mt-1">{selected.reject_reason}</div>
                  </div>
                )}

                <div className={cn("flex flex-wrap gap-2", !manageOrders && "hidden")}>
                  {isPlacedStatus(selected.status) && (
                    <AcceptCountdownButton
                      order={selected}
                      now={now}
                      loadedAt={loadedAt}
                      busy={actingId === selected.public_id}
                      onClick={() => openAccept(selected)}
                      className="min-w-48 flex-[2]"
                    />
                  )}
                  {selected.status === "accepted" && (
                    <Button className="rounded-lg" onClick={() => void startPreparing(selected)}>
                      Start preparing
                    </Button>
                  )}
                  {selected.status === "preparing" && (
                    <Button className="rounded-lg" onClick={() => void markReady(selected)}>
                      Mark ready
                    </Button>
                  )}
                  {canHandoverOrder(selected) && (
                    <Button
                      className="gap-2 rounded-lg"
                      disabled={actingId === selected.public_id}
                      onClick={() => void handover(selected)}
                    >
                      <HandPlatter className="h-4 w-4" />
                      {actingId === selected.public_id ? "Handing over…" : "Hand over"}
                    </Button>
                  )}
                  {canCollectOrder(selected) && (
                    <Button
                      className="gap-2 rounded-lg"
                      disabled={actingId === selected.public_id}
                      onClick={() => void markCollected(selected)}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {actingId === selected.public_id ? "Collecting…" : "Mark collected"}
                    </Button>
                  )}
                  {isPlacedStatus(selected.status) && (
                    <Button
                      variant="outline"
                      className="order-first h-auto flex-1 rounded-lg border-destructive/40 py-3 text-destructive hover:bg-destructive/10"
                      onClick={() => openReject(selected)}
                    >
                      Reject
                    </Button>
                  )}
                </div>

                {selected.status === "delivered" && (
                  <OrderInvoices orderPublicId={selected.public_id} />
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function OrderTicket({
  order,
  tab,
  now,
  loadedAt,
  busy,
  highlighted,
  onOpen,
  onAccept,
  onReject,
  onStartPreparing,
  onReady,
  onHandover,
  onCollect,
}: {
  order: AdminOrder;
  tab: AdminOrderTab;
  now: number;
  loadedAt: number;
  busy: boolean;
  highlighted?: boolean;
  onOpen: () => void;
  onAccept: () => void;
  onReject: () => void;
  onStartPreparing: () => void;
  onReady: () => void;
  onHandover: () => void;
  onCollect: () => void;
}) {
  const manageOrders = useAccess().canManage("orders");
  const isPlaced = isPlacedStatus(order.status);
  const isAccepted = order.status === "accepted";
  const isPreparing = order.status === "preparing";
  const isReadyTrack = isReadyTrackStatus(order.status);
  const isRejected = order.status === "rejected";
  const isDelivered = order.status === "delivered" || order.status === "past";
  const isCancelled = isCancelledStatus(order.status);
  const liveClock = showsSincePlacedClock(tab);
  const waiting = liveClock ? sincePlacedSeconds(order, now, loadedAt) : null;
  const isLate = isOrderLate(order, tab, now, loadedAt);
  // New orders count DOWN to the accept deadline; other tabs keep the "since placed" clock.
  const acceptLeft = tab === "new" && isPlaced ? acceptSecondsLeft(order, now, loadedAt) : null;
  const acceptWarn = acceptLeft != null && !isLate && acceptLeft <= ACCEPT_WARN_SECONDS;
  const closedAt = formatDeliveredAt(order.delivered_at) ?? formatCancelledAt(order.cancelled_at);
  const address = order.address?.formatted_address?.trim() || orderAddressLine(order);
  const itemCount = orderItemCount(order);
  const canHandover = canHandoverOrder(order);
  const canCollect = canCollectOrder(order);

  return (
    <article
      className={cn(
        "flex flex-col overflow-hidden rounded-2xl border bg-card shadow-soft transition-[color,background-color,border-color,box-shadow] hover:shadow-elevated",
        isPlaced && "border-primary/45 ring-1 ring-primary/15",
        highlighted && "border-primary ring-2 ring-primary/40",
        isPreparing && !isLate && "border-success/50",
        isLate && "order-late-blink border-destructive ring-1 ring-destructive/40",
      )}
    >
      <OrderTypeStrip order={order} />

      <button type="button" onClick={onOpen} className="flex flex-1 flex-col p-5 text-left sm:p-6">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-semibold text-foreground">
                {orderStatusLabel(order.status)}
              </span>
              <span className="text-sm text-muted-foreground">
                Order{" "}
                <span className="text-lg font-semibold text-foreground">
                  {formatOrderNumber(order.order_number)}
                </span>
                <span className="mx-2 text-border">|</span>
                {formatOrderTime(order.created_at)}
              </span>
            </div>
            <div className="text-xs text-muted-foreground">
              {itemCount} {itemCount === 1 ? "item" : "items"}
              {order.preparation_minutes != null ? ` · prep ${order.preparation_minutes} min` : ""}
            </div>
          </div>

          {liveClock && waiting != null ? (
            <div
              className={cn(
                "flex shrink-0 flex-col items-end rounded-lg px-3 py-2",
                isLate
                  ? "bg-destructive text-destructive-foreground"
                  : acceptWarn
                    ? "bg-warning text-warning-foreground"
                    : "bg-muted/80 text-foreground",
              )}
            >
              <div className="flex items-center gap-1 text-[11px] font-semibold opacity-70">
                <Timer className="h-3 w-3" />
                {isLate ? "Late" : acceptLeft != null ? "Accept within" : "Since placed"}
              </div>
              <div className="font-mono text-lg font-semibold tabular-nums leading-none">
                {formatDuration(acceptLeft ?? waiting)}
              </div>
            </div>
          ) : closedAt ? (
            <div className="shrink-0 rounded-lg bg-muted/80 px-3 py-2 text-right text-xs font-semibold text-foreground">
              {closedAt}
            </div>
          ) : null}
        </div>

        <div className="mt-3">
          <div className="text-base font-semibold">{orderCustomerName(order)}</div>
          <div className="mt-0.5 flex items-center gap-1 text-sm text-muted-foreground">
            <Phone className="h-3 w-3" />
            {orderPhone(order)}
          </div>
          {address && (
            <div className="mt-1 line-clamp-2 flex items-start gap-1 text-sm text-muted-foreground">
              <MapPin className="mt-0.5 h-3 w-3 shrink-0" />
              {address}
            </div>
          )}
        </div>

        {isReadyTrack && <ReadyTrack order={order} compact />}

        {isCancelled && (
          <div className="mt-3 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2">
            <CancelledBadge order={order} />
            {order.cancel_reason?.trim() && (
              <div className="mt-2 line-clamp-2 text-xs text-foreground">{order.cancel_reason}</div>
            )}
            <CustomerDues order={order} className="mt-2" />
          </div>
        )}

        <div className="mt-4 border-t border-border/60 pt-4">
          <OrderSlipItems order={order} large />
        </div>

        <div className="mt-auto border-t border-dashed border-border pt-4">
          <OrderSlipBill order={order} />
        </div>
      </button>

      <div
        className={cn(
          "flex border-t border-border/70",
          isPlaced && "gap-3 p-3",
          !manageOrders && "hidden",
        )}
      >
        {isPlaced && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={onReject}
            className="h-12 flex-1 gap-2 rounded-lg border-destructive/40 text-destructive hover:bg-destructive/10"
          >
            <XCircle className="h-4 w-4" />
            Reject
          </Button>
        )}
        {isPlaced ? (
          <AcceptCountdownButton
            order={order}
            now={now}
            loadedAt={loadedAt}
            busy={busy}
            onClick={onAccept}
            className="h-12 flex-[2]"
          />
        ) : isAccepted ? (
          <button
            type="button"
            disabled={busy}
            onClick={onStartPreparing}
            className="flex flex-1 items-center justify-center gap-2 bg-info px-3 py-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-info/90 disabled:opacity-50"
          >
            {busy ? "Starting…" : "Start preparing"}
          </button>
        ) : canHandover ? (
          <button
            type="button"
            disabled={busy}
            onClick={onHandover}
            className="flex flex-1 items-center justify-center gap-2 bg-success px-3 py-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-success/90 disabled:opacity-50"
          >
            <HandPlatter className="h-4 w-4" />
            {busy ? "Handing over…" : "Hand over"}
          </button>
        ) : canCollect ? (
          <button
            type="button"
            disabled={busy}
            onClick={onCollect}
            className="flex flex-1 items-center justify-center gap-2 bg-success px-3 py-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-success/90 disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" />
            {busy ? "Collecting…" : "Mark collected"}
          </button>
        ) : isPreparing ? (
          <button
            type="button"
            disabled={busy}
            onClick={onReady}
            className="flex flex-1 items-center justify-center gap-2 bg-success px-3 py-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-success/90 disabled:opacity-50"
          >
            {busy ? "Updating…" : "Mark ready"}
          </button>
        ) : (
          <div className="flex flex-1 items-center justify-center gap-2 bg-muted/40 px-3 py-4 text-sm font-medium text-muted-foreground">
            {isRejected ? (
              <>
                <XCircle className="h-4 w-4 text-destructive" />
                Rejected
              </>
            ) : isCancelled ? (
              <>
                <Ban className="h-4 w-4 text-destructive" />
                {cancelledByLabel(order.cancelled_by)}
              </>
            ) : isReadyTrack ? (
              <>
                <Bike className="h-4 w-4 text-success" />
                {orderStatusLabel(order.status)}
              </>
            ) : (
              <>
                <CheckCircle2 className="h-4 w-4 text-success" />
                {orderStatusLabel(order.status)}
              </>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

function CancelledBadge({ order }: { order: Pick<AdminOrder, "cancelled_by"> }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-destructive/30 bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive">
      <Ban className="h-3 w-3" />
      {cancelledByLabel(order.cancelled_by)}
    </span>
  );
}

/** Dues line for a COD order the driver cancelled; renders nothing for other orders. */
function CustomerDues({ order, className }: { order: AdminOrder; className?: string }) {
  const dues = driverCancelDues(order);
  if (!dues) return null;
  return dues.kind === "unpaid" ? (
    <div className={cn("text-xs font-semibold text-destructive", className)}>
      Customer dues: {formatOrderMoney(dues.amount)} (unpaid)
    </div>
  ) : (
    <div className={cn("text-xs font-semibold text-success", className)}>Dues paid online</div>
  );
}

function DriverRow({ driver }: { driver: NonNullable<AdminOrder["driver"]> }) {
  const name = driver.full_name?.trim();
  const phone = driver.phone?.trim();
  const photo = driver.profile_picture_url;
  return (
    <div className="mt-2 flex items-center gap-3">
      {photo ? (
        <img src={photo} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />
      ) : (
        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-muted text-[11px] font-semibold text-muted-foreground">
          {driverInitials(name || "Driver")}
        </div>
      )}
      <div className="min-w-0">
        <div className="truncate text-sm font-semibold">{name || "Driver"}</div>
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <Phone className="h-3 w-3" />
          {phone || "—"}
        </div>
      </div>
    </div>
  );
}

function ReadyTrack({ order, compact = false }: { order: AdminOrder; compact?: boolean }) {
  const driver = order.driver;
  const name = driver?.full_name?.trim();
  const phone = driver?.phone?.trim();
  const photo = driver?.profile_picture_url;

  return (
    <div
      className={cn(
        "rounded-lg border border-success/25 bg-success/5",
        compact ? "mt-3 px-3 py-2" : "p-3",
      )}
    >
      <div className="text-[11px] font-semibold text-success">{orderStatusLabel(order.status)}</div>
      {isQrTableOrder(order) ? (
        <p className="mt-1 text-xs text-muted-foreground">
          {order.status === "ready_for_pickup" || order.status === "ready"
            ? order.fulfillment_type === "takeaway"
              ? "Ready at the counter. Hand over when the guest collects it."
              : "Ready to serve. Hand over once it reaches the table."
            : "With the guest."}
        </p>
      ) : isAppTakeawayOrder(order) ? (
        <p className="mt-1 text-xs text-muted-foreground">
          Ready for pickup. Mark collected when the customer takes it.
        </p>
      ) : driver ? (
        <div className="mt-2 flex items-center gap-3">
          {photo ? (
            <img src={photo} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />
          ) : (
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-success/15 text-[11px] font-semibold text-success">
              {driverInitials(name || "Driver")}
            </div>
          )}
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">{name || "Driver"}</div>
            <div className="flex items-center gap-1 text-xs text-muted-foreground">
              <Phone className="h-3 w-3" />
              {phone || "—"}
            </div>
            {order.status === "driver_assigned" && (
              <div className="text-[11px] text-muted-foreground">Accepted. Not picked up yet.</div>
            )}
          </div>
        </div>
      ) : (
        <p className="mt-1 text-xs text-muted-foreground">Waiting for a driver to pick this up.</p>
      )}
    </div>
  );
}

function driverInitials(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  const letters = parts.slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "");
  return letters.join("") || "D";
}
