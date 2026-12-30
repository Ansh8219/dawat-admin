import { Armchair, Bike, ChevronDown, ShoppingBag } from "lucide-react";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  acceptSecondsLeft,
  formatOrderMoney,
  fulfillmentLabel,
  isPayAtCounterUnpaid,
  isQrTableOrder,
  NEW_ORDER_LATE_MINUTES,
  orderBillTotal,
  orderItemCount,
  paymentLabel,
  paymentStatusLabel,
} from "@/lib/api/orders";
import type { AdminOrder } from "@/lib/api/types";
import { formatDuration, itemAddons, itemTitle } from "@/lib/order-format";
import { cn } from "@/lib/utils";

/**
 * Building blocks for the order "slip" (new-order popup, kitchen ticket, detail sheet):
 * type strip on top, items with their add-ons, the bill, and the Accept button that
 * counts down to the accept deadline.
 */

const PREP_OPTIONS = [15, 20, 25, 30, 40, 45];

type Kind = "delivery" | "takeaway" | "dine_in";

function orderKind(order: Pick<AdminOrder, "fulfillment_type" | "table">): Kind {
  if (order.fulfillment_type === "delivery") return "delivery";
  if (order.fulfillment_type === "takeaway") return "takeaway";
  return isQrTableOrder(order) ? "dine_in" : "takeaway";
}

const KIND_STYLE: Record<Kind, { strip: string; Icon: typeof Bike }> = {
  delivery: { strip: "border-info/25 bg-info/12 text-info", Icon: Bike },
  takeaway: { strip: "border-warning/30 bg-warning/15 text-warning-foreground", Icon: ShoppingBag },
  dine_in: { strip: "border-success/25 bg-success/12 text-success", Icon: Armchair },
};

