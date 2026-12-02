import { Link, useRouterState } from "@tanstack/react-router";
import {
  LayoutDashboard,
  ShoppingBag,
  Calculator,
  UtensilsCrossed,
  Boxes,
  CalendarDays,
  Users,
  Megaphone,
  UsersRound,
  BarChart3,
  Bell,
  Settings,
  ChevronsLeft,
  ChevronsRight,
  LayoutGrid,
  Tags,
  QrCode,
  Trophy,
  Coins,
  RotateCcw,
  ReceiptText,
  Building2,
  Landmark,
  Send,
  MessageSquareText,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useApp } from "@/lib/store";
import { unreadOfType, useUnreadCounts } from "@/hooks/use-cross-business";
import { LOGO_SRC } from "@/lib/brand";
import { useAuth } from "@/lib/auth";
import { isRouteVisible } from "@/lib/access";
import { useKitchenAlerts } from "@/lib/kitchen-alerts";
import { usePanel, usePanelMeta } from "@/lib/use-panel";
import { isRouteAllowed, panelToBusinessType } from "@/lib/panel";

const nav = [
  { section: "Overview", items: [{ to: "/", label: "Dashboard", icon: LayoutDashboard }] },
  {
    section: "Operations",
    items: [
      { to: "/orders", label: "Orders", icon: ShoppingBag },
      { to: "/pos", label: "POS / Billing", icon: Calculator },
      { to: "/menu", label: "Menu & Products", icon: UtensilsCrossed },
      { to: "/menu-categories", label: "Menu Categories", icon: Tags },
      { to: "/inventory", label: "Inventory", icon: Boxes },
      { to: "/bookings", label: "Tables & Bookings", icon: CalendarDays },
      { to: "/table-qr", label: "Tables", icon: QrCode },
      { to: "/hall-bookings", label: "Hall Bookings", icon: CalendarDays },
      { to: "/hall-enquiries", label: "Hall Enquiries", icon: MessageSquareText },
      { to: "/halls", label: "Halls", icon: Landmark },
    ],
  },
  {
    section: "Growth",
    items: [
      { to: "/customers", label: "Customers", icon: Users },
      { to: "/customer-levels", label: "Customer Levels", icon: Trophy },
      { to: "/rewards", label: "Rewards", icon: Coins },
      { to: "/marketing", label: "Marketing", icon: Megaphone },
      { to: "/campaigns", label: "Campaigns", icon: Send },
    ],
  },
  {
    section: "Admin",
    items: [
      { to: "/people", label: "Staff", icon: UsersRound },
      { to: "/businesses", label: "Businesses", icon: Building2 },
      { to: "/home-services", label: "Home Services", icon: LayoutGrid },
      { to: "/refunds", label: "Refunds", icon: RotateCcw },
      { to: "/invoices", label: "Invoices", icon: ReceiptText },
      { to: "/analytics", label: "Analytics", icon: BarChart3 },
      { to: "/notifications", label: "Notifications", icon: Bell },
      { to: "/settings", label: "Settings", icon: Settings },
    ],
  },
] as const;

const bookingLabels: Record<string, string> = {
  bakery: "Table Bookings",
  restaurant: "Table Bookings",
  banquet: "Banquet Bookings",
};

const menuLabels: Record<string, string> = {
  bakery: "Bakery Menu",
  restaurant: "Restaurant Menu",
  banquet: "Packages",
};

