import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Cake,
  CheckCircle2,
  ChevronDown,
  CircleDot,
  FileText,
  Headset,
  Lightbulb,
  PartyPopper,
  Star,
  UtensilsCrossed,
} from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { listBusinesses } from "@/lib/api/businesses";
import type { Business } from "@/lib/api/types";
import { ApiError } from "@/lib/api/types";
import { LOGO_SRC, BRAND_NAME, BRAND_TAGLINE } from "@/lib/brand";
import {
  canCheckPersistedAuth,
  getSelectedPanel,
  isAuthenticated,
  mustChangePassword,
  useAuth,
} from "@/lib/auth";
import { businessScopeWith } from "@/lib/access";
import { closedChannels } from "@/lib/order-channels";
import { PANEL_META, businessTypeToPanel, type Panel } from "@/lib/panel";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/select-panel")({
  beforeLoad: () => {
    if (!canCheckPersistedAuth()) return;
    if (!isAuthenticated()) {
      throw redirect({ to: "/login" });
    }
    if (mustChangePassword()) {
      throw redirect({ to: "/change-password" });
    }
  },
  component: SelectPanelPage,
  head: () => ({ meta: [{ title: "Select business — Daawat Baker's" }] }),
});

const panelIcons: Record<Panel, typeof Cake> = {
  bakery: Cake,
  restaurant: UtensilsCrossed,
  banquet: PartyPopper,
};

const themeStyles = {
  primary: {
    button: "bg-primary text-primary-foreground hover:bg-primary/90",
    iconWrap: "bg-card text-foreground",
    ring: "hover:border-primary/40",
  },
} as const;

const FOOTER_TIPS = [
  {
    title: "Business tip",
    body: "Keep your menu & inventory updated to attract more customers.",
    icon: Lightbulb,
  },
  {
    title: "Daily reports",
    body: "View detailed sales, orders and payments reports.",
    icon: FileText,
  },
  {
    title: "Stay updated",
    body: "Enable notifications to never miss important updates.",
    icon: Bell,
  },
  {
    title: "Need help?",
    body: "Contact support for any assistance you need.",
    icon: Headset,
  },
] as const;

