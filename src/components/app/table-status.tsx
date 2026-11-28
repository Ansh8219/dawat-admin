import { useCallback, useEffect, useState } from "react";
import { ArrowRight, CalendarX, Loader2, Phone, Users } from "lucide-react";
import { StatusBadge } from "@/components/app/status-badge";
import { Button } from "@/components/ui/button";
import { listTableStatusHistory } from "@/lib/api/tables";
import { ApiError } from "@/lib/api/types";
import type { TableStatusHistoryEntry, TableTodayBooking } from "@/lib/api/types";
import { withAuthRetry } from "@/lib/api/with-auth";
import { formatStatusTime, tableStatusLabel } from "@/lib/table-status";

function todayBookingStatusLabel(status: string): string {
  switch (status) {
    case "pending_payment":
      return "Pending payment";
    case "confirmed":
      return "Confirmed";
    case "completed":
      return "Completed";
    default:
      return status;
  }
}

function formatClock(value: string): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim());
  if (!match) return value;
  return `${match[1].padStart(2, "0")}:${match[2]}`;
}

function formatOccasion(value: string | null): string | null {
  if (!value?.trim()) return null;
  return value
    .trim()
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

export function TodayBookingsList({ bookings }: { bookings: TableTodayBooking[] }) {
  if (bookings.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border/80 px-4 py-8 text-center">
        <CalendarX className="h-6 w-6 text-muted-foreground/60" />
        <p className="text-sm text-muted-foreground">No bookings for this table today.</p>
      </div>
    );
  }
  return (
    <ul className="space-y-2">
      {bookings.map((b) => {
        const occasion = formatOccasion(b.occasion);
        return (
          <li
            key={b.public_id}
            className="flex items-start gap-3 rounded-xl border border-border/80 px-3 py-2.5"
          >
            <div className="w-12 shrink-0 pt-0.5 font-mono text-sm font-semibold tabular-nums">
              {formatClock(b.arrival_time)}
            </div>
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-sm font-medium">{b.customer.full_name}</p>
                <StatusBadge status={todayBookingStatusLabel(b.status)} />
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                <a
                  href={`tel:${b.customer.country_code}${b.customer.phone_number}`}
                  className="inline-flex items-center gap-1 hover:text-foreground"
                >
                  <Phone className="h-3 w-3" />
                  {`${b.customer.country_code} ${b.customer.phone_number}`.trim()}
                </a>
                <span className="inline-flex items-center gap-1">
                  <Users className="h-3 w-3" />
                  {b.guests} {b.guests === 1 ? "guest" : "guests"}
                </span>
                {occasion ? <span>{occasion}</span> : null}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

const HISTORY_PAGE_SIZE = 20;

export function TableStatusHistory({
  tableId,
  reloadKey,
  onAuthError,
}: {
  tableId: string;
  /** Bump to reload from page 1 (e.g. after a status change). */
  reloadKey: number;
  onAuthError: (err: unknown) => boolean;
}) {
  const [rows, setRows] = useState<TableStatusHistoryEntry[]>([]);
  const [count, setCount] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(
    async (nextPage: number, signal?: { cancelled: boolean }) => {
      if (nextPage === 1) setLoading(true);
      else setLoadingMore(true);
      setError("");
      try {
        const data = await withAuthRetry((token) =>
          listTableStatusHistory(token, tableId, {
            page: nextPage,
            page_size: HISTORY_PAGE_SIZE,
          }),
        );
        if (signal?.cancelled) return;
        const list = data.results ?? [];
        setRows((prev) => (nextPage === 1 ? list : [...prev, ...list]));
        setCount(data.count ?? 0);
        setPage(nextPage);
      } catch (err) {
        if (signal?.cancelled || onAuthError(err)) return;
        setError(err instanceof ApiError ? err.message : "Unable to load status history.");
      } finally {
        if (!signal?.cancelled) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [onAuthError, tableId],
  );

  useEffect(() => {
    const signal = { cancelled: false };
    void load(1, signal);
    return () => {
      signal.cancelled = true;
    };
  }, [load, reloadKey]);

  if (loading) {
    return <p className="py-6 text-center text-sm text-muted-foreground">Loading history…</p>;
  }
  if (error && rows.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 py-6 text-center">
        <p className="text-sm text-destructive">{error}</p>
        <Button size="sm" variant="outline" className="rounded-xl" onClick={() => void load(1)}>
          Retry
        </Button>
      </div>
    );
  }
  if (rows.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border/80 px-4 py-8 text-center text-sm text-muted-foreground">
        No status changes yet.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <ul className="space-y-2">
        {rows.map((row, i) => (
          <li
            key={`${row.changed_at}-${i}`}
            className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-border/80 px-3 py-2 text-sm"
          >
            <StatusBadge status={tableStatusLabel(row.from_status)} />
            <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
            <StatusBadge status={tableStatusLabel(row.to_status)} />
            <span className="ml-auto text-xs text-muted-foreground">
              <span className="font-medium text-foreground tabular-nums">
                {formatStatusTime(row.changed_at)}
              </span>
              {" · by "}
              {row.changed_by?.full_name || "System"}
            </span>
          </li>
        ))}
      </ul>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      {rows.length < count ? (
        <Button
          size="sm"
          variant="outline"
          className="w-full rounded-xl"
          disabled={loadingMore}
          onClick={() => void load(page + 1)}
        >
          {loadingMore ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          Load more ({count - rows.length})
        </Button>
      ) : null}
    </div>
  );
}
