import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useAccess } from "@/lib/access";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { OrderInvoices } from "@/components/app/order-invoices";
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
  orderTableLabel,
  isPlacedStatus,
  listAdminOrders,
  markAdminOrderReady,
  orderAddressLine,
  orderBillTotal,
  orderCustomerName,
  orderItemCount,
  orderPhone,
  orderStatusLabel,
  paymentLabel,
  paymentStatusLabel,
  isPayAtCounterUnpaid,
  rejectAdminOrder,
  showsSincePlacedClock,
  isOrderLate,
  sincePlacedSeconds,
  startAdminOrderPreparing,
  formatCancelledAt,
  formatDeliveredAt,
  isAutoRefundPayment,
  isCancelledStatus,
  isOrderStatusConflict,
  isReadyTrackStatus,
  orderDisplayCode,
} from "@/lib/api/orders";
import { ApiError } from "@/lib/api/types";
import type { AdminOrder, AdminOrderTab } from "@/lib/api/types";
import { withAuthRetry } from "@/lib/api/with-auth";
import { BUSINESS_ACCESS_DENIED_MESSAGE } from "@/lib/api/client";
import { isBusinessAccessDenied } from "@/lib/business-scope";
import { useAuth } from "@/lib/auth";
import { useKitchenAlerts } from "@/lib/kitchen-alerts";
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
  Armchair,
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
const PREP_OPTIONS = [15, 20, 25, 30, 40, 45];
const TABS: { id: AdminOrderTab; label: string; short: string }[] = [
  { id: "new", label: "New Orders", short: "New" },
  { id: "preparing", label: "Food Preparing", short: "Preparing" },
  { id: "ready", label: "Food Ready", short: "Ready" },
  { id: "past", label: "Past Orders", short: "Past" },
];

