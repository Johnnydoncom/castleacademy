import { createHash } from "crypto";
import {
  areConsecutive,
  MAX_DAYS,
  MAX_PARTICIPANTS,
  MAX_DURATION_HOURS,
  sortDays,
  type DaySchedule,
} from "./booking-schema";
import { loadPricingConfig } from "./pricing-config-store";
import {
  effectiveRates,
  lagosToday,
  tierKey,
  type EffectiveRates,
  type PackageRates,
  type PricingConfig,
} from "./pricing-config";
import { naira } from "./format-money";

/**
 * The pricing engine. Server-only.
 *
 * `/api/quote` and `/api/book` both price through `getOrCreateQuote`, which is
 * what makes "the quoted price is the charged price" true rather than merely
 * likely.
 *
 * Fully deterministic. Prices were previously produced by an LLM reading
 * `pricing-rules.txt` as a prompt; that was removed because it was demonstrably
 * wrong — it applied the Monday Special to Wednesdays (₦85,000 instead of
 * ₦100,000) and attached unexplained discounts to non-consecutive days. Every
 * rule that can be computed from a booking now lives in `pricing_config`, which
 * the owner edits at /admin/pricing.
 *
 * Rules that a booking form cannot decide — the Friday community rate (no
 * published figure, eligibility unverifiable), loyalty, corporate membership,
 * referral credit — are surfaced as notes and applied by hand.
 */

// ─── Constants ────────────────────────────────────────────────────────────────

/**
 * Fallback VAT rate. The live rate comes from `pricing_config`; this is only
 * used by callers that report a rate before a quote exists.
 */
export const VAT_RATE = parseFloat(process.env.VAT_RATE || "7.5");


// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * Everything — and only what — can move the price.
 *
 * `extras` is absent: add-on rates are empty in the pricing config, so extras
 * are quoted separately rather than silently priced at zero.
 *
 * `eventType` is absent too — nothing in the price list varies by it, and
 * including it delayed the live quote until the customer had reached step 2,
 * breaking the panel's promise that a price appears as soon as dates and times
 * are chosen.
 */
export interface PricingInput {
  /** One entry per booked day, each with its own hours. Always sorted by date. */
  days: DaySchedule[];
  participants: number;
}

export interface QuoteLine {
  label: string;
  /** `null` means "quoted separately" — render a note, not an amount. */
  amount: number | null;
  tone?: "default" | "discount" | "muted";
}

export interface PricingResult {
  quoteId: string;
  /** Always "deterministic" — kept so stored quotes from before remain readable. */
  source: "ai" | "deterministic";
  /** Total booked hours across every day. */
  hours: number;
  /** Number of booked days. */
  days: number;
  lines: QuoteLine[];
  baseSubtotal: number; // pre-discount, pre-VAT
  discountAmount: number;
  discountApplied: string;
  subtotal: number; // post-discount, pre-VAT → bookings.invoice_subtotal
  breakdown: string; // → bookings.invoice_breakdown
  vatRate: number;
  vatAmount: number; // → bookings.invoice_vat
  total: number; // → bookings.invoice_total; the amount actually charged
  extrasPriced: boolean;
  /** True when any booked day is a Friday, so the community-rate note shows. */
  hasFriday?: boolean;
  /** Name of the promotion that lowered these rates, when one did. */
  promoName?: string;
  /** What the promotion took off, pre-VAT, versus the standard rates. */
  promoSavings?: number;
}

export type BarePricing = Omit<PricingResult, "quoteId" | "source">;

// ─── Pure helpers ─────────────────────────────────────────────────────────────

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Duration of a single day's session, in hours. Assumes end > start. */
export function durationHours(startTime: string, endTime: string): number {
  const [sh, sm] = startTime.split(":").map(Number);
  const [eh, em] = endTime.split(":").map(Number);
  return (eh * 60 + em - (sh * 60 + sm)) / 60;
}

