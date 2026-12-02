/**
 * Kitchen new-order RING (not a soft beep).
 * Classic dual-tone phone/restaurant tablet pattern.
 */

let sharedCtx: AudioContext | null = null;

const audioListeners = new Set<() => void>();

/** True once the browser has allowed sound (after a user gesture). */
export function isAudioUnlocked(): boolean {
  return sharedCtx?.state === "running";
}

/** Subscribe to unlocked/locked changes (for UI status). Returns unsubscribe. */
export function subscribeAudioState(fn: () => void): () => void {
  audioListeners.add(fn);
  return () => audioListeners.delete(fn);
}

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx || sharedCtx.state === "closed") {
    sharedCtx = new Ctor();
    sharedCtx.onstatechange = () => audioListeners.forEach((fn) => fn());
  }
  return sharedCtx;
}

/**
 * Each business rings in its own pitch so staff can tell them apart without looking:
 * Restaurant = classic phone ring, Bakery = higher and brighter, Hall = soft two-note chime.
 */
export type SoundVariant = "restaurant" | "bakery" | "banquet_hall";

const TONES: Record<SoundVariant, readonly [number, number]> = {
  restaurant: [440, 480],
  bakery: [660, 720],
  banquet_hall: [523, 659],
};

function tonesFor(variant: string | null | undefined): readonly [number, number] {
  return variant && variant in TONES ? TONES[variant as SoundVariant] : TONES.restaurant;
}

function dualToneBurst(
  ctx: AudioContext,
  startAt: number,
  duration: number,
  volume: number,
  freqs: readonly number[] = TONES.restaurant,
  out: AudioNode = ctx.destination,
) {
  for (const freq of freqs) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, startAt);
    gain.gain.exponentialRampToValueAtTime(volume, startAt + 0.03);
    gain.gain.setValueAtTime(volume, startAt + duration - 0.05);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
    osc.connect(gain);
    gain.connect(out);
    osc.start(startAt);
    osc.stop(startAt + duration + 0.02);
  }
}

/**
 * Browsers keep AudioContext suspended until a user gesture. Call once at app
 * start so the first click/key/touch anywhere unlocks sound for later alerts.
 */
export function installAudioUnlock(): () => void {
  if (typeof window === "undefined") return () => {};
  getAudioContext();
  const events = ["pointerdown", "keydown", "touchstart"] as const;
  const unlock = () => {
    const ctx = getAudioContext();
    if (ctx && ctx.state === "suspended") void ctx.resume();
    if (ctx && ctx.state !== "suspended") {
      for (const e of events) window.removeEventListener(e, unlock);
    }
  };
  for (const e of events) window.addEventListener(e, unlock);
  return () => {
    for (const e of events) window.removeEventListener(e, unlock);
  };
}

/** Shorter two-pulse alert for cancellations / stock alerts. */
export function playAlertTone(variant?: string | null) {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === "suspended") void ctx.resume();
    const now = ctx.currentTime;
    const freqs = tonesFor(variant);
    dualToneBurst(ctx, now, 0.3, 0.2, freqs);
    dualToneBurst(ctx, now + 0.45, 0.3, 0.2, freqs);
  } catch {
    // Autoplay blocked — toast still notifies.
  }
}

// ── Continuous new-order alarm (rings until every new order is accepted) ─────

/** Rings are scheduled this far ahead on the audio clock, so a throttled tab keeps ringing. */
const ALARM_LOOKAHEAD_S = 20;
const ALARM_BURST_S = 0.4;
const ALARM_GAP_S = 0.2;
const ALARM_PAUSE_S = 1.0;
const ALARM_CYCLE_S = ALARM_BURST_S * 2 + ALARM_GAP_S + ALARM_PAUSE_S;
const ALARM_VOLUME = 0.22;

let alarm: {
  master: GainNode;
  nextAt: number;
  timer: ReturnType<typeof setInterval>;
  variant: string | null;
} | null = null;

/**
 * Start the looping "rinng-rinng" alarm. Safe to call repeatedly: it keeps ringing and only
 * restarts when the pitch (business) changes. Stop it with stopNewOrderAlarm().
 */
export function startNewOrderAlarm(variant?: string | null) {
  const key = variant ?? null;
  if (alarm && alarm.variant === key) return;
  stopNewOrderAlarm();

  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === "suspended") void ctx.resume();
    const master = ctx.createGain();
    master.connect(ctx.destination);
    const freqs = tonesFor(variant);

    const fill = () => {
      if (!alarm || alarm.master !== master) return;
      // The clock stands still while the context is locked; don't pile up rings in the past.
      if (alarm.nextAt < ctx.currentTime) alarm.nextAt = ctx.currentTime + 0.05;
      while (alarm.nextAt < ctx.currentTime + ALARM_LOOKAHEAD_S) {
        const t = alarm.nextAt;
        dualToneBurst(ctx, t, ALARM_BURST_S, ALARM_VOLUME, freqs, master);
        dualToneBurst(
          ctx,
          t + ALARM_BURST_S + ALARM_GAP_S,
          ALARM_BURST_S,
          ALARM_VOLUME,
          freqs,
          master,
        );
        alarm.nextAt += ALARM_CYCLE_S;
      }
    };

    alarm = {
      master,
      nextAt: ctx.currentTime + 0.05,
      timer: setInterval(fill, 1_000),
      variant: key,
    };
    fill();
  } catch {
    // Autoplay blocked — the blinking banner still shows.
  }
}

/** Silence the alarm at once (drops every ring already scheduled). */
export function stopNewOrderAlarm() {
  if (!alarm) return;
  const { master, timer } = alarm;
  alarm = null;
  clearInterval(timer);
  try {
    master.disconnect();
  } catch {
    // Already disconnected.
  }
}

/** Warning tone + spoken "Order is getting late" for a delayed order. */
export function playLateOrderAlert(code?: string) {
  playAlertTone();
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    const text = code ? `Order ${code} is getting late` : "Order is getting late";
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "en-IN";
    utter.rate = 0.95;
    utter.volume = 1;
    // Wait for the tone, then speak.
    window.setTimeout(() => window.speechSynthesis.speak(utter), 900);
  } catch {
    // Speech blocked — tone + red card still notify.
  }
}
