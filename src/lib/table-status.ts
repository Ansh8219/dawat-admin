export function tableStatusLabel(status: string): string {
  switch (status) {
    case "available":
      return "Available";
    case "reserved":
      return "Reserved";
    case "occupied":
      return "Occupied";
    default:
      return status ? status.charAt(0).toUpperCase() + status.slice(1) : "—";
  }
}

function isSameIstDay(a: Date, b: Date): boolean {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });
  return fmt.format(a) === fmt.format(b);
}

/** "12:30" for today, "27 Nov, 12:30" otherwise (IST). */
export function formatStatusTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const time = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
  if (isSameIstDay(date, new Date())) return time;
  const day = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
  }).format(date);
  return `${day}, ${time}`;
}
