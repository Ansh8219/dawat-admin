import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, MapPin, Phone, Volume2, VolumeX } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import {
  AcceptCountdownButton,
  OrderSlipBill,
  OrderSlipItems,
  OrderTypeStrip,
  PrepTimePicker,
} from "@/components/app/order-slip";
import { activeOrdersQueryKey, fetchAllOrders } from "@/hooks/use-late-order-watcher";
import { useAccess } from "@/lib/access";
import { adminOrdersKeys } from "@/lib/api/admin-orders-keys";
import {
  acceptAdminOrder,
  formatOrderMoney,
  isAutoRefundPayment,
  isDeliveryOrder,
  isOrderStatusConflict,
  isPlacedStatus,
  orderAddressLine,
  orderBillTotal,
  orderCustomerName,
  formatOrderNumber,
  orderRef,
  orderItemCount,
  orderPhone,
  rejectAdminOrder,
} from "@/lib/api/orders";
import { ApiError, type AdminOrder } from "@/lib/api/types";
import { withAuthRetry } from "@/lib/api/with-auth";
import { useAuth } from "@/lib/auth";
import { useKitchenAlerts } from "@/lib/kitchen-alerts";
import { resolveNewOrder, useNewOrderAlarm } from "@/lib/new-order-alarm";
import { formatOrderTime } from "@/lib/order-format";
import { cn } from "@/lib/utils";

type Step = "view" | "accept" | "reject";

function orderBusiness(order: AdminOrder) {
  const biz = order.businesses?.[0];
  return {
    publicId: typeof biz?.public_id === "string" ? biz.public_id : null,
    name: typeof biz?.name === "string" ? biz.name : null,
  };
}

function placedAtMs(order: AdminOrder): number {
  const t = new Date(order.created_at || order.ordered_at || "").getTime();
  return Number.isNaN(t) ? 0 : t;
}

/**
 * Zomato-style "new order" popup over every admin page. Shows each order waiting to be
 * accepted (oldest first) with its items and bill, and accepts / rejects right here.
 * ✕ hides it until the next new order; the ring and blinking bar carry on until accepted.
 */