/** Inclusive day count between two "YYYY-MM-DD" strings. */
export function dayCount(startDate: string, endDate: string): number {
  const a = Date.parse(`${startDate}T00:00:00Z`);
  const b = Date.parse(`${endDate}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000) + 1;
}

export function applyVat(
  subtotal: number,
  vatRate: number = VAT_RATE
): { vatAmount: number; total: number } {
  const vatAmount = Math.round((subtotal * vatRate) / 100);
  return { vatAmount, total: subtotal + vatAmount };
}

/** Calendar days between today (Africa/Lagos, UTC+1 no DST) and a date string. */
function daysUntil(startDate: string): number {
  const now = new Date();
  const lagosNow = new Date(now.getTime() + (60 + now.getTimezoneOffset()) * 60_000);
  const today = Date.UTC(
    lagosNow.getFullYear(),
    lagosNow.getMonth(),
    lagosNow.getDate()
  );
  return Math.round((Date.parse(`${startDate}T00:00:00Z`) - today) / 86_400_000);
}

/**
 * Narrow untrusted input to a `PricingInput`, or `null` if it isn't one.
 * Key order in the returned object is fixed — it is part of the cache-key
 * contract, since the id is a hash of the serialised input.
 */
export function canonicalPricingInput(raw: unknown): PricingInput | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;

  const participants = Number(r.participants);
  if (!Number.isInteger(participants)) return null;
  if (participants < 1 || participants > MAX_PARTICIPANTS) return null;

  if (!Array.isArray(r.days) || r.days.length < 1 || r.days.length > MAX_DAYS) {
    return null;
  }

  const days: DaySchedule[] = [];
  const seen = new Set<string>();

  for (const entry of r.days as unknown[]) {
    if (!entry || typeof entry !== "object") return null;
    const e = entry as Record<string, unknown>;
    const date = String(e.date ?? "");
    const startTime = String(e.startTime ?? "").slice(0, 5);
    const endTime = String(e.endTime ?? "").slice(0, 5);

    if (!DATE_RE.test(date) || seen.has(date)) return null;
    if (!TIME_RE.test(startTime) || !TIME_RE.test(endTime)) return null;

    const hours = durationHours(startTime, endTime);
    if (hours <= 0 || hours > MAX_DURATION_HOURS) return null;

    seen.add(date);
    days.push({ date, startTime, endTime });
  }

  // Sorted so that the same set of days always hashes to the same quote id,
  // whatever order the client sent them in.
  return { days: sortDays(days), participants };
}

/** Weekday index for a "YYYY-MM-DD" string. 0 = Sunday, 1 = Monday. */
function weekdayOf(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * Package tier for a duration, ignoring weekday specials.
 *
 * Takes the rates rather than the whole config so the same function prices both
 * at standard rates and at promotional ones — which is what lets the engine
 * compare the two and charge the lower.
 */
function standardTier(
  hours: number,
  p: PackageRates
): {
  price: number;
  label: string;
  /**
   * Hours of the package that covers this session, or null when it runs past
   * the longest one and is priced as that package plus extra hours. Callers
   * that attach an alternative rate to a package — the Monday Special — key
   * off this, and must not apply one when it is null: the rate would replace
   * the base price and silently swallow the extra hours.
   */
  coveredBy: number | null;
} {
  // A session is charged at the SHORTEST package that covers it, which is what
  // made "3 Hours" cover anything up to three hours before packages became a
  // configurable ladder. `tiers` is active-only and already ascending.
  const fit = p.tiers.find((t) => hours <= t.hours);
  if (fit) return { price: fit.price, label: fit.label, coveredBy: fit.hours };

  // Longer than anything on the list: the longest package plus extra hours.
  const top = p.tiers[p.tiers.length - 1];
  if (!top) {
    // Unreachable — `normalisePricingConfig` guarantees an active package and
    // the admin API refuses to store a ladder without one. Priced at nothing
    // rather than crashing, so a booking can still be taken and corrected.
    return { price: 0, label: "Quoted separately", coveredBy: null };
  }
  const extra = Math.ceil(hours - top.hours);
  return {
    price: top.price + extra * p.extraHour,
    label: `${top.label} + ${extra} Extra Hour${extra > 1 ? "s" : ""}`,
    coveredBy: null,
  };
}

/**
 * Price for one day, applying the promotional rate and any weekday special.
 *
 * Weekday specials are alternative RATES, not percentage discounts, so they
 * replace the base tier price. A promotion is also an alternative rate, so the
 * two compete rather than stack: the day is charged at whichever is lower and
 * the line names the one that won. Percentage discounts (multi-day, early
 * booking) then apply to the total on top of that.
 */
function priceDay(
  day: DaySchedule,
  cfg: PricingConfig,
  rates: EffectiveRates
): { price: number; label: string; special: string | null; promo: string | null } {
  const hours = durationHours(day.startTime, day.endTime);
  const dow = weekdayOf(day.date);
  const tier = standardTier(hours, rates.packages);

  /** The promo's name when it genuinely lowered this tier, else null. */
  const promoOn = (h: number): string | null =>
    rates.active &&
    standardTier(h, rates.packages).price < standardTier(h, rates.standard).price
      ? rates.name
      : null;

  /** Charge the weekday special or the promotional tier — whichever is less. */
  const cheaperOf = (
    specialPrice: number,
    specialName: string,
    specialLabel: string
  ) =>
    specialPrice <= tier.price
      ? { price: specialPrice, label: specialLabel, special: specialName, promo: null }
      : { price: tier.price, label: tier.label, special: null, promo: promoOn(hours) };

  // ── Monday Special ───────────────────────────────────────────────────────
  if (dow === 1 && cfg.mondaySpecial.enabled) {
    const ms = cfg.mondaySpecial;

    // Two independent Monday rates can apply: one attached to the package the
    // session falls in, and one tied to an exact time window. They are gathered
    // rather than checked in order, so whichever is cheaper wins no matter
    // which was configured — the same rule used everywhere else here.
    const candidates: number[] = [];

    // Only when a package genuinely covers the session: on a longer booking the
    // package rate would replace the base price and lose the extra hours with it.
    const byPackage =
      tier.coveredBy !== null ? (ms.tierPrices[tierKey(tier.coveredBy)] ?? 0) : 0;
    if (byPackage > 0) candidates.push(byPackage);

    // The published line reads "Full Day: ₦160,000 – 10am To 3pm", so this rate
    // is tied to that exact window rather than to any long Monday booking.
    if (
      ms.windowRate > 0 &&
      day.startTime === ms.windowStart &&
      day.endTime === ms.windowEnd
    ) {
      candidates.push(ms.windowRate);
    }

    if (candidates.length > 0) {
      // The line already shows the booked times, so it is labelled with the
      // package it falls in rather than repeating the window.
      return cheaperOf(Math.min(...candidates), "Monday Special", tier.label);
    }
  }

  // ── Tuesday Value Deal: book N hours, get M free ─────────────────────────
  if (dow === 2 && cfg.tuesdayDeal.enabled) {
    const td = cfg.tuesdayDeal;
    const covered = td.qualifyingHours + td.freeHours;
    if (hours > td.qualifyingHours && hours <= covered) {
      // Charged as though only the qualifying hours were booked — at whichever
      // rates are in force, so during a promo the free hours come off the
      // promotional rate rather than the standard one. The deal reshapes which
      // tier is charged; the promo sets what that tier costs, so unlike the
      // Monday rates these two are not alternatives and both apply.
      const charged = standardTier(td.qualifyingHours, rates.packages);
      return {
        price: charged.price,
        label: charged.label,
        special: `Tuesday Value Deal — ${td.freeHours} hour${td.freeHours === 1 ? "" : "s"} free`,
        promo: promoOn(td.qualifyingHours),
      };
    }
  }

  return { price: tier.price, label: tier.label, special: null, promo: promoOn(hours) };
}

function formatDayLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][dt.getUTCDay()];
  const mon = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][m - 1];
  return `${wd} ${d} ${mon}`;
}

/**
 * The full price calculation.
 *
 * Each day is charged on its own tier (with any weekday special) and the day
 * prices are summed. Charging the whole booking at one day's tier — what the
 * old single-window model did — overcharges any programme whose days differ.
 *
 * Percentage discounts do not stack: the single largest applicable one wins.
 * The price list does not say they combine, and not stacking is the safer read.
 */
export function computePrice(
  input: PricingInput,
  cfg: PricingConfig,
  today: string = lagosToday()
): BarePricing {
  const days = sortDays(input.days);
  // Whether a promotion is running is decided by the day the booking is made,
  // not the day of the event, so this is resolved once here and threaded
  // through — a booking cannot be priced half in the sale and half out of it.
  const rates = effectiveRates(cfg, today);
  // The same rates with the promotion switched off, so the saving is measured
  // by re-running the real pricing rather than by subtracting tier figures that
  // a weekday special may have replaced anyway.
  const listRates: EffectiveRates = {
    packages: rates.standard,
    standard: rates.standard,
    active: false,
    name: "",
  };

  const lines: QuoteLine[] = [];
  let baseSubtotal = 0;
  let listSubtotal = 0;
  let totalHours = 0;
  const specials = new Set<string>();

  for (const day of days) {
    const hours = durationHours(day.startTime, day.endTime);
    const { price, label, special, promo } = priceDay(day, cfg, rates);
    totalHours += hours;
    baseSubtotal += price;
    listSubtotal += rates.active ? priceDay(day, cfg, listRates).price : price;
    if (special) specials.add(special);
    lines.push({
      label:
        `${formatDayLabel(day.date)} · ${day.startTime}–${day.endTime} · ${label}` +
        [promo, special].filter(Boolean).map((s) => ` · ${s}`).join(""),
      amount: price,
    });
  }

  const promoSavings = Math.max(0, listSubtotal - baseSubtotal);
  const promoApplied = rates.active && promoSavings > 0;

  // ── Percentage discounts — largest single one wins ────────────────────────
  const dates = days.map((d) => d.date);
  const consecutive = areConsecutive(dates);

  let discountPct = 0;
  let discountApplied = "None";

  if (consecutive) {
    // Multi-day discounts are written for CONSECUTIVE days, so a Mon/Wed/Fri
    // booking does not qualify. Tiers are pre-sorted longest-run-first.
    const tier = cfg.multiDay.find(
      (t) => days.length >= t.minDays && days.length <= t.maxDays
    );
    if (tier) {
      discountPct = tier.percent;
      discountApplied = `${days.length} Consecutive Days — ${tier.percent}%`;
    }
  }

  if (
    cfg.earlyBooking.enabled &&
    dates.length > 0 &&
    daysUntil(dates[0]) >= cfg.earlyBooking.minDaysAhead &&
    cfg.earlyBooking.percent > discountPct
  ) {
    discountPct = cfg.earlyBooking.percent;
    discountApplied = `Early Booking (${cfg.earlyBooking.minDaysAhead}+ days) — ${cfg.earlyBooking.percent}%`;
  }

  const discountAmount = Math.round((baseSubtotal * discountPct) / 100);
  if (discountAmount > 0) {
    lines.push({ label: discountApplied, amount: -discountAmount, tone: "discount" });
  }

  const subtotal = baseSubtotal - discountAmount;
  const { vatAmount, total } = applyVat(subtotal, cfg.vatRate);

  const dayWord = `${days.length} day${days.length === 1 ? "" : "s"}`;
  const parts = [`${dayWord}, ${totalHours} hours total`];
  if (promoApplied) {
    // Named in the stored breakdown so an invoice raised during a sale explains
    // its own figures months later, when the promo is long over.
    parts.push(`${rates.name} — saving ${naira(promoSavings)} before VAT`);
  }
  if (specials.size > 0) parts.push([...specials].join("; "));
  if (discountAmount > 0) parts.push(`less ${discountPct}% (${discountApplied})`);

  return {
    hours: totalHours,
    days: days.length,
    lines,
    baseSubtotal,
    discountAmount,
    discountApplied,
    subtotal,
    breakdown: parts.join(", "),
    vatRate: cfg.vatRate,
    vatAmount,
    total,
    extrasPriced: Object.keys(cfg.extraPrices).length > 0,
    /** Days that fall on a Friday, so the caller can show the community note. */
    hasFriday: dates.some((d) => weekdayOf(d) === 5),
    ...(promoApplied ? { promoName: rates.name, promoSavings } : {}),
  };
}

// ─── Quote identity ──────────────────────────────────────────────────────────

/** Stable serialisation — fixed order, so a reordered payload hashes the same. */
function canonicalJson(input: PricingInput): string {
  return JSON.stringify([
    input.days.map((d) => [d.date, d.startTime, d.endTime]),
    input.participants,
  ]);
}

/**
 * Content-addressed quote id: same booking + same pricing config always
 * produce the same id, and therefore the same numbers. Editing rates in
 * /admin/pricing changes the config hash, which invalidates outstanding quotes
 * automatically — exactly what you want when a price changes.
 *
 * This is a cache key the server re-derives from the submitted booking, never a
 * carrier for an amount. A client cannot influence its own price by sending a
 * different id; a mismatched id is ignored and recomputed.
 */
export async function computeQuoteId(
  input: PricingInput,
  configHash: string
): Promise<string> {
  return createHash("sha256")
    .update(`${canonicalJson(input)}|${configHash}`)
    .digest("hex");
}

// ─── Entry point ─────────────────────────────────────────────────────────────

/**
 * The one function callers should use. Deterministic, so `/api/quote` and
 * `/api/book` cannot disagree; the cache exists to save the work, not to make
 * the answer stable.
 */
export async function getOrCreateQuote(
  input: PricingInput
): Promise<PricingResult> {
  const { config, hash } = await loadPricingConfig();

  // The promo's rates are already inside `hash`, but whether its window is OPEN
  // changes with the calendar alone — no config edit, so no hash change. Without
  // this, a quote cached on the last day of a sale would be served back, at the
  // sale price, for as long as the identical booking kept being requested.
  const today = lagosToday();
  const promoKey = effectiveRates(config, today).active ? "promo:on" : "promo:off";
  const quoteId = await computeQuoteId(input, `${hash}|${promoKey}`);

  // Imported lazily so this module stays usable without a database.
  const { readQuote, writeQuote } = await import("./quote-store");

  const cached = await readQuote(quoteId);
  if (cached) return cached;

  const result: PricingResult = {
    // Same `today` the cache key was built from, so the key and the figures it
    // stores can never disagree across a midnight boundary.
    ...computePrice(input, config, today),
    quoteId,
    source: "deterministic",
  };

  await writeQuote(quoteId, input, result);
  return result;
}

/** Customer-facing notes that cannot be computed — shown alongside the quote. */
export async function getPricingNotes(): Promise<{
  fridayCommunityNote: string;
  manualNotes: string[];
}> {
  const { config } = await loadPricingConfig();
  return {
    fridayCommunityNote: config.fridayCommunityNote,
    manualNotes: config.manualNotes,
  };
}