/** "DELIVERY", "DINE-IN · TABLE 4": the coloured band at the top of a slip. */
export function OrderTypeStrip({
  order,
  businessName,
  className,
}: {
  order: AdminOrder;
  /** Shown on the right when the order belongs to another business than the open one. */
  businessName?: string | null;
  className?: string;
}) {
  const kind = orderKind(order);
  const { strip, Icon } = KIND_STYLE[kind];
  const table = order.table?.table_number?.trim();
  const label = [
    fulfillmentLabel(order.fulfillment_type ?? (kind === "dine_in" ? "dine_in" : null)),
    table ? `Table ${table}` : null,
  ]
    .filter((part) => part && part !== "—")
    .join(" · ");
  return (
    <div
      className={cn(
        "flex items-center gap-2 border-b px-4 py-2 text-xs font-bold uppercase tracking-wide",
        strip,
        className,
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{label || "Order"}</span>
      {businessName && (
        <span className="shrink-0 truncate font-semibold normal-case tracking-normal opacity-80">
          {businessName}
        </span>
      )}
    </div>
  );
}

/** Qty × item, add-ons underneath in small text, price on the right. */
export function OrderSlipItems({ order, large = false }: { order: AdminOrder; large?: boolean }) {
  const items = order.items ?? [];
  if (items.length === 0) {
    return <p className="text-sm text-muted-foreground">No items</p>;
  }
  return (
    <ul className="space-y-3">
      {items.map((item) => {
        const addons = itemAddons(item);
        return (
          <li key={item.public_id} className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className={cn("break-words font-medium", large ? "text-base" : "text-sm")}>
                <span className="tabular-nums">{item.quantity}</span>
                <span className="mx-1 text-muted-foreground">×</span>
                {itemTitle(item)}
              </div>
              {addons && (
                <div className="mt-0.5 text-xs text-muted-foreground">
                  <span className="font-medium text-info">Add-ons:</span> {addons}
                </div>
              )}
            </div>
            <span className="shrink-0 text-sm tabular-nums text-foreground">
              {formatOrderMoney(item.line_total)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** PAID / UNPAID / PAY AT COUNTER badge next to the total. */
export function PaymentBadge({ order }: { order: AdminOrder }) {
  if (isPayAtCounterUnpaid(order)) {
    return (
      <span className="rounded border border-warning/40 bg-warning/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-warning-foreground">
        Pay at counter
      </span>
    );
  }
  const status = order.payment_status?.trim().toLowerCase();
  const paid = status === "paid";
  const failed = status === "failed";
  const method = paymentLabel(order.payment_method);
  return (
    <span
      className={cn(
        "rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase",
        paid
          ? "border-success/40 bg-success/10 text-success"
          : failed
            ? "border-destructive/40 bg-destructive/10 text-destructive"
            : "border-border bg-muted text-muted-foreground",
      )}
    >
      {method !== "—" ? `${method} · ` : ""}
      {paymentStatusLabel(order.payment_status)}
    </span>
  );
}

function BillRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between text-sm text-muted-foreground">
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

/**
 * Item count, charges and the total with its payment badge. `collapsible` hides the
 * charge rows behind "View bill details" (the popup keeps the total in view).
 */
export function OrderSlipBill({
  order,
  collapsible = false,
}: {
  order: AdminOrder;
  collapsible?: boolean;
}) {
  const [open, setOpen] = useState(!collapsible);
  const count = orderItemCount(order);
  const discount = order.discount_amount ?? 0;
  const coinsUsed = order.coins_redeemed ?? 0;
  const tip = order.tip_amount ?? 0;
  const offer = order.applied_offer?.code || order.applied_offer?.title;

  return (
    <div className="space-y-2">
      {open && (
        <div className="space-y-1.5">
          <BillRow
            label={`${count} ${count === 1 ? "item" : "items"}`}
            value={formatOrderMoney(order.subtotal)}
          />
          {discount > 0 && (
            <BillRow
              label={`Discount${offer ? ` · ${offer}` : ""}`}
              value={`−${formatOrderMoney(discount)}`}
            />
          )}
          {coinsUsed > 0 && (
            <BillRow
              label={`Coins used: ${coinsUsed.toLocaleString("en-IN")}`}
              value={`−${formatOrderMoney(order.coin_discount ?? 0)}`}
            />
          )}
          {order.delivery_fee != null && (
            <BillRow
              label={`Delivery${order.distance_km != null ? ` · ${order.distance_km} km` : ""}`}
              value={formatOrderMoney(order.delivery_fee)}
            />
          )}
          {tip > 0 && (
            <BillRow
              label={`Tip${order.tip_source ? ` · ${order.tip_source}` : ""}`}
              value={formatOrderMoney(tip)}
            />
          )}
        </div>
      )}
      <div
        className={cn(
          "flex items-center justify-between gap-2",
          open && "border-t border-dashed border-border pt-2",
        )}
      >
        <span className="flex flex-wrap items-center gap-2 font-semibold">
          Total Bill <PaymentBadge order={order} />
        </span>
        <span className="text-lg font-bold tabular-nums">
          {formatOrderMoney(orderBillTotal(order))}
        </span>
      </div>
      {collapsible && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="inline-flex items-center gap-1 rounded-full bg-foreground/85 px-3 py-1 text-[11px] font-semibold text-background transition-colors hover:bg-foreground"
          >
            {open ? "Hide bill details" : "View bill details"}
            <ChevronDown className={cn("h-3 w-3 transition-transform", open && "rotate-180")} />
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Green "Accept order (02:41)" button. Its fill drains as the accept deadline nears and it
 * turns red once the order is late.
 */
export function AcceptCountdownButton({
  order,
  now,
  loadedAt,
  busy,
  onClick,
  label = "Accept order",
  className,
}: {
  order: AdminOrder;
  now: number;
  loadedAt: number;
  busy?: boolean;
  onClick: () => void;
  label?: string;
  className?: string;
}) {
  const left = acceptSecondsLeft(order, now, loadedAt);
  const total = NEW_ORDER_LATE_MINUTES * 60;
  const late = left != null && left <= 0;
  const pct = left == null ? 100 : Math.max(0, Math.min(100, (left / total) * 100));

  return (
    <button
      type="button"
      disabled={busy}
      onClick={onClick}
      className={cn(
        "relative isolate flex items-center justify-center overflow-hidden rounded-lg px-4 py-3 text-sm font-bold text-white transition-opacity disabled:opacity-60",
        late ? "animate-pulse bg-destructive" : "bg-success/55",
        className,
      )}
    >
      {!late && (
        <span
          aria-hidden
          className="absolute inset-y-0 left-0 -z-10 bg-success transition-[width] duration-1000 ease-linear"
          style={{ width: `${pct}%` }}
        />
      )}
      {busy
        ? "Accepting…"
        : left == null
          ? label
          : `${label} (${late ? "Late" : formatDuration(left)})`}
    </button>
  );
}

/** Prep-time chips plus a custom minutes box (same choices as before). */
export function PrepTimePicker({
  choice,
  custom,
  onChoice,
  onCustom,
}: {
  choice: number;
  custom: string;
  onChoice: (minutes: number) => void;
  onCustom: (value: string) => void;
}) {
  return (
    <div>
      <div className="mb-2 text-sm font-medium">Select preparation time</div>
      <div className="grid grid-cols-3 gap-2">
        {PREP_OPTIONS.map((minutes) => (
          <button
            key={minutes}
            type="button"
            onClick={() => {
              onChoice(minutes);
              onCustom("");
            }}
            className={cn(
              "rounded-lg border py-3 text-sm font-semibold transition-colors",
              !custom && choice === minutes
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
        value={custom}
        onChange={(e) => onCustom(e.target.value.replace(/[^\d]/g, ""))}
        placeholder="At least 1"
        className="mt-1 rounded-lg"
      />
    </div>
  );
}