export function NewOrderPopup() {
  const canManage = useAccess().canManage("orders");
  const signedIn = useAuth((s) => Boolean(s.tokens?.access));
  const currentBusinessId = useAuth((s) => s.business?.publicId ?? null);
  const queryClient = useQueryClient();
  const tickBoard = useKitchenAlerts((s) => s.tickBoard);
  const muted = useNewOrderAlarm((s) => s.muted);
  const setMuted = useNewOrderAlarm((s) => s.setMuted);

  const enabled = canManage && signedIn;
  const { data, dataUpdatedAt } = useQuery({
    queryKey: activeOrdersQueryKey("new"),
    queryFn: () => fetchAllOrders("new"),
    enabled,
    refetchInterval: 60_000,
    refetchIntervalInBackground: true,
  });

  /** Accepted / rejected here, hidden until the refetch drops them. */
  const [done, setDone] = useState<Set<string>>(() => new Set());
  /** Closed with ✕; a new order id opens the popup again. */
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const [index, setIndex] = useState(0);
  const [step, setStep] = useState<Step>("view");
  const [prepChoice, setPrepChoice] = useState(20);
  const [prepCustom, setPrepCustom] = useState("");
  const [reason, setReason] = useState("");
  const [acting, setActing] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const pending = useMemo(
    () =>
      (data ?? [])
        .filter((o) => isPlacedStatus(o.status) && !done.has(o.public_id))
        .sort((a, b) => placedAtMs(a) - placedAtMs(b)),
    [data, done],
  );
  const visible = useMemo(
    () => pending.filter((o) => !dismissed.has(o.public_id)),
    [pending, dismissed],
  );
  const open = enabled && visible.length > 0;
  const safeIndex = Math.min(index, Math.max(0, visible.length - 1));
  const order = visible[safeIndex] ?? null;

  // Forget ids that left the list so the sets stay small.
  useEffect(() => {
    if (!data) return;
    const live = new Set(data.map((o) => o.public_id));
    const prune = (prev: Set<string>) => {
      const next = new Set([...prev].filter((id) => live.has(id)));
      return next.size === prev.size ? prev : next;
    };
    setDone(prune);
    setDismissed(prune);
  }, [data]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [open]);

  // A different order on screen starts at its summary again.
  const orderId = order?.public_id ?? null;
  useEffect(() => {
    setStep("view");
    setPrepChoice(20);
    setPrepCustom("");
    setReason("");
  }, [orderId]);

  if (!order) return null;

  const biz = orderBusiness(order);
  const otherBusiness = biz.publicId && biz.publicId !== currentBusinessId ? biz.name : null;
  const prepMinutes = prepCustom.trim() ? Number(prepCustom) : prepChoice;
  const address = isDeliveryOrder(order)
    ? order.address?.formatted_address?.trim() || orderAddressLine(order)
    : "";

  const finish = (publicId: string) => {
    setDone((prev) => new Set(prev).add(publicId));
    resolveNewOrder(queryClient, publicId, biz.publicId ?? currentBusinessId);
    void queryClient.invalidateQueries({ queryKey: adminOrdersKeys.all });
    tickBoard();
  };

  const onError = (err: unknown, fallback: string) => {
    toast.error(err instanceof ApiError ? err.message : fallback);
    // Someone else already handled it (or it was cancelled): drop it from the popup.
    if (isOrderStatusConflict(err)) finish(order.public_id);
  };

  async function accept() {
    if (!order) return;
    if (!Number.isInteger(prepMinutes) || prepMinutes < 1) {
      toast.error("Preparation time must be at least 1 minute.");
      return;
    }
    setActing(true);
    try {
      await withAuthRetry((t) => acceptAdminOrder(t, order.public_id, prepMinutes));
      toast.success(`${orderRef(order.order_number)} accepted · prep ${prepMinutes} min`);
      finish(order.public_id);
    } catch (err) {
      onError(err, "Unable to accept order");
    } finally {
      setActing(false);
    }
  }

  async function reject() {
    if (!order) return;
    if (reason.trim().length > 255) {
      toast.error("Reason must be 255 characters or less.");
      return;
    }
    setActing(true);
    try {
      await withAuthRetry((t) => rejectAdminOrder(t, order.public_id, reason));
      toast.success(`${orderRef(order.order_number)} rejected`);
      finish(order.public_id);
    } catch (err) {
      onError(err, "Unable to reject order");
    } finally {
      setActing(false);
    }
  }

  const count = visible.length;
  const itemCount = orderItemCount(order);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setDismissed(new Set(pending.map((o) => o.public_id)));
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        onInteractOutside={(e) => e.preventDefault()}
        className="max-h-[92vh] gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-lg"
      >
        {/* Header: count, pager, mute (✕ is the dialog's own close) */}
        <div className="flex items-center gap-2 border-b px-5 py-3 pr-12">
          <DialogTitle className="text-base font-bold">
            {count} new {count === 1 ? "order" : "orders"}
          </DialogTitle>
          {count > 1 && (
            <div className="flex items-center gap-0.5 text-xs text-muted-foreground">
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                aria-label="Previous order"
                disabled={safeIndex === 0}
                onClick={() => setIndex(safeIndex - 1)}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="tabular-nums">
                {safeIndex + 1}/{count}
              </span>
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                aria-label="Next order"
                disabled={safeIndex >= count - 1}
                onClick={() => setIndex(safeIndex + 1)}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          )}
          <Button
            size="sm"
            variant="outline"
            className={cn(
              "ml-auto h-8 gap-1.5 rounded-lg px-3 text-xs font-semibold",
              muted ? "text-muted-foreground" : "border-info/40 text-info",
            )}
            onClick={() => setMuted(!muted)}
          >
            {muted ? (
              <>
                Unmute <VolumeX className="h-4 w-4" />
              </>
            ) : (
              <>
                Mute <Volume2 className="h-4 w-4" />
              </>
            )}
          </Button>
        </div>

        <div className="max-h-[calc(92vh-8.5rem)] overflow-y-auto p-4">
          <div className="overflow-hidden rounded-xl border bg-card">
            <OrderTypeStrip order={order} businessName={otherBusiness} />

            <div className="space-y-4 p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b pb-3">
                <div className="text-sm text-muted-foreground">
                  Order{" "}
                  <span className="font-semibold text-foreground">
                    {formatOrderNumber(order.order_number)}
                  </span>
                  <span className="mx-2 text-border">|</span>
                  {formatOrderTime(order.created_at)}
                </div>
                <div className="text-sm font-medium">{orderCustomerName(order)}</div>
              </div>

              {step === "view" && (
                <>
                  {(orderPhone(order) !== "—" || address) && (
                    <div className="space-y-1 text-xs text-muted-foreground">
                      {orderPhone(order) !== "—" && (
                        <div className="flex items-center gap-1">
                          <Phone className="h-3 w-3" /> {orderPhone(order)}
                        </div>
                      )}
                      {address && (
                        <div className="flex items-start gap-1">
                          <MapPin className="mt-0.5 h-3 w-3 shrink-0" />
                          <span className="line-clamp-2">{address}</span>
                        </div>
                      )}
                    </div>
                  )}
                  <OrderSlipItems order={order} />
                  <div className="border-t pt-3">
                    <OrderSlipBill order={order} collapsible />
                  </div>
                </>
              )}

              {step === "accept" && (
                <>
                  <div className="text-xs text-muted-foreground">
                    {itemCount} {itemCount === 1 ? "item" : "items"} ·{" "}
                    {formatOrderMoney(orderBillTotal(order))}
                  </div>
                  <PrepTimePicker
                    choice={prepChoice}
                    custom={prepCustom}
                    onChoice={setPrepChoice}
                    onCustom={setPrepCustom}
                  />
                </>
              )}

              {step === "reject" && (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">
                    Reason is optional, up to 255 characters.
                  </p>
                  {isAutoRefundPayment(order.payment_method) && (
                    <p className="rounded-lg border border-info/30 bg-info/10 px-3 py-2 text-sm text-info">
                      Customer will be refunded automatically (wallet: instantly, online: 5–7
                      working days).
                    </p>
                  )}
                  <Textarea
                    value={reason}
                    maxLength={255}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Out of stock"
                    className="min-h-24 rounded-lg"
                    autoFocus
                  />
                  <div className="flex justify-end text-[11px] text-muted-foreground">
                    {reason.length}/255
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer actions */}
        <div className="flex gap-3 border-t bg-background px-4 py-3">
          {step === "view" && (
            <>
              <Button
                variant="outline"
                className="h-12 flex-1 rounded-lg border-destructive/40 text-destructive hover:bg-destructive/10"
                disabled={acting}
                onClick={() => setStep("reject")}
              >
                Reject
              </Button>
              <AcceptCountdownButton
                order={order}
                now={now}
                loadedAt={dataUpdatedAt}
                busy={acting}
                onClick={() => setStep("accept")}
                className="h-12 flex-[2]"
              />
            </>
          )}
          {step === "accept" && (
            <>
              <Button
                variant="outline"
                className="h-12 flex-1 rounded-lg"
                disabled={acting}
                onClick={() => setStep("view")}
              >
                Back
              </Button>
              <AcceptCountdownButton
                order={order}
                now={now}
                loadedAt={dataUpdatedAt}
                busy={acting}
                onClick={() => void accept()}
                label={`Accept · ${prepMinutes || "—"} min`}
                className="h-12 flex-[2]"
              />
            </>
          )}
          {step === "reject" && (
            <>
              <Button
                variant="outline"
                className="h-12 flex-1 rounded-lg"
                disabled={acting}
                onClick={() => setStep("view")}
              >
                Back
              </Button>
              <Button
                variant="destructive"
                className="h-12 flex-[2] rounded-lg"
                disabled={acting}
                onClick={() => void reject()}
              >
                {acting ? "Rejecting…" : "Reject order"}
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
