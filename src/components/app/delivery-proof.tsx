import { useState } from "react";
import { ImageOff } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { AdminOrder } from "@/lib/api/types";

type Lightbox = { src: string; label: string };

/**
 * Driver proof photos for an order (pickup, delivery, and the photo taken at the address when
 * the driver cancelled). URLs are used exactly as the API returns
 * them (they may be signed and expire), so nothing here caches them.
 */
export function DeliveryProof({
  order,
}: {
  order: Pick<
    AdminOrder,
    "pickup_photo_url" | "delivery_photo_url" | "cancel_photo_url" | "cancelled_by"
  >;
}) {
  const [lightbox, setLightbox] = useState<Lightbox | null>(null);
  const pickup = order.pickup_photo_url ?? null;
  const delivery = order.delivery_photo_url ?? null;
  const cancel = order.cancel_photo_url ?? null;
  const driverCancelled = order.cancelled_by === "driver";

  if (!pickup && !delivery && !cancel) return null;

  return (
    <section className="rounded-xl border bg-card p-4">
      <h3 className="text-sm font-semibold">Delivery proof</h3>
      <div className="mt-3 flex flex-wrap gap-4">
        <ProofThumb label="Pickup photo" src={pickup} onOpen={setLightbox} />
        {/* A driver-cancelled order never reached handover: no empty delivery slot. */}
        {(delivery || !driverCancelled) && (
          <ProofThumb label="Delivery photo" src={delivery} onOpen={setLightbox} />
        )}
        {(cancel || driverCancelled) && (
          <ProofThumb label="Cancel photo" src={cancel} onOpen={setLightbox} />
        )}
      </div>

      <Dialog open={!!lightbox} onOpenChange={(open) => !open && setLightbox(null)}>
        <DialogContent className="max-w-3xl gap-0 overflow-hidden rounded-2xl p-0">
          <div className="border-b px-4 py-3 pr-12">
            <DialogTitle className="text-sm font-semibold">{lightbox?.label}</DialogTitle>
          </div>
          {lightbox && (
            <div className="flex items-center justify-center bg-muted/30 p-3">
              <img
                src={lightbox.src}
                alt={lightbox.label}
                className="max-h-[78vh] w-auto max-w-full object-contain"
              />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function ProofThumb({
  label,
  src,
  onOpen,
}: {
  label: string;
  src: string | null;
  onOpen: (value: Lightbox) => void;
}) {
  // Remember which URL failed, so a fresh (re-signed) URL gets a new attempt.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const usable = src && src !== failedSrc ? src : null;

  return (
    <div className="flex flex-col gap-1.5">
      {usable ? (
        <button
          type="button"
          onClick={() => onOpen({ src: usable, label })}
          className="h-28 w-28 cursor-pointer overflow-hidden rounded-lg border bg-muted/40 transition-opacity hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`View ${label.toLowerCase()}`}
        >
          <img
            src={usable}
            alt={label}
            loading="lazy"
            onError={() => setFailedSrc(usable)}
            className="h-full w-full object-cover"
          />
        </button>
      ) : (
        <div className="flex h-28 w-28 flex-col items-center justify-center gap-1 rounded-lg border border-dashed bg-muted/20 text-muted-foreground">
          <ImageOff className="h-5 w-5" />
          <span className="text-xs">No photo</span>
        </div>
      )}
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
    </div>
  );
}
