import type { AdminOrder } from "@/lib/api/types";

export type AdminOrderLine = NonNullable<AdminOrder["items"]>[number];

/** 04:41, or 1:04:41 past an hour. */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remain = seconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(remain).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(remain).padStart(2, "0")}`;
}

/** "2 Dec, 2:00 pm" */
export function formatPlacedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** "2:00 pm" today, "2 Dec, 2:00 pm" on other days. */
export function formatOrderTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const today = new Date().toDateString() === date.toDateString();
  return today
    ? date.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })
    : formatPlacedAt(value);
}

/** "#12 Veg Noodle (750 ml)": code, name and variant on one line. */
export function itemTitle(item: AdminOrderLine): string {
  const baseName = item.name?.trim() || "Item";
  const code = item.item_code?.trim();
  const name = code ? `#${code} ${baseName}` : baseName;
  const variant = item.variant_name?.trim();
  return variant ? `${name} (${variant})` : name;
}

/** Add-ons, shown under the item like a customization line. */
export function itemAddons(item: AdminOrderLine): string {
  return (item.addons ?? [])
    .map((addon) => addon.name?.trim())
    .filter(Boolean)
    .join(", ");
}

/** Single-line label (title + add-ons), used where space is tight and for search. */
export function itemLabel(item: AdminOrderLine): string {
  const addons = itemAddons(item);
  return [itemTitle(item), addons ? `+ ${addons}` : ""].filter(Boolean).join(" ");
}