export function AppSidebar({
  mobile = false,
  onNavigate,
}: {
  mobile?: boolean;
  onNavigate?: () => void;
}) {
  const collapsed = useApp((s) => s.sidebarCollapsed) && !mobile;
  const toggle = useApp((s) => s.toggleSidebar);
  const pathname = useRouterState({ select: (r) => r.location.pathname });
  const newOrderBadge = useKitchenAlerts((s) => s.newOrderBadge);
  const panel = usePanel();
  const meta = usePanelMeta();
  const { data: unread } = useUnreadCounts();
  const tableBookingBadge = unreadOfType(unread, panelToBusinessType(panel), "table_booking");
  /** Red count next to a nav item (0 = none). */
  const badgeFor = (to: string): number => {
    if (to === "/orders") return newOrderBadge;
    if (to === "/bookings") return tableBookingBadge;
    return 0;
  };
  const role = useAuth((s) => s.user?.role);
  const access = useAuth((s) => s.access);

  const filteredNav = nav
    .map((group) => ({
      ...group,
      items: group.items
        .filter((item) => {
          return isRouteAllowed(panel, item.to) && isRouteVisible(item.to, panel, { access, role });
        })
        .map((item) => {
          if (item.to === "/bookings") {
            return { ...item, label: bookingLabels[panel] ?? item.label };
          }
          if (item.to === "/menu") {
            return { ...item, label: menuLabels[panel] ?? item.label };
          }
          return item;
        }),
    }))
    .filter((group) => group.items.length > 0);

  return (
    <aside
      className={cn(
        "flex h-full flex-col border-r border-sidebar-border bg-sidebar transition-[width] duration-200",
        collapsed ? "w-[72px]" : "w-64",
      )}
    >
      <div
        className={cn(
          "flex flex-col items-center border-b border-sidebar-border px-3 py-4",
          collapsed && "px-2",
        )}
      >
        <img
          src={LOGO_SRC}
          alt="Daawat Baker's — A Designer Bakery Studio"
          className={cn(
            "shrink-0 object-contain",
            collapsed ? "h-11 w-11 object-top" : "h-16 w-full max-w-[200px]",
          )}
        />
        {!collapsed && (
          <div className="mt-3 w-full rounded-lg bg-muted px-3 py-2 text-center">
            <div className="text-[11px] font-semibold text-muted-foreground">Active panel</div>
            <div className="text-sm font-medium text-foreground">{meta.label}</div>
            <div className="truncate font-mono text-[11px] text-muted-foreground">
              GST · {meta.gst}
            </div>
          </div>
        )}
      </div>

      <nav className="scrollbar-none flex-1 space-y-6 overflow-y-auto px-3 py-4">
        {filteredNav.map((group) => (
          <div key={group.section}>
            {!collapsed && (
              <div className="mb-2 px-2 text-[11px] font-semibold text-muted-foreground">
                {group.section}
              </div>
            )}
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const active =
                  item.to === "/"
                    ? pathname === "/"
                    : pathname === item.to || pathname.startsWith(`${item.to}/`);
                const Icon = item.icon;
                const badge = badgeFor(item.to);
                return (
                  <li key={item.to}>
                    <Link
                      to={item.to}
                      onClick={onNavigate}
                      className={cn(
                        "group relative flex h-9 items-center gap-2.5 rounded-lg px-3 text-sm font-medium transition-colors",
                        active
                          ? "bg-sidebar-accent text-sidebar-accent-foreground"
                          : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                        collapsed && "justify-center px-2",
                      )}
                    >
                      <Icon
                        className={cn(
                          "h-4 w-4 shrink-0",
                          active ? "text-primary" : "text-muted-foreground",
                        )}
                      />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                      {badge > 0 && (
                        <span
                          className={cn(
                            "inline-flex min-w-5 items-center justify-center rounded-full bg-destructive px-2 text-[11px] leading-5 font-semibold text-destructive-foreground",
                            collapsed ? "absolute -right-0.5 -top-0.5 min-w-4 px-1" : "ml-auto",
                          )}
                        >
                          {badge > 99 ? "99+" : badge}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {!mobile && (
        <button
          onClick={toggle}
          className="m-3 flex h-9 items-center justify-center gap-2 rounded-lg border border-sidebar-border py-2 text-xs font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
        >
          {collapsed ? (
            <ChevronsRight className="h-4 w-4" />
          ) : (
            <>
              <ChevronsLeft className="h-4 w-4" /> Collapse
            </>
          )}
        </button>
      )}
    </aside>
  );
}
