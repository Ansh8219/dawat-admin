import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useAccess } from "@/lib/access";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/app/page-header";
import { RowActions } from "@/components/app/row-actions";
import { StatusBadge } from "@/components/app/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { banquetEvents, decorationPackages, inr } from "@/lib/mock/data";
import {
  buildPerGuestRatePatch,
  getBookingSettings,
  updateBookingSettings,
} from "@/lib/api/booking-settings";
import { completeTableBooking, getTableBooking, listTableBookings } from "@/lib/api/table-bookings";
import { ApiError } from "@/lib/api/types";
import type {
  BookingSettings,
  TableBooking,
  TableBookingScope,
  TableBookingStatus,
} from "@/lib/api/types";
import { withAuthRetry } from "@/lib/api/with-auth";
import { useAuth } from "@/lib/auth";
import { usePanel, usePanelMeta } from "@/lib/use-panel";
import { useTableBookingAlerts } from "@/lib/table-booking-alerts";
import { panelToBusinessType } from "@/lib/panel";
import { adminNotificationsKeys, markAllAdminNotificationsRead } from "@/lib/api/notifications";
import { setUnreadCounts, unreadOfType, useUnreadCounts } from "@/hooks/use-cross-business";
import {
  Calendar,
  CalendarClock,
  CalendarDays,
  CalendarX,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  History,
  Loader2,
  Plus,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

export const Route = createFileRoute("/_app/bookings")({
  component: BookingsPage,
  head: () => ({ meta: [{ title: "Table Bookings — Daawat Baker's" }] }),
});

const PAGE_SIZE = 20;

type StatusFilter = "all" | TableBookingStatus;

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All statuses" },
  { value: "pending_payment", label: "Pending payment" },
  { value: "confirmed", label: "Confirmed" },
  { value: "completed", label: "Completed" },
  { value: "expired", label: "Expired" },
];

const SCOPE_TABS: { id: TableBookingScope; label: string; icon: LucideIcon; empty: string }[] = [
  { id: "today", label: "Today", icon: CalendarDays, empty: "No bookings for today" },
  { id: "upcoming", label: "Upcoming", icon: CalendarClock, empty: "No upcoming bookings" },
  { id: "past", label: "Past", icon: History, empty: "No past bookings" },
  { id: "all", label: "All", icon: Calendar, empty: "No bookings found" },
];

function BookingsPage() {
  const panel = usePanel();
  if (panel === "banquet") return <BanquetBookings />;
  return <DiningTableBookings />;
}

function bookingStatusLabel(status: string): string {
  switch (status) {
    case "pending_payment":
      return "Pending payment";
    case "confirmed":
      return "Confirmed";
    case "completed":
      return "Completed";
    case "expired":
      return "Expired";
    default:
      return status;
  }
}

function formatOccasion(value: string | null): string {
  if (!value?.trim()) return "—";
  return value
    .trim()
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatClock(value: string): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim());
  if (!match) return value;
  return `${match[1].padStart(2, "0")}:${match[2]}`;
}

function formatBookingDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

function formatCreatedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function formatRupees(amount: string): string {
  const value = Number(amount);
  if (!Number.isFinite(value)) return `₹${amount}`;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function formatPhone(countryCode: string, phoneNumber: string): string {
  return `${countryCode} ${phoneNumber}`.trim();
}

/** True while this browser tab is visible. */
function useTabVisible(): boolean {
  const [visible, setVisible] = useState(
    () => typeof document === "undefined" || document.visibilityState === "visible",
  );
  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  return visible;
}

function DiningTableBookings() {
  const { isSuperAdmin: platformAdmin, canManage } = useAccess();
  const canManageTables = canManage("tables");
  const navigate = useNavigate();
  const meta = usePanelMeta();
  const [tab, setTab] = useState("bookings");
  const [scope, setScope] = useState<TableBookingScope>("today");
  const [date, setDate] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [page, setPage] = useState(1);
  const [results, setResults] = useState<TableBooking[]>([]);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selected, setSelected] = useState<TableBooking | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [completingId, setCompletingId] = useState<string | null>(null);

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

  /** `silent`: background refetch (realtime event) that keeps the current rows on screen. */
  const refresh = useCallback(
    async (opts: { silent?: boolean } = {}) => {
      if (!opts.silent) {
        setLoading(true);
        setLoadError("");
      }
      try {
        const data = await withAuthRetry((token) =>
          listTableBookings(token, {
            scope,
            date: date || undefined,
            status: status === "all" ? undefined : status,
            page,
            page_size: PAGE_SIZE,
          }),
        );
        const rows = data.results ?? [];
        setResults(rows);
        setCount(data.count ?? 0);
        setLoadError("");
        // Keep an open detail sheet in step with a status change that arrived live.
        setSelected((prev) => {
          if (!prev) return prev;
          const fresh = rows.find((r) => r.public_id === prev.public_id);
          return fresh ? { ...prev, ...fresh } : prev;
        });
        const maxPage = Math.max(1, Math.ceil((data.count ?? 0) / (data.page_size || PAGE_SIZE)));
        if (page > maxPage) setPage(maxPage);
      } catch (err) {
        if (handleAuthError(err)) return;
        // A failed background refetch leaves the list as it was.
        if (opts.silent) return;
        setResults([]);
        setCount(0);
        setLoadError(err instanceof ApiError ? err.message : "Unable to load bookings.");
      } finally {
        setLoading(false);
      }
    },
    [date, handleAuthError, page, scope, status],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Opening this page counts as seeing new bookings: mark the restaurant's unread
  // table-booking notifications read (sidebar badge and bell drop together). Runs again when a
  // booking arrives while the page is open, once the tab is visible.
  const queryClient = useQueryClient();
  const businessType = panelToBusinessType(usePanel());
  const unreadBookings = unreadOfType(useUnreadCounts().data, businessType, "table_booking");
  const tabVisible = useTabVisible();
  const markingRead = useRef(false);
  useEffect(() => {
    if (unreadBookings === 0 || !tabVisible || markingRead.current) return;
    markingRead.current = true;
    withAuthRetry((token) => markAllAdminNotificationsRead(token, businessType, "table_booking"))
      .then((data) => {
        setUnreadCounts(queryClient, data);
        void queryClient.invalidateQueries({
          queryKey: adminNotificationsKeys.all,
          predicate: (q) => q.queryKey[1] !== "unread-count",
        });
      })
      // Badge just stays until the next try; not worth an error toast.
      .catch(() => undefined)
      .finally(() => {
        markingRead.current = false;
      });
  }, [unreadBookings, tabVisible, businessType, queryClient]);

  // Realtime: table_booking.* events and socket reconnects bump this; skip the initial mount.
  const alertTick = useTableBookingAlerts((s) => s.tick);
  useEffect(() => {
    if (alertTick === 0) return;
    void refresh({ silent: true });
  }, [alertTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const openBooking = async (row: TableBooking) => {
    setSelected(row);
    setDetailOpen(true);
    setDetailError("");
    setDetailLoading(true);
    try {
      const data = await withAuthRetry((token) => getTableBooking(token, row.public_id));
      setSelected(data);
    } catch (err) {
      if (handleAuthError(err)) return;
      setDetailError(err instanceof ApiError ? err.message : "Unable to load booking.");
    } finally {
      setDetailLoading(false);
    }
  };

  const markCompleted = async (booking: TableBooking) => {
    setCompletingId(booking.public_id);
    try {
      const updated = await withAuthRetry((token) =>
        completeTableBooking(token, booking.public_id),
      );
      setResults((prev) =>
        prev.map((r) => (r.public_id === updated.public_id ? { ...r, ...updated } : r)),
      );
      setSelected((prev) =>
        prev?.public_id === updated.public_id ? { ...prev, ...updated } : prev,
      );
      toast.success(`Booking for ${booking.customer.full_name} completed`);
      // A status filter (e.g. "Confirmed") may no longer match; reload to keep the list honest.
      if (status !== "all") void refresh();
    } catch (err) {
      if (handleAuthError(err)) return;
      if (err instanceof ApiError && err.code === "booking_not_completable") {
        toast.error("Only confirmed bookings can be completed.");
        void refresh();
        return;
      }
      toast.error(err instanceof ApiError ? err.message : "Unable to complete booking.");
    } finally {
      setCompletingId(null);
    }
  };

  const totalPages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const rangeStart = count === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * PAGE_SIZE, count);

  return (
    <div className="flex min-h-full flex-col bg-muted/20">
      <PageHeader
        actionModule={useAuth.getState().panel === "banquet" ? "halls" : "tables"}
        title="Table Bookings"
        crumbs={["Operations", "Table Bookings"]}
        description={`Customer dining reservations · GST ${meta.gst}. Occasion is chosen in the customer app and shown here only.`}
      />

      <div className="space-y-4 p-4 sm:p-6 lg:p-8">
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="h-auto rounded-lg">
            <TabsTrigger value="bookings" className="rounded-lg">
              Bookings
            </TabsTrigger>
            {platformAdmin && (
              <TabsTrigger value="rate" className="rounded-lg">
                Guest rate
              </TabsTrigger>
            )}
          </TabsList>

          <TabsContent value="bookings" className="mt-4 space-y-4">
            <div className="flex flex-col gap-3 rounded-2xl border border-border/80 bg-card p-2 shadow-[var(--shadow-soft)] lg:flex-row lg:items-center lg:justify-between">
              <div
                role="tablist"
                aria-label="Booking range"
                className="flex gap-1 overflow-x-auto rounded-lg bg-muted/50 p-1"
              >
                {SCOPE_TABS.map((item) => {
                  const active = !date && scope === item.id;
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setScope(item.id);
                        setDate("");
                        setPage(1);
                      }}
                      className={cn(
                        "flex shrink-0 items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors",
                        active
                          ? "bg-primary text-primary-foreground shadow-sm"
                          : "text-muted-foreground hover:bg-card hover:text-foreground",
                      )}
                    >
                      <Icon className="h-4 w-4" />
                      {item.label}
                      {active && !loading && !loadError && (
                        <span className="rounded-full bg-primary-foreground/20 px-2 text-[11px] font-semibold">
                          {count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={status}
                  onValueChange={(value) => {
                    setStatus(value as StatusFilter);
                    setPage(1);
                  }}
                >
                  <SelectTrigger
                    id="booking-status"
                    aria-label="Status"
                    className="h-10 w-[180px] rounded-lg bg-card"
                  >
                    <SelectValue placeholder="Status" />
                  </SelectTrigger>
                  <SelectContent>
                    {STATUS_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  id="booking-date"
                  type="date"
                  aria-label="Specific date"
                  value={date}
                  onChange={(e) => {
                    setDate(e.target.value);
                    setPage(1);
                  }}
                  className={cn(
                    "h-10 w-[160px] rounded-lg bg-card",
                    date && "border-primary ring-1 ring-primary/30",
                  )}
                />
                {date && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-10 rounded-lg"
                    onClick={() => {
                      setDate("");
                      setPage(1);
                    }}
                  >
                    <X className="h-4 w-4" /> Clear date
                  </Button>
                )}
              </div>
            </div>

            <p className="text-xs text-muted-foreground">
              Pending payment holds the slot until payment finishes. Confirmed reserves the table
              for that arrival time. Mark a booking completed once the guests have dined to free the
              slot (table status is changed separately on the Tables screen). Expired holds are free
              again. Amounts use the rate saved on each booking.
            </p>

            <div className="overflow-hidden rounded-2xl border border-border/80 bg-card shadow-[var(--shadow-soft)]">
              {loading ? (
                <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground">
                  Loading bookings…
                </div>
              ) : loadError ? (
                <div className="flex flex-col items-center gap-3 py-16 text-center">
                  <p className="text-sm text-destructive">{loadError}</p>
                  <Button
                    type="button"
                    variant="outline"
                    className="rounded-lg"
                    onClick={() => void refresh()}
                  >
                    Retry
                  </Button>
                </div>
              ) : results.length === 0 ? (
                <div className="px-6 py-16 text-center">
                  <CalendarX className="mx-auto h-8 w-8 text-muted-foreground/60" />
                  <p className="mt-3 font-medium">No bookings found</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {date
                      ? `Nothing on ${formatBookingDate(date)}`
                      : (SCOPE_TABS.find((t) => t.id === scope)?.empty ?? "No bookings found")}
                    {status === "all"
                      ? ""
                      : ` with status ${bookingStatusLabel(status).toLowerCase()}`}
                    .
                  </p>
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[960px] text-sm">
                      <thead>
                        <tr className="border-b border-border/80 bg-muted/40 text-left text-xs font-semibold text-muted-foreground">
                          <th className="px-4 py-3">Guest</th>
                          <th className="px-4 py-3">Table</th>
                          <th className="px-4 py-3">Date</th>
                          <th className="px-4 py-3">Time</th>
                          <th className="px-4 py-3">Guests</th>
                          <th className="px-4 py-3">Occasion</th>
                          <th className="px-4 py-3">Amount</th>
                          <th className="px-4 py-3">Status</th>
                          {canManageTables && <th className="px-4 py-3 text-right">Actions</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {results.map((booking) => (
                          <tr
                            key={booking.public_id}
                            className="cursor-pointer border-b border-border/60 transition-colors last:border-0 hover:bg-muted/30"
                            onClick={() => void openBooking(booking)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                void openBooking(booking);
                              }
                            }}
                            tabIndex={0}
                          >
                            <td className="px-4 py-3">
                              <div className="font-semibold">{booking.customer.full_name}</div>
                              <div className="text-[11px] text-muted-foreground">
                                {formatPhone(
                                  booking.customer.country_code,
                                  booking.customer.phone_number,
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="font-medium">{booking.table.table_number}</div>
                              <div className="text-[11px] text-muted-foreground">
                                {booking.table.seats} seats
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 font-medium">
                              {formatBookingDate(booking.booking_date)}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 font-medium">
                              {formatClock(booking.arrival_time)}
                            </td>
                            <td className="px-4 py-3">{booking.guests}</td>
                            <td className="px-4 py-3">{formatOccasion(booking.occasion)}</td>
                            <td className="px-4 py-3 font-medium">
                              {formatRupees(booking.amount)}
                            </td>
                            <td className="px-4 py-3">
                              <StatusBadge status={bookingStatusLabel(booking.status)} />
                            </td>
                            {canManageTables && (
                              <td
                                className="px-4 py-3 text-right"
                                onClick={(e) => e.stopPropagation()}
                                onKeyDown={(e) => e.stopPropagation()}
                              >
                                {booking.status === "confirmed" ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="rounded-lg"
                                    disabled={completingId === booking.public_id}
                                    onClick={() => void markCompleted(booking)}
                                  >
                                    {completingId === booking.public_id ? (
                                      <Loader2 className="h-4 w-4 animate-spin" />
                                    ) : (
                                      <CheckCircle2 className="h-4 w-4" />
                                    )}
                                    Mark completed
                                  </Button>
                                ) : null}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex flex-col gap-2 border-t bg-muted/10 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="text-xs text-muted-foreground">
                      Showing <b className="text-foreground">{rangeStart}</b>–
                      <b className="text-foreground">{rangeEnd}</b> of{" "}
                      <b className="text-foreground">{count}</b>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 rounded-lg"
                        disabled={safePage === 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                      >
                        <ChevronLeft className="h-4 w-4" /> Prev
                      </Button>
                      <span className="text-xs text-muted-foreground">
                        Page {safePage} / {totalPages}
                      </span>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 rounded-lg"
                        disabled={safePage === totalPages}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      >
                        Next <ChevronRight className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </TabsContent>

          <TabsContent value="rate" className="mt-4">
            {platformAdmin && tab === "rate" ? (
              <BookingRateForm onAuthError={handleAuthError} />
            ) : null}
          </TabsContent>
        </Tabs>
      </div>

      <Sheet
        open={detailOpen}
        onOpenChange={(open) => {
          setDetailOpen(open);
          if (!open) {
            setDetailError("");
            setDetailLoading(false);
          }
        }}
      >
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          <SheetHeader>
            <SheetTitle>Booking</SheetTitle>
          </SheetHeader>
          {selected ? (
            <div className="mt-6 space-y-5">
              {detailLoading ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  Loading booking…
                </div>
              ) : null}
              {detailError ? (
                <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {detailError}
                </div>
              ) : null}
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-lg font-semibold">{selected.customer.full_name}</div>
                  <div className="text-sm text-muted-foreground">
                    {formatPhone(selected.customer.country_code, selected.customer.phone_number)}
                  </div>
                </div>
                <StatusBadge status={bookingStatusLabel(selected.status)} />
              </div>
              <dl className="space-y-3 text-sm">
                <DetailRow label="Date" value={formatBookingDate(selected.booking_date)} />
                <DetailRow label="Arrival" value={formatClock(selected.arrival_time)} />
                <DetailRow label="Guests" value={String(selected.guests)} />
                <DetailRow label="Occasion" value={formatOccasion(selected.occasion)} />
                <DetailRow
                  label="Table"
                  value={`${selected.table.table_number} · ${selected.table.seats} seats`}
                />
                <DetailRow
                  label="Rate on this booking"
                  value={`${formatRupees(selected.per_guest_rate)} / guest`}
                />
                <DetailRow label="Amount" value={formatRupees(selected.amount)} />
                <DetailRow label="Booked" value={formatCreatedAt(selected.created_at)} />
              </dl>
              <p className="text-xs text-muted-foreground">
                Amount is guests × the per-guest rate saved on this booking. Changing the current
                rate does not change it.
              </p>
              {canManageTables && selected.status === "confirmed" ? (
                <Button
                  type="button"
                  className="w-full rounded-lg"
                  disabled={completingId === selected.public_id || detailLoading}
                  onClick={() => void markCompleted(selected)}
                >
                  {completingId === selected.public_id ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  Mark completed
                </Button>
              ) : null}
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{value}</dd>
    </div>
  );
}

function BookingRateForm({ onAuthError }: { onAuthError: (err: unknown) => boolean }) {
  const [original, setOriginal] = useState<BookingSettings | null>(null);
  const [rate, setRate] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  const applySettings = useCallback((data: BookingSettings) => {
    setOriginal(data);
    setRate(data.per_guest_rate ?? "");
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const data = await withAuthRetry((token) => getBookingSettings(token));
      applySettings(data);
    } catch (err) {
      if (onAuthError(err)) return;
      setLoadError(err instanceof ApiError ? err.message : "Unable to load booking settings.");
    } finally {
      setLoading(false);
    }
  }, [applySettings, onAuthError]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!original) return;
    setFormError("");

    const result = buildPerGuestRatePatch(rate, original.per_guest_rate);
    if (!result.ok) {
      if (result.error === "No changes to save.") {
        toast.message(result.error);
        return;
      }
      setFormError(result.error);
      toast.error(result.error);
      return;
    }

    setSaving(true);
    try {
      const updated = await withAuthRetry((token) => updateBookingSettings(token, result.payload));
      applySettings(updated);
      toast.success("Guest rate saved");
    } catch (err) {
      if (onAuthError(err)) return;
      const message = err instanceof ApiError ? err.message : "Unable to save guest rate.";
      setFormError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="card-elevated flex max-w-xl items-center gap-2 p-6 text-sm text-muted-foreground">
        Loading booking settings…
      </div>
    );
  }

  if (loadError || !original) {
    return (
      <div className="card-elevated max-w-xl space-y-3 p-4">
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {loadError || "Unable to load booking settings."}
        </div>
        <Button type="button" className="rounded-lg" onClick={() => void refresh()}>
          Try again
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="card-elevated max-w-xl space-y-4 p-4">
      <div>
        <div className="text-sm font-semibold">Per-guest rate</div>
        <p className="mt-1 text-xs text-muted-foreground">
          One restaurant-wide rate for new bookings. Past bookings keep the rate saved on that
          booking.
        </p>
      </div>

      <div>
        <Label htmlFor="per-guest-rate">Per-guest rate (₹)</Label>
        <Input
          id="per-guest-rate"
          inputMode="decimal"
          value={rate}
          onChange={(e) => {
            setRate(e.target.value);
            if (formError) setFormError("");
          }}
          placeholder="200.00"
          className="mt-1 rounded-lg"
        />
        <p className="mt-1 text-[11px] text-muted-foreground">
          Decimal amount in rupees, 0 or greater, at most 2 decimal places.
        </p>
      </div>

      {formError ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {formError}
        </div>
      ) : null}

      <Button type="submit" className="rounded-lg" disabled={saving}>
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        Save rate
      </Button>
    </form>
  );
}

function BanquetBookings() {
  const meta = usePanelMeta();
  const [open, setOpen] = useState(false);
  const [pkg, setPkg] = useState(decorationPackages[0]?.name ?? "");

  return (
    <div>
      <PageHeader
        title="Banquet Bookings"
        crumbs={["Operations", "Bookings"]}
        description={`Banquet hall calendar & contracts · GST ${meta.gst}`}
        action={
          <Button className="rounded-lg gap-2" onClick={() => setOpen(true)}>
            <Plus className="h-4 w-4" /> New Booking
          </Button>
        }
      />

      <div className="space-y-4 p-4 sm:p-6 lg:p-8">
        <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
          <div className="card-elevated p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="text-sm font-semibold">July 2026</div>
              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                <Calendar className="h-4 w-4" /> Month view
              </div>
            </div>
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-muted-foreground">
              {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                <div key={d}>{d}</div>
              ))}
            </div>
            <div className="mt-1 grid grid-cols-7 gap-1">
              {Array.from({ length: 31 }).map((_, i) => {
                const day = i + 1;
                const ev = banquetEvents.find((e) => e.date === day);
                return (
                  <div
                    key={day}
                    className={`aspect-square rounded-lg border p-2 text-left text-xs ${
                      ev ? "border-primary/40 bg-primary/5" : "border-border/60"
                    }`}
                  >
                    <div className="font-medium">{day}</div>
                    {ev && (
                      <div className="mt-0.5 truncate text-[11px] font-medium text-primary">
                        {ev.title.split(" ").slice(0, 2).join(" ")}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="card-elevated p-4">
            <div className="text-sm font-semibold">Upcoming Events</div>
            <div className="mt-3 space-y-2">
              {banquetEvents.map((e) => (
                <div key={e.date} className="rounded-lg border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-semibold">{e.title}</div>
                    <div className="flex items-center gap-1">
                      <div className="text-xs font-medium text-primary">{e.date} Jul</div>
                      <RowActions
                        items={[
                          { label: "View contract", onClick: () => toast.message(e.title) },
                          {
                            label: "Edit event",
                            onClick: () => toast.message(`Edit · ${e.title}`),
                          },
                          {
                            label: "Collect advance",
                            onClick: () => toast.success(`Advance reminder sent for ${e.title}`),
                          },
                          { separator: true, label: "", onClick: () => {} },
                          {
                            label: "Cancel event",
                            onClick: () => toast.message(`${e.title} cancelled`),
                            destructive: true,
                          },
                        ]}
                      />
                    </div>
                  </div>
                  <div className="mt-1 flex items-center gap-3 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3 w-3" /> {e.guests}
                    </span>
                    <span>{e.pkg}</span>
                  </div>
                  <div className="mt-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">Advance {e.advance}%</span>
                      <span className="font-semibold">
                        {inr((e.total * e.advance) / 100)} / {inr(e.total)}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${e.advance}%` }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>New Banquet Booking</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label>Event Type</Label>
              <Input placeholder="Wedding / Birthday…" className="mt-1 rounded-lg" />
            </div>
            <div>
              <Label>Date & Time</Label>
              <Input type="datetime-local" className="mt-1 rounded-lg" />
            </div>
            <div>
              <Label>Guest Count</Label>
              <Input type="number" placeholder="150" className="mt-1 rounded-lg" />
            </div>
            <div>
              <Label>Contact</Label>
              <Input placeholder="+91 98…" className="mt-1 rounded-lg" />
            </div>
          </div>
          <div>
            <Label>Decoration Package</Label>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              {decorationPackages.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => setPkg(p.name)}
                  className={`rounded-lg border p-3 text-left hover:border-primary hover:bg-primary/5 ${
                    pkg === p.name ? "border-primary bg-primary/10" : ""
                  }`}
                >
                  <div className="text-sm font-semibold">{p.name}</div>
                  <div className="mt-0.5 text-xs font-semibold text-primary">{inr(p.price)}</div>
                  <div className="mt-1 text-[11px] text-muted-foreground">
                    {p.features.join(" · ")}
                  </div>
                </button>
              ))}
            </div>
          </div>
          <div className="rounded-lg bg-primary/5 p-3 text-sm">
            <div className="flex items-center justify-between">
              <span>Estimated Total</span>
              <span className="font-semibold text-primary">{inr(280000)}</span>
            </div>
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Advance (25%) required</span>
              <span className="font-semibold">{inr(70000)}</span>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                toast.success(`Contract generated · ${pkg || "package"}`);
                setOpen(false);
              }}
            >
              Generate Contract
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