function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remain = seconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(remain).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(remain).padStart(2, "0")}`;
}

function formatPlacedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

function itemLabel(item: NonNullable<AdminOrder["items"]>[number]): string {
  const baseName = item.name?.trim() || "Item";
  const code = item.item_code?.trim();
  const name = code ? `#${code} ${baseName}` : baseName;
  const variant = item.variant_name?.trim();
  const addons = (item.addons ?? [])
    .map((addon) => addon.name?.trim())
    .filter(Boolean)
    .join(", ");
  return [variant ? `${name} (${variant})` : name, addons ? `+ ${addons}` : ""]
    .filter(Boolean)
    .join(" ");
}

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
        toast.error(
          `Couldn't open order ${orderParam.slice(0, 8)} directly. Look for it under Past Orders.`,
        );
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
    const needle = q.trim().toLowerCase();
    if (!needle) return orders;
    return orders.filter((order) => {
      const haystack = [
        order.public_id,
        order.order_code ?? "",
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
  const selectedTimeLabel = !selected
    ? ""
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
      toast.success(`${orderDisplayCode(acceptTarget)} accepted · prep ${prepMinutes} min`);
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
      toast.success(`${orderDisplayCode(rejectTarget)} rejected`);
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
      toast.success(`${orderDisplayCode(order)} started preparing`);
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
      toast.success(`${orderDisplayCode(order)} marked ready`);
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
      toast.success(`${orderDisplayCode(order)} handed over · invoice created`);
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
      toast.success(`${orderDisplayCode(order)} collected · invoice created`);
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
              <h1 className="text-xl font-bold tracking-tight sm:text-2xl">Orders</h1>
              {tabCounts.new > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold text-primary-foreground">
                  <Bell className="h-3 w-3 animate-pulse" />
                  {tabCounts.new} new
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">{meta.label} · kitchen board</p>
          </div>

          <Button
            className={cn("rounded-xl gap-2", !manageOrders && "hidden")}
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
                {item.id === "new" && tabCount > 0 && <Bell className="h-3.5 w-3.5" />}
                {item.id === "preparing" && <ChefHat className="h-3.5 w-3.5" />}
                <span className="hidden sm:inline">{item.label}</span>
                <span className="sm:hidden">{item.short}</span>
                <span
                  className={cn(
                    "inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-bold",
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
              className="rounded-xl border-border/80 bg-card pl-9"
            />
          </div>
        </div>

        {tab === "new" && tabCounts.new > 0 && (
          <div className="flex items-center gap-3 rounded-2xl border border-primary/30 bg-primary/8 px-4 py-3 text-sm">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary text-primary-foreground">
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
            <p className="animate-pulse text-sm">Loading orders…</p>
          </div>
        ) : loadError ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 py-24 text-center">
            <div className="max-w-md rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {loadError}
            </div>
            <Button
              type="button"
              variant="outline"
              className="rounded-xl"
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
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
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
                    className="rounded-xl"
                    disabled={safePage <= 1}
                    onClick={() => setPage((current) => Math.max(1, current - 1))}
                  >
                    <ChevronLeft className="h-4 w-4" /> Prev
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="rounded-xl"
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
              <div className="rounded-xl border bg-muted/30 p-3">
                <div className="text-sm font-semibold">{orderDisplayCode(acceptTarget)}</div>
                <div className="text-xs text-muted-foreground">
                  {orderCustomerName(acceptTarget)} · {orderItemCount(acceptTarget)}{" "}
                  {orderItemCount(acceptTarget) === 1 ? "item" : "items"} ·{" "}
                  {formatOrderMoney(orderBillTotal(acceptTarget))}
                </div>
              </div>
              <div>
                <div className="mb-2 text-sm font-medium">Select preparation time</div>
                <div className="grid grid-cols-3 gap-2">
                  {PREP_OPTIONS.map((minutes) => (
                    <button
                      key={minutes}
                      type="button"
                      onClick={() => {
                        setPrepChoice(minutes);
                        setPrepCustom("");
                      }}
                      className={cn(
                        "rounded-xl border py-3 text-sm font-bold transition-colors",
                        !prepCustom && prepChoice === minutes
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-card hover:border-primary/40",
                      )}
                    >
                      {minutes} min
                    </button>
                  ))}
                </div>
                <Label className="mt-3 block text-xs text-muted-foreground">Or enter minutes</Label>
                <Input
                  inputMode="numeric"
                  value={prepCustom}
                  onChange={(e) => setPrepCustom(e.target.value.replace(/[^\d]/g, ""))}
                  placeholder="At least 1"
                  className="mt-1 rounded-xl"
                />
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  className="flex-1 rounded-xl text-destructive hover:bg-destructive/10"
                  disabled={actingId === acceptTarget.public_id}
                  onClick={() => openReject(acceptTarget)}
                >
                  Reject
                </Button>
                <Button
                  className="flex-[1.4] rounded-xl"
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
            <DialogTitle>Reject order</DialogTitle>
          </DialogHeader>
          {rejectTarget && (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Only a new order can be rejected. Reason is optional, up to 255 characters.
              </p>
              {isAutoRefundPayment(rejectTarget.payment_method) && (
                <p className="rounded-xl border border-info/30 bg-info/10 px-3 py-2 text-sm text-info">
                  Customer will be refunded automatically (wallet: instantly, online: 5–7 working
                  days).
                </p>
              )}
              <Textarea
                value={rejectReason}
                maxLength={255}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Out of stock"
                className="min-h-24 rounded-xl"
              />
              <div className="flex justify-end text-[11px] text-muted-foreground">
                {rejectReason.length}/255
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  className="flex-1 rounded-xl"
                  onClick={() => setRejectTarget(null)}
                >
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  className="flex-1 rounded-xl"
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
                  <span>{orderDisplayCode(selected)}</span>
                  <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium">
                    {orderStatusLabel(selected.status)}
                  </span>
                </SheetTitle>
              </SheetHeader>
              <div className="mt-4 space-y-4">
                <div className="rounded-xl border p-3">
                  {orderTableLabel(selected) && (
                    <div className="mb-2">
                      <TableChip label={orderTableLabel(selected)!} />
                    </div>
                  )}
                  <div className="text-xs text-muted-foreground">Customer</div>
                  <div className="font-medium">{orderCustomerName(selected)}</div>
                  <div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                    <Phone className="h-3 w-3" /> {orderPhone(selected)}
                  </div>
                  {selected.address?.formatted_address && (
                    <div className="mt-1 flex items-start gap-1 text-xs text-muted-foreground">
                      <MapPin className="mt-0.5 h-3 w-3" /> {selected.address.formatted_address}
                    </div>
                  )}
                  <div className="mt-2 text-[11px] text-muted-foreground">
                    {selectedTimeLabel}
                    {selected.address?.address_type ? ` · ${selected.address.address_type}` : ""}
                  </div>
                </div>

                {isReadyTrackStatus(selected.status) && <ReadyTrack order={selected} />}

                {isCancelledStatus(selected.status) && (
                  <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CancelledBadge />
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
                  </div>
                )}

                {selected.reject_reason && (
                  <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm">
                    <div className="text-xs font-semibold uppercase text-destructive">
                      Reject reason
                    </div>
                    <div className="mt-1">{selected.reject_reason}</div>
                  </div>
                )}

                <div className={cn("flex flex-wrap gap-2", !manageOrders && "hidden")}>
                  {isPlacedStatus(selected.status) && (
                    <Button className="rounded-xl" onClick={() => openAccept(selected)}>
                      Accept
                    </Button>
                  )}
                  {selected.status === "accepted" && (
                    <Button className="rounded-xl" onClick={() => void startPreparing(selected)}>
                      Start preparing
                    </Button>
                  )}
                  {selected.status === "preparing" && (
                    <Button className="rounded-xl" onClick={() => void markReady(selected)}>
                      Mark ready
                    </Button>
                  )}
                  {canHandoverOrder(selected) && (
                    <Button
                      className="gap-2 rounded-xl"
                      disabled={actingId === selected.public_id}
                      onClick={() => void handover(selected)}
                    >
                      <HandPlatter className="h-4 w-4" />
                      {actingId === selected.public_id ? "Handing over…" : "Hand over"}
                    </Button>
                  )}
                  {canCollectOrder(selected) && (
                    <Button
                      className="gap-2 rounded-xl"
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
                      className="rounded-xl text-destructive"
                      onClick={() => openReject(selected)}
                    >
                      Reject
                    </Button>
                  )}
                </div>

                <div>
                  <div className="mb-2 text-xs font-semibold uppercase text-muted-foreground">
                    Items
                  </div>
                  <div className="space-y-1.5">
                    {(selected.items ?? []).map((item) => (
                      <div
                        key={item.public_id}
                        className="flex items-start justify-between gap-3 rounded-lg border p-2 text-sm"
                      >
                        <span className="min-w-0 break-words">
                          {item.quantity}× {itemLabel(item)}
                        </span>
                        <span className="shrink-0 font-medium">
                          {formatOrderMoney(item.line_total)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <OrderCharges order={selected} />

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

/** Payment method · status; pay-at-counter orders not yet settled get a warning badge. */
function PaymentChip({ order }: { order: AdminOrder }) {
  if (isPayAtCounterUnpaid(order)) {
    return (
      <span className="rounded-md border border-warning/40 bg-warning/15 px-2 py-0.5 text-[11px] font-semibold text-warning">
        Unpaid · Pay at counter
      </span>
    );
  }
  return (
    <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
      {paymentLabel(order.payment_method)} · {paymentStatusLabel(order.payment_status)}
    </span>
  );
}

function OrderCharges({ order }: { order: AdminOrder }) {
  const discount = order.discount_amount ?? 0;
  const tip = order.tip_amount ?? 0;
  const offerLabel = order.applied_offer?.code || order.applied_offer?.title;
  return (
    <div className="space-y-1.5 rounded-xl bg-primary/5 p-3 text-sm">
      <div className="flex items-center justify-between text-muted-foreground">
        <span>Subtotal</span>
        <span>{formatOrderMoney(order.subtotal)}</span>
      </div>
      {discount > 0 && (
        <div className="flex items-center justify-between text-muted-foreground">
          <span>Discount{offerLabel ? ` · ${offerLabel}` : ""}</span>
          <span>−{formatOrderMoney(discount)}</span>
        </div>
      )}
      <div className="flex items-center justify-between text-muted-foreground">
        <span>
          Delivery
          {order.distance_km != null ? ` · ${order.distance_km} km` : ""}
        </span>
        <span>{order.delivery_fee == null ? "—" : formatOrderMoney(order.delivery_fee)}</span>
      </div>
      {tip > 0 && (
        <div className="flex items-center justify-between text-muted-foreground">
          <span>Tip{order.tip_source ? ` · ${order.tip_source}` : ""}</span>
          <span>{formatOrderMoney(tip)}</span>
        </div>
      )}
      <div className="flex items-center justify-between border-t border-primary/15 pt-2">
        <span className="flex flex-wrap items-center gap-1.5">
          Total ·{" "}
          {isPayAtCounterUnpaid(order) ? (
            <PaymentChip order={order} />
          ) : (
            <>
              {paymentLabel(order.payment_method)} · {paymentStatusLabel(order.payment_status)}
            </>
          )}
        </span>
        <span className="text-lg font-bold text-primary">
          {formatOrderMoney(orderBillTotal(order))}
        </span>
      </div>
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
  const closedAt = formatDeliveredAt(order.delivered_at) ?? formatCancelledAt(order.cancelled_at);
  const address = order.address?.formatted_address?.trim() || orderAddressLine(order);
  const itemCount = orderItemCount(order);
  const tableLabel = orderTableLabel(order);
  const canHandover = canHandoverOrder(order);
  const canCollect = canCollectOrder(order);

  return (
    <article
      className={cn(
        "flex flex-col overflow-hidden rounded-2xl border bg-card shadow-soft transition-all hover:shadow-elevated",
        isPlaced && "border-primary/45 ring-1 ring-primary/15",
        highlighted && "border-primary ring-2 ring-primary/40 animate-pulse",
        isPreparing && !isLate && "border-success/50",
        isLate && "order-late-blink border-destructive ring-1 ring-destructive/40",
      )}
    >
      <div
        className={cn(
          "h-1 w-full",
          isPlaced && "bg-primary",
          (isAccepted || isPreparing) && "bg-info",
          isPreparing && !isLate && "bg-success",
          isLate && "bg-destructive",
          isReadyTrack && "bg-success",
          isDelivered && "bg-muted",
          (isRejected || isCancelled) && "bg-destructive/50",
        )}
      />

      <button type="button" onClick={onOpen} className="flex flex-1 flex-col p-4 text-left">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-muted px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-foreground">
                {orderStatusLabel(order.status)}
              </span>
              <span className="text-sm font-bold tracking-tight">{orderDisplayCode(order)}</span>
            </div>
            <div className="text-[11px] text-muted-foreground">
              {itemCount} {itemCount === 1 ? "item" : "items"} · {formatPlacedAt(order.created_at)}
              {order.preparation_minutes != null ? ` · prep ${order.preparation_minutes} min` : ""}
            </div>
          </div>

          {liveClock && waiting != null ? (
            <div
              className={cn(
                "flex shrink-0 flex-col items-end rounded-xl px-2.5 py-1.5",
                isLate
                  ? "bg-destructive text-destructive-foreground"
                  : "bg-muted/80 text-foreground",
              )}
            >
              <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide opacity-70">
                <Timer className="h-3 w-3" />
                {isLate ? "Late" : "Since placed"}
              </div>
              <div className="font-mono text-lg font-bold tabular-nums leading-none">
                {formatDuration(waiting)}
              </div>
            </div>
          ) : closedAt ? (
            <div className="shrink-0 rounded-xl bg-muted/80 px-2.5 py-1.5 text-right text-xs font-semibold text-foreground">
              {closedAt}
            </div>
          ) : null}
        </div>

        <div className="mt-3">
          {tableLabel && (
            <div className="mb-1.5">
              <TableChip label={tableLabel} />
            </div>
          )}
          <div className="text-sm font-semibold">{orderCustomerName(order)}</div>
          <div className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
            <Phone className="h-3 w-3" />
            {orderPhone(order)}
          </div>
          {address && (
            <div className="mt-1 line-clamp-2 flex items-start gap-1 text-xs text-muted-foreground">
              <MapPin className="mt-0.5 h-3 w-3 shrink-0" />
              {address}
            </div>
          )}
        </div>

        {isReadyTrack && <ReadyTrack order={order} compact />}

        {isCancelled && (
          <div className="mt-3 rounded-xl border border-destructive/25 bg-destructive/5 px-2.5 py-2">
            <CancelledBadge />
            {order.cancel_reason?.trim() && (
              <div className="mt-1.5 line-clamp-2 text-xs text-foreground">
                {order.cancel_reason}
              </div>
            )}
          </div>
        )}

        <div className="mt-3 space-y-1.5 border-t border-border/60 pt-3">
          {(order.items ?? []).map((item) => (
            <div key={item.public_id} className="flex items-start justify-between gap-3 text-sm">
              <span className="min-w-0 break-words text-foreground">
                <span className="mr-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded bg-muted px-1 text-xs font-bold text-muted-foreground">
                  {item.quantity}
                </span>
                {itemLabel(item)}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {formatOrderMoney(item.line_total)}
              </span>
            </div>
          ))}
        </div>

        <div className="mt-auto flex flex-wrap items-end justify-between gap-2 border-t border-border/60 pt-3">
          <PaymentChip order={order} />
          <div className="text-right">
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Total</div>
            <div className="text-lg font-bold">{formatOrderMoney(orderBillTotal(order))}</div>
            {order.delivery_fee != null && (
              <div className="text-[10px] text-muted-foreground">
                incl. delivery {formatOrderMoney(order.delivery_fee)}
                {order.distance_km != null ? ` · ${order.distance_km} km` : ""}
              </div>
            )}
          </div>
        </div>
      </button>

      <div className={cn("flex border-t border-border/70", !manageOrders && "hidden")}>
        {isPlaced && (
          <button
            type="button"
            disabled={busy}
            onClick={onReject}
            className="flex flex-1 items-center justify-center gap-1.5 bg-card px-3 py-3.5 text-sm font-bold uppercase tracking-wide text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-50"
          >
            <XCircle className="h-4 w-4" />
            Reject
          </button>
        )}
        {isPlaced ? (
          <button
            type="button"
            disabled={busy}
            onClick={onAccept}
            className="flex flex-[2] items-center justify-center gap-2 bg-primary px-3 py-3.5 text-sm font-bold uppercase tracking-wide text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
          >
            Accept
          </button>
        ) : isAccepted ? (
          <button
            type="button"
            disabled={busy}
            onClick={onStartPreparing}
            className="flex flex-1 items-center justify-center gap-2 bg-info px-3 py-3.5 text-sm font-bold uppercase tracking-wide text-primary-foreground transition-colors hover:bg-info/90 disabled:opacity-50"
          >
            {busy ? "Starting…" : "Start preparing"}
          </button>
        ) : canHandover ? (
          <button
            type="button"
            disabled={busy}
            onClick={onHandover}
            className="flex flex-1 items-center justify-center gap-2 bg-success px-3 py-3.5 text-sm font-bold uppercase tracking-wide text-primary-foreground transition-colors hover:bg-success/90 disabled:opacity-50"
          >
            <HandPlatter className="h-4 w-4" />
            {busy ? "Handing over…" : "Hand over"}
          </button>
        ) : canCollect ? (
          <button
            type="button"
            disabled={busy}
            onClick={onCollect}
            className="flex flex-1 items-center justify-center gap-2 bg-success px-3 py-3.5 text-sm font-bold uppercase tracking-wide text-primary-foreground transition-colors hover:bg-success/90 disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" />
            {busy ? "Collecting…" : "Mark collected"}
          </button>
        ) : isPreparing ? (
          <button
            type="button"
            disabled={busy}
            onClick={onReady}
            className="flex flex-1 items-center justify-center gap-2 bg-success px-3 py-3.5 text-sm font-bold uppercase tracking-wide text-primary-foreground transition-colors hover:bg-success/90 disabled:opacity-50"
          >
            {busy ? "Updating…" : "Mark ready"}
          </button>
        ) : (
          <div className="flex flex-1 items-center justify-center gap-2 bg-muted/40 px-3 py-3.5 text-sm font-medium text-muted-foreground">
            {isRejected ? (
              <>
                <XCircle className="h-4 w-4 text-destructive" />
                Rejected
              </>
            ) : isCancelled ? (
              <>
                <Ban className="h-4 w-4 text-destructive" />
                Cancelled by customer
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

function TableChip({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-info/30 bg-info/10 px-2 py-0.5 text-[11px] font-semibold text-info">
      <Armchair className="h-3 w-3" />
      {label}
    </span>
  );
}

function CancelledBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-destructive/30 bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive">
      <Ban className="h-3 w-3" />
      Cancelled by customer
    </span>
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
        "rounded-xl border border-success/25 bg-success/5",
        compact ? "mt-3 px-2.5 py-2" : "p-3",
      )}
    >
      <div className="text-[10px] font-semibold uppercase tracking-wide text-success">
        {orderStatusLabel(order.status)}
      </div>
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
        <div className="mt-2 flex items-center gap-2.5">
          {photo ? (
            <img src={photo} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />
          ) : (
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-success/15 text-[11px] font-bold text-success">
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