function SelectPanelPage() {
  const navigate = useNavigate();
  const selectBusiness = useAuth((s) => s.selectBusiness);
  const logout = useAuth((s) => s.logout);
  const user = useAuth((s) => s.user);
  const getAccessToken = useAuth((s) => s.getAccessToken);
  const refreshSession = useAuth((s) => s.refreshSession);
  const current = useAuth((s) => s.business?.publicId ?? null);
  const currentPanel = useAuth((s) => s.panel) ?? getSelectedPanel();

  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const firstName = user?.name?.split(" ")[0] ?? "there";

  useEffect(() => {
    let cancelled = false;

    async function load() {
      const accessToken = getAccessToken();
      if (!accessToken) {
        setError("Please sign in again.");
        setLoading(false);
        return;
      }

      setLoading(true);
      setError("");

      // Fresh business_types decide which cards are shown (the super admin may have changed them).
      await useAuth.getState().loadAccess();

      const fetchList = (token: string) => listBusinesses(token);

      try {
        let data: Business[];
        try {
          data = await fetchList(accessToken);
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) {
            const refreshed = await refreshSession();
            const nextToken = useAuth.getState().tokens?.access;
            if (!refreshed || !nextToken) {
              logout();
              void navigate({ to: "/login" });
              return;
            }
            data = await fetchList(nextToken);
          } else {
            throw err;
          }
        }
        if (cancelled) return;
        const { access, user: currentUser } = useAuth.getState();
        const scope = businessScopeWith(access, currentUser?.role);
        const choices = scope.panelChoices(data);
        // One-business manager with nothing else to pick: skip the picker.
        if (scope.single && choices.length === 1) {
          const result = useAuth.getState().selectBusiness(choices[0]);
          if (result.ok) {
            void navigate({ to: "/", replace: true });
            return;
          }
        }
        setBusinesses(choices);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.code === "staff_access_denied") {
          setError("This account does not have staff access.");
        } else if (err instanceof ApiError) {
          setError(err.message);
        } else {
          setError("Unable to load businesses.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [getAccessToken, logout, navigate, refreshSession]);

  const pick = (biz: Business) => {
    const result = selectBusiness(biz);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    void navigate({ to: "/" });
  };

  const initials = (user?.name ?? "A")
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="relative min-h-screen bg-background pb-8">
      <div className="relative z-10 mx-auto flex min-h-screen w-full max-w-6xl flex-col px-4 py-5 sm:px-6 sm:py-6">
        <header className="flex items-center justify-between gap-4">
          <img
            src={LOGO_SRC}
            alt={`${BRAND_NAME} — ${BRAND_TAGLINE}`}
            className="h-14 w-auto max-w-[200px] object-contain sm:h-16"
          />

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="inline-flex items-center gap-3 rounded-full border border-border bg-card py-2 pl-2 pr-3 shadow-[var(--shadow-soft)] transition-colors hover:bg-muted/50"
              >
                <Avatar className="h-8 w-8">
                  <AvatarFallback className="bg-primary/15 text-xs font-semibold text-primary">
                    {initials}
                  </AvatarFallback>
                </Avatar>
                <span className="hidden max-w-[140px] truncate text-sm font-medium text-foreground sm:inline">
                  {user?.name ?? "Admin"}
                </span>
                <ChevronDown className="h-4 w-4 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem
                onClick={() => {
                  logout();
                  void navigate({ to: "/login" });
                }}
              >
                Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>

        <section className="mt-4 mb-8 text-center sm:mt-5 sm:mb-10">
          <p className="inline-flex items-center justify-center gap-2 text-sm text-muted-foreground sm:text-[15px]">
            <span>
              Signed in as <span className="font-medium text-foreground">{firstName}</span>
            </span>
          </p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground sm:text-[1.85rem]">
            Choose a business
          </h1>
        </section>

        {loading ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 py-20 text-muted-foreground">
            <p className="text-sm">Loading businesses…</p>
          </div>
        ) : error ? (
          <div className="mx-auto flex max-w-md flex-1 flex-col items-center justify-center gap-4 py-16 text-center">
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {error}
            </div>
            <Button
              type="button"
              variant="outline"
              className="rounded-lg"
              onClick={() => window.location.reload()}
            >
              Try again
            </Button>
          </div>
        ) : businesses.length === 0 ? (
          <div className="flex flex-1 items-center justify-center py-20 text-sm text-muted-foreground">
            No active businesses available.
          </div>
        ) : (
          <div className="flex flex-1 flex-wrap content-start justify-center gap-6">
            {businesses.map((biz) => {
              const panel = businessTypeToPanel(biz.type);
              const meta = panel ? PANEL_META[panel] : null;
              const Icon = panel ? panelIcons[panel] : Cake;
              const theme = themeStyles.primary;
              const selected = current === biz.public_id || (!current && currentPanel === panel);
              // The restaurant's uploaded image is its logo, which reads badly as a banner.
              const imageSrc =
                (panel === "restaurant" ? meta?.image : biz.image || meta?.image) ||
                "/panels/restaurant.jpg";
              const imageAlt = meta?.imageAlt ?? biz.name;
              const open = biz.is_accepting_orders;
              const isBanquet =
                String(biz.type) === "banquet_hall" || String(biz.type) === "banquet";
              const rating = biz.rating;
              const reviews = biz.review_count ?? 0;
              const menuTotal = biz.menu_items_count ?? 0;
              const menuAvailable = biz.available_items_count ?? 0;
              const invoiceReady = Boolean(biz.is_invoice_ready);
              const missingCount = biz.missing_fields?.length ?? 0;
              const legalName = biz.legal_name?.trim() || null;
              const gst = biz.gst_number?.trim() || null;
              const prefix = biz.invoice_prefix?.trim() || null;
              const stateLine = biz.state?.trim()
                ? `${biz.state}${biz.state_code ? ` · ${biz.state_code}` : ""}`
                : null;

              return (
                <article
                  key={biz.public_id}
                  className={cn(
                    "group relative flex w-full flex-col rounded-2xl border bg-card sm:w-[calc(50%-0.75rem)] xl:w-[calc(33.333%-1rem)] shadow-[var(--shadow-soft)] transition-[color,background-color,border-color,box-shadow] duration-300",
                    "hover:-translate-y-1 hover:shadow-[var(--shadow-elevated)]",
                    theme.ring,
                    selected ? "border-primary/55 ring-2 ring-primary/20" : "border-border/80",
                  )}
                >
                  <div className="relative">
                    <div className="relative h-40 overflow-hidden rounded-t-[1.3rem] bg-muted sm:h-44">
                      <CardHeroImage src={imageSrc} alt={imageAlt} />

                      <div className="absolute left-3 top-3 flex flex-wrap gap-2">
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold backdrop-blur-md",
                            open ? "bg-emerald-500/90 text-white" : "bg-black/55 text-white/90",
                          )}
                        >
                          <CircleDot className={cn("h-3 w-3", open && "animate-pulse")} />
                          {open ? "Accepting orders" : "Closed"}
                        </span>
                        {open &&
                          closedChannels(biz, String(biz.type)).map((c) => (
                            <span
                              key={c.field}
                              className="inline-flex items-center rounded-full bg-amber-400/95 px-3 py-1 text-[11px] font-semibold text-amber-950"
                            >
                              {c.label} closed
                            </span>
                          ))}
                        {invoiceReady ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-white/90 px-3 py-1 text-[11px] font-semibold text-emerald-700">
                            <CheckCircle2 className="h-3 w-3" /> Invoice ready
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/95 px-3 py-1 text-[11px] font-semibold text-amber-950">
                            <AlertTriangle className="h-3 w-3" /> Invoice incomplete
                          </span>
                        )}
                      </div>
                    </div>

                    <div
                      className={cn(
                        "absolute -bottom-6 right-4 z-20 grid h-12 w-12 place-items-center rounded-full border-[3px] border-white bg-white shadow-md",
                        theme.iconWrap,
                      )}
                    >
                      <Icon className="h-5 w-5" strokeWidth={1.5} />
                    </div>
                  </div>

                  <div className="flex flex-1 flex-col rounded-b-[1.3rem] px-5 pb-5 pt-8">
                    <h2 className="text-xl font-semibold tracking-tight text-foreground">
                      {biz.name}
                    </h2>
                    {meta?.tagline ? (
                      <p className="mt-0.5 text-xs font-medium text-muted-foreground">
                        {meta.tagline}
                      </p>
                    ) : null}
                    {legalName ? (
                      <p className="mt-1 truncate text-xs text-muted-foreground">{legalName}</p>
                    ) : null}

                    {!isBanquet ? (
                      <div className="mt-4 grid grid-cols-2 gap-2">
                        <div className="rounded-lg border border-border/70 bg-muted/30 px-3 py-3">
                          <div className="text-[11px] font-medium text-muted-foreground">
                            Rating
                          </div>
                          <div className="mt-1 flex items-center gap-1 text-sm font-semibold text-foreground">
                            <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
                            {rating != null ? rating.toFixed(1) : "—"}
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            {reviews > 0
                              ? `(${reviews.toLocaleString("en-IN")})`
                              : "No ratings yet"}
                          </div>
                        </div>
                        <div className="rounded-lg border border-border/70 bg-muted/30 px-3 py-3">
                          <div className="text-[11px] font-medium text-muted-foreground">Menu</div>
                          <div className="mt-1 text-sm font-semibold text-foreground">
                            {menuAvailable}
                            <span className="font-medium text-muted-foreground">/{menuTotal}</span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            items available
                          </div>
                        </div>
                      </div>
                    ) : null}

                    <div className="mt-3 mb-5 rounded-lg border border-border/70 bg-muted/20 px-3 py-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-[11px] font-medium text-muted-foreground">
                          GST & invoice
                        </div>
                        {prefix ? (
                          <span className="rounded-md bg-background px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                            {prefix}/…
                          </span>
                        ) : null}
                      </div>
                      {!invoiceReady && missingCount > 0 ? (
                        <p className="mt-2 text-[11px] leading-relaxed text-amber-700 dark:text-amber-400">
                          {missingCount} field{missingCount === 1 ? "" : "s"} missing before
                          invoices can be issued.
                        </p>
                      ) : null}
                      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
                        <dt className="text-muted-foreground">GSTIN</dt>
                        <dd className="truncate font-mono text-foreground">{gst || "—"}</dd>
                        <dt className="text-muted-foreground">State</dt>
                        <dd className="truncate capitalize text-foreground">{stateLine || "—"}</dd>
                      </dl>
                    </div>

                    <button
                      type="button"
                      onClick={() => pick(biz)}
                      className={cn(
                        "mt-auto inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg text-sm font-semibold transition-colors",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                        theme.button,
                      )}
                    >
                      Open dashboard
                      <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        <footer className="mt-8 grid gap-2 rounded-2xl border border-border/80 bg-card p-3 shadow-[var(--shadow-soft)] sm:grid-cols-2 lg:grid-cols-4">
          {FOOTER_TIPS.map((tip) => (
            <div key={tip.title} className="flex items-start gap-3 rounded-lg px-2 py-2">
              <span
                className={cn(
                  "mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground",
                )}
              >
                <tip.icon className="h-4 w-4" strokeWidth={1.5} />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-medium text-foreground">{tip.title}</div>
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{tip.body}</p>
              </div>
            </div>
          ))}
        </footer>
      </div>
    </div>
  );
}

/**
 * Wide photos fill the banner. Square-ish images (logos) would be zoomed and cropped by
 * object-cover, so show them whole over a blurred copy of themselves instead.
 */
function CardHeroImage({ src, alt }: { src: string; alt: string }) {
  const [isLogo, setIsLogo] = useState(false);

  useEffect(() => setIsLogo(false), [src]);

  if (isLogo) {
    return (
      <>
        <img
          src={src}
          alt=""
          aria-hidden
          className="absolute inset-0 h-full w-full scale-110 object-cover blur-2xl opacity-80"
        />
        <div className="pointer-events-none absolute inset-0 bg-black/10" />
        <img
          src={src}
          alt={alt}
          className="relative h-full w-full object-contain px-4 pb-3 pt-11 drop-shadow-lg"
          loading="eager"
        />
      </>
    );
  }

  return (
    <>
      <img
        src={src}
        alt={alt}
        className="h-full w-full object-cover"
        loading="eager"
        onLoad={(e) => {
          const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
          if (w && h && w / h < 1.25) setIsLogo(true);
        }}
      />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-black/15" />
    </>
  );
}
