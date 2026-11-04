/**
 * The editable pricing structure.
 *
 * Everything the deterministic engine needs to price a booking, held as data
 * rather than as prose for an LLM to interpret. The owner edits it at
 * /admin/pricing and prices change immediately — no deploy, and no model
 * inventing a Monday Special on a Wednesday.
 *
 * Rules that a booking form genuinely cannot decide are carried as notes and
 * applied by hand: the Friday community rate (no published figure, and
 * eligibility is unverifiable), loyalty, corporate membership, referral credit.
 *
 * This module is deliberately PURE — no database import. The admin editor is a
 * client component and needs `DEFAULT_PRICING_CONFIG`; pulling `lib/db` into the
 * browser bundle threw "DATABASE_URL environment variable is not set", since
 * that variable is (correctly) not exposed to the client. Reads and writes live
 * in `lib/pricing-config-store.ts`.
 */

export interface MultiDayTier {
  minDays: number;
  maxDays: number;
  percent: number;
}

/**
 * One configured package: a session length at a price.
 *
 * Packages are a list rather than four fixed fields so the owner can publish
 * whatever ladder suits the venue (2h, 3h, 4h, 5h, …), retire one without
 * losing its price, and add another without a deploy.
 *
 * `hours` is the package's identity — two packages covering the same length
 * would be ambiguous to price, so duplicates are collapsed on save.
 */
export interface PackageTier {
  /** Session length this package covers, in hours. Half hours allowed. */
  hours: number;
  /** What the customer sees. Blank falls back to a label derived from `hours`. */
  label: string;
  price: number;
  /** A deactivated package is kept, but never priced, quoted or advertised. */
  active: boolean;
}

/** The stored package ladder, including deactivated entries. */
export interface PackageConfig {
  tiers: PackageTier[];
  /** Charged per hour beyond the longest ACTIVE package. */
  extraHour: number;
}

/**
 * The priceable ladder in force: active packages only, ascending by hours, with
 * any promotional price already substituted in.
 *
 * Distinct from `PackageConfig` on purpose — the engine should not be able to
 * reach a deactivated package, so it is handed a list that cannot contain one.
 */
export interface PackageRates {
  tiers: { hours: number; label: string; price: number }[];
  extraHour: number;
}

/** The longest package a venue could plausibly sell; guards a typo'd 800. */
export const MAX_TIER_HOURS = 24;

/**
 * A time-boxed sale on the standard package rates.
 *
 * The window is judged against the day the BOOKING IS MADE (Lagos time), not
 * the day of the event — so a sale fills the order book now, whenever the
 * customer's event happens to fall.
 *
 * A promo rate of 0 means "this tier keeps its standard price", and a rate that
 * is not actually lower than the standard one is ignored: a promo must never be
 * able to raise what a customer pays.
 */
export interface PromoConfig {
  enabled: boolean;
  /** Headline on the banner, e.g. "November Sale". */
  name: string;
  /** One supporting line under the headline. May be empty. */
  blurb: string;
  /** Inclusive "YYYY-MM-DD", Lagos time. Empty means unbounded on that side. */
  startDate: string;
  endDate: string;
  /**
   * Sale price per package, keyed by that package's `hours` as a string.
   * A missing key or 0 means the package keeps its standard price.
   *
   * Keyed by hours rather than by list position so that adding, reordering or
   * retiring a package can never silently move a sale price onto a different
   * one — the worst possible failure for a live price list.
   */
  tierPrices: Record<string, number>;
  /** Sale rate for extra hours. 0 = keep the standard extra-hour rate. */
  extraHour: number;
}

export interface PricingConfig {
  packages: PackageConfig;
  /** Monday Special. `windowRate` applies only to a booking that exactly matches the window. */
  mondaySpecial: {
    enabled: boolean;
    /**
     * Monday rate per package, keyed by that package's `hours` as a string —
     * the same scheme the promo uses. A missing key or 0 leaves the package at
     * its standard rate on a Monday.
     *
     * Keyed by package rather than by a duration cap so that the rule stays
     * unambiguous whatever ladder the owner publishes: "the 3-hour package
     * costs this much on a Monday", not "anything up to 3 hours does".
     */
    tierPrices: Record<string, number>;
    windowRate: number;
    windowStart: string; // "HH:mm"
    windowEnd: string; // "HH:mm"
  };
  /** Tuesday Value Deal: book `qualifyingHours`, get `freeHours` free. */
  tuesdayDeal: {
    enabled: boolean;
    qualifyingHours: number;
    freeHours: number;
  };
  multiDay: MultiDayTier[];
  /** Optional sale on the package rates. Off by default. */
  promo: PromoConfig;
  earlyBooking: { enabled: boolean; minDaysAhead: number; percent: number };
  vatRate: number;
  /** Add-on prices. Empty until the owner supplies rates; extras stay "quoted separately". */
  extraPrices: Record<string, number>;
  fridayCommunityNote: string;
  manualNotes: string[];
}

export const DEFAULT_PRICING_CONFIG: PricingConfig = {
  packages: {
    tiers: [
      { hours: 3, label: "3 Hours", price: 100_000, active: true },
      { hours: 4, label: "Half Day (4 Hours)", price: 120_000, active: true },
      { hours: 8, label: "Full Day (8 Hours)", price: 180_000, active: true },
    ],
    extraHour: 30_000,
  },
  mondaySpecial: {
    enabled: true,
    tierPrices: { "3": 85_000 },
    windowRate: 160_000,
    windowStart: "10:00",
    windowEnd: "15:00",
  },
  tuesdayDeal: { enabled: true, qualifyingHours: 4, freeHours: 1 },
  multiDay: [
    { minDays: 2, maxDays: 2, percent: 5 },
    { minDays: 3, maxDays: 5, percent: 10 },
  ],
  // Off, with no rates set — an existing pricing_config row that predates this
  // field normalises to exactly this, so nothing changes until the owner says so.
  promo: {
    enabled: false,
    name: "",
    blurb: "",
    startDate: "",
    endDate: "",
    tierPrices: {},
    extraHour: 0,
  },
  earlyBooking: { enabled: true, minDaysAhead: 14, percent: 5 },
  vatRate: 7.5,
  extraPrices: {},
  fridayCommunityNote:
    "A community rate may apply for NGOs, educational organisations, startups and youth development programmes. Contact us and we will adjust before payment.",
  manualNotes: [],
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const money = (v: unknown, fallback: number): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};
const pct = (v: unknown, fallback: number): number => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : fallback;
};
const time = (v: unknown, fallback: string): string =>
  typeof v === "string" && HHMM.test(v) ? v : fallback;
/** An ISO date, or "" for an open-ended side of the promo window. */
const isoDate = (v: unknown): string =>
  typeof v === "string" && ISO_DATE.test(v.trim()) ? v.trim() : "";
const str = (v: unknown, max: number): string =>
  typeof v === "string" ? v.trim().slice(0, max) : "";

/** Hours, rounded to the nearest half and clamped to something sellable. */
const tierHours = (v: unknown): number | null => {
  const n = Math.round(Number(v) * 2) / 2;
  return Number.isFinite(n) && n > 0 && n <= MAX_TIER_HOURS ? n : null;
};

/** `hours` as it is used for a `tierPrices` key. */
export function tierKey(hours: number): string {
  return String(hours);
}

/** The label to show for a package, falling back to one derived from `hours`. */
export function resolveTierLabel(tier: Pick<PackageTier, "hours" | "label">): string {
  if (tier.label) return tier.label;
  const h = tier.hours;
  // The two the venue has always sold by name rather than by duration.
  if (h === 8) return "Full Day (8 Hours)";
  if (h === 4) return "Half Day (4 Hours)";
  const n = Number.isInteger(h) ? String(h) : h.toFixed(1);
  return `${n} Hour${h === 1 ? "" : "s"}`;
}

/**
 * The fixed four-field package shape this config used before packages became a
 * list, mapped onto the ladder that replaced it.
 *
 * The live row predates the change, so this runs on every read until the owner
 * next saves. It must be exact: these are the prices customers are being
 * charged right now.
 */
const LEGACY_TIERS: { key: "hours3" | "halfDay" | "fullDay"; hours: number; label: string }[] = [
  { key: "hours3", hours: 3, label: "3 Hours" },
  { key: "halfDay", hours: 4, label: "Half Day (4 Hours)" },
  { key: "fullDay", hours: 8, label: "Full Day (8 Hours)" },
];

/** True for a stored `packages` written before the ladder existed. */
function isLegacyPackages(raw: unknown): boolean {
  return !!raw && typeof raw === "object" && !Array.isArray((raw as PackageConfig).tiers);
}

function migrateLegacyPackages(raw: Record<string, unknown>): PackageConfig {
  return {
    tiers: LEGACY_TIERS.map(({ key, hours, label }) => ({
      hours,
      label,
      price: money(raw[key], 0),
      active: true,
    })).filter((t) => t.price > 0),
    extraHour: money(raw.extraHour, 0),
  };
}

/**
 * Sanitise a "price per package" map — the shape the promo and the Monday
 * Special both use to attach an alternative rate to a package by its hours.
 * Unparseable keys and non-positive prices are dropped rather than stored.
 */
function normaliseTierPrices(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries((raw ?? {}) as Record<string, unknown>)) {
    const hours = tierHours(k);
    const n = money(v, 0);
    if (hours !== null && n > 0) out[tierKey(hours)] = n;
  }
  return out;
}

/**
 * The Monday Special's old shape: one flat rate for any Monday session of up to
 * three hours, from before packages were a ladder.
 *
 * Under any ladder, the shortest package covering such a session is the one at
 * three hours, so pinning the rate there reproduces the old rule exactly for
 * the published packages while removing the hardcoded duration.
 */
function migrateLegacyMondayRate(hours3: unknown): Record<string, number> {
  const n = money(hours3, 0);
  return n > 0 ? { [tierKey(3)]: n } : {};
}

/** The old promo shape — four fixed sale prices — keyed onto the ladder. */
function migrateLegacyPromoPrices(raw: Record<string, unknown>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const { key, hours } of LEGACY_TIERS) {
    const n = money(raw[key], 0);
    if (n > 0) out[tierKey(hours)] = n;
  }
  return out;
}

function normalisePackages(raw: unknown, fallback: PackageConfig): PackageConfig {
  if (isLegacyPackages(raw)) {
    const migrated = migrateLegacyPackages(raw as Record<string, unknown>);
    return migrated.tiers.length > 0 ? migrated : fallback;
  }

  const r = (raw ?? {}) as Partial<PackageConfig>;
  const seen = new Set<number>();
  const tiers: PackageTier[] = [];

  for (const entry of Array.isArray(r.tiers) ? r.tiers : []) {
    const hours = tierHours(entry?.hours);
    // `hours` is the package's identity, so a duplicate is not a second package
    // — it is the same one twice, and pricing it would be ambiguous.
    if (hours === null || seen.has(hours)) continue;
    const price = money(entry?.price, 0);
    seen.add(hours);
    tiers.push({
      hours,
      label: str(entry?.label, 60),
      price,
      // A package priced at nothing would make bookings free, so it is held
      // back rather than dropped — the owner can see it and fix the figure.
      active: entry?.active !== false && price > 0,
    });
  }

  tiers.sort((a, b) => a.hours - b.hours);

  // Nothing sellable left (an empty list, or every price blank) would mean no
  // price at all, so fall back rather than take pricing down. The admin API
  // rejects this before it can ever be stored.
  if (!tiers.some((t) => t.active)) return fallback;

  return { tiers, extraHour: money(r.extraHour, fallback.extraHour) };
}

/**
 * Coerce anything stored (or posted by an admin) into a complete, sane config.
 * Never throws — a malformed field falls back to the default rather than taking
 * pricing down.
 */
export function normalisePricingConfig(raw: unknown): PricingConfig {
  const d = DEFAULT_PRICING_CONFIG;
  const r = (raw ?? {}) as Partial<PricingConfig>;
  const m = r.mondaySpecial ?? d.mondaySpecial;
  const t = r.tuesdayDeal ?? d.tuesdayDeal;
  const e = r.earlyBooking ?? d.earlyBooking;

  const multiDay = (Array.isArray(r.multiDay) ? r.multiDay : d.multiDay)
    .map((tier) => ({
      minDays: Math.max(1, Math.round(Number(tier?.minDays) || 0)),
      maxDays: Math.max(1, Math.round(Number(tier?.maxDays) || 0)),
      percent: pct(tier?.percent, 0),
    }))
    .filter((tier) => tier.maxDays >= tier.minDays && tier.percent > 0)
    // Longest run first, so the best applicable tier is found by a simple scan.
    .sort((a, b) => b.minDays - a.minDays);

  // A config written before the promo existed has no `promo` key at all, so
  // every field here falls back to "off" rather than to a live sale.
  const rawPromo = (r.promo ?? {}) as Partial<PromoConfig> & {
    packages?: Record<string, unknown>;
  };
  // The promo's sale prices moved from four fixed fields to a map keyed by the
  // package's hours when packages became a ladder. A row written before that
  // still carries the old shape, and it is a LIVE sale — migrate, don't drop.
  const legacyPromo = rawPromo.packages && !rawPromo.tierPrices;
  const tierPrices = legacyPromo
    ? migrateLegacyPromoPrices(rawPromo.packages!)
    : normaliseTierPrices(rawPromo.tierPrices);

  const promo: PromoConfig = {
    enabled: rawPromo.enabled === true,
    name: str(rawPromo.name, 60),
    blurb: str(rawPromo.blurb, 160),
    startDate: isoDate(rawPromo.startDate),
    endDate: isoDate(rawPromo.endDate),
    tierPrices,
    extraHour: money(
      legacyPromo ? rawPromo.packages!.extraHour : rawPromo.extraHour,
      0
    ),
  };
  // A window typed backwards would otherwise never open; treating it as a
  // single-sided window is a guess, so drop the end date and let the owner fix it.
  if (promo.startDate && promo.endDate && promo.endDate < promo.startDate) {
    promo.endDate = promo.startDate;
  }

  const extraPrices: Record<string, number> = {};
  for (const [k, v] of Object.entries(r.extraPrices ?? {})) {
    const n = Math.round(Number(v));
    if (Number.isFinite(n) && n > 0) extraPrices[k] = n;
  }

  return {
    packages: normalisePackages(r.packages, d.packages),
    mondaySpecial: {
      enabled: m.enabled !== false,
      // A row written before the Monday rate was keyed by package still carries
      // the flat `hours3` figure, and it is a live rate — migrate, don't drop.
      tierPrices:
        m.tierPrices === undefined
          ? migrateLegacyMondayRate((m as { hours3?: unknown }).hours3)
          : normaliseTierPrices(m.tierPrices),
      windowRate: money(m.windowRate, d.mondaySpecial.windowRate),
      windowStart: time(m.windowStart, d.mondaySpecial.windowStart),
      windowEnd: time(m.windowEnd, d.mondaySpecial.windowEnd),
    },
    tuesdayDeal: {
      enabled: t.enabled !== false,
      qualifyingHours: Math.max(1, Number(t.qualifyingHours) || d.tuesdayDeal.qualifyingHours),
      freeHours: Math.max(0, Number(t.freeHours) || d.tuesdayDeal.freeHours),
    },
    multiDay: multiDay.length > 0 ? multiDay : d.multiDay,
    promo,
    earlyBooking: {
      enabled: e.enabled !== false,
      minDaysAhead: Math.max(0, Math.round(Number(e.minDaysAhead) || d.earlyBooking.minDaysAhead)),
      percent: pct(e.percent, d.earlyBooking.percent),
    },
    vatRate: pct(r.vatRate, d.vatRate),
    extraPrices,
    fridayCommunityNote:
      typeof r.fridayCommunityNote === "string" ? r.fridayCommunityNote : d.fridayCommunityNote,
    manualNotes: Array.isArray(r.manualNotes)
      ? r.manualNotes.filter((n): n is string => typeof n === "string")
      : d.manualNotes,
  };
}

/**
 * Human wording for the multi-day tiers, e.g. "5% off 2 consecutive days ·
 * 10% off 3–5 days". Shared by every surface that advertises the discount so
 * the pricing section, the incentives cards and the FAQ cannot drift apart.
 */
export function describeMultiDayTiers(config: PricingConfig): string {
  return [...config.multiDay]
    .sort((a, b) => a.minDays - b.minDays)
    .map(
      (t) =>
        `${t.percent}% off ${
          t.minDays === t.maxDays
            ? `${t.minDays} consecutive days`
            : `${t.minDays}–${t.maxDays} days`
        }`
    )
    .join(" · ");
}

// ─── Promotional pricing ──────────────────────────────────────────────────────

/**
 * Today's date in Africa/Lagos as "YYYY-MM-DD".
 *
 * Lagos is UTC+1 year-round with no DST, so a fixed offset is exact rather than
 * merely close. Doing this by hand keeps the function pure and usable in the
 * browser, which `Intl` with a timeZone would also manage but far more slowly
 * on a path the booking form hits on every keystroke.
 */
export function lagosToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 60 * 60_000).toISOString().slice(0, 10);
}

/** The package rates actually in force, and whether a promo produced them. */
export interface EffectiveRates {
  /** What a booking is priced at today. */
  packages: PackageRates;
  /** The undiscounted rates, for struck-through display and savings maths. */
  standard: PackageRates;
  /** True only when the promo window is open AND it lowers at least one tier. */
  active: boolean;
  /** The promo's display name while `active`, else "". */
  name: string;
}

/** Whether `today` falls inside the promo's window, ignoring the rates. */
export function isPromoWindowOpen(
  promo: PromoConfig,
  today: string = lagosToday()
): boolean {
  if (!promo.enabled) return false;
  if (promo.startDate && today < promo.startDate) return false;
  if (promo.endDate && today > promo.endDate) return false;
  return true;
}

/** The sellable ladder: active packages only, ascending, labels resolved. */
export function activeRates(packages: PackageConfig): PackageRates {
  return {
    tiers: packages.tiers
      .filter((t) => t.active)
      .sort((a, b) => a.hours - b.hours)
      .map((t) => ({ hours: t.hours, label: resolveTierLabel(t), price: t.price })),
    extraHour: packages.extraHour,
  };
}

/**
 * Resolve the rates to charge today.
 *
 * A promo price is honoured only where it is both set (> 0) and strictly lower
 * than the standard price, so a half-filled or mistyped promo can only ever
 * cost the customer less — never more. A sale price left behind on a package
 * that has since been retired is simply never reached, because the ladder is
 * built from the active packages and the sale prices are looked up against it.
 */
export function effectiveRates(
  config: PricingConfig,
  today: string = lagosToday()
): EffectiveRates {
  const standard = activeRates(config.packages);
  const inactive: EffectiveRates = { packages: standard, standard, active: false, name: "" };

  if (!isPromoWindowOpen(config.promo, today)) return inactive;

  let lowered = false;
  const tiers = standard.tiers.map((tier) => {
    const sale = config.promo.tierPrices[tierKey(tier.hours)] ?? 0;
    if (sale > 0 && sale < tier.price) {
      lowered = true;
      return { ...tier, price: sale };
    }
    return tier;
  });

  const saleExtra = config.promo.extraHour;
  const extraHour =
    saleExtra > 0 && saleExtra < standard.extraHour ? saleExtra : standard.extraHour;
  if (extraHour < standard.extraHour) lowered = true;

  if (!lowered) return inactive;
  return {
    packages: { tiers, extraHour },
    standard,
    active: true,
    name: config.promo.name || "Special Offer",
  };
}

/**
 * Everything a price list needs to render: each active package with what it
 * costs today and what it cost before any sale.
 *
 * Shared by the pricing section, the booking banner and the promo strip so they
 * cannot drift apart, and so none of them has to know how a sale is resolved.
 */
export interface DisplayTier {
  hours: number;
  label: string;
  /** What a customer pays today. */
  price: number;
  /** The pre-sale price; equal to `price` when no sale applies. */
  standardPrice: number;
  onPromo: boolean;
}

export interface PriceList {
  tiers: DisplayTier[];
  extraHour: { price: number; standardPrice: number; onPromo: boolean };
  promoActive: boolean;
  promoName: string;
}

export function priceList(
  config: PricingConfig,
  today: string = lagosToday()
): PriceList {
  const rates = effectiveRates(config, today);
  return {
    tiers: rates.packages.tiers.map((tier, i) => {
      const standardPrice = rates.standard.tiers[i]?.price ?? tier.price;
      return {
        hours: tier.hours,
        label: tier.label,
        price: tier.price,
        standardPrice,
        onPromo: tier.price < standardPrice,
      };
    }),
    extraHour: {
      price: rates.packages.extraHour,
      standardPrice: rates.standard.extraHour,
      onPromo: rates.packages.extraHour < rates.standard.extraHour,
    },
    promoActive: rates.active,
    promoName: rates.name,
  };
}

/**
 * Why this config must not be saved, or null when it is fine.
 *
 * Enforced at the write boundary so a price list that cannot charge anyone
 * never reaches the database; `normalisePricingConfig` falls back to defaults
 * on read, which is a safety net, not a substitute for refusing bad input.
 */
/**
 * Why a posted package ladder cannot be stored, or null.
 *
 * Runs on the RAW payload, because `normalisePricingConfig` deliberately falls
 * back to the built-in defaults when a ladder has nothing sellable in it. That
 * fallback is right on read — it keeps the site pricing when a row is corrupt —
 * but on write it would mask the problem and quietly republish the default
 * price list over whatever the owner actually charges.
 */
export function validatePostedPackages(raw: unknown): string | null {
  // The pre-ladder shape: accepted as-is, since migration derives the packages.
  if (isLegacyPackages(raw)) {
    const legacy = raw as Record<string, unknown>;
    const any = LEGACY_TIERS.some(({ key }) => money(legacy[key], 0) > 0);
    return any ? null : "Give at least one package a price.";
  }

  const tiers = (raw as Partial<PackageConfig>)?.tiers;
  if (!Array.isArray(tiers)) return "Packages are missing.";

  const bad = tiers.find((t) => t?.active !== false && money(t?.price, 0) <= 0);
  if (bad) {
    return `Give "${resolveTierLabel({
      hours: Number(bad.hours) || 0,
      label: str(bad.label, 60),
    })}" a price above zero, or deactivate it.`;
  }

  const usable = tiers.some(
    (t) => t?.active !== false && tierHours(t?.hours) !== null && money(t?.price, 0) > 0
  );
  return usable
    ? null
    : "Keep at least one active package — there would be no price to charge.";
}

export function validatePricingConfig(config: PricingConfig): string | null {
  const active = config.packages.tiers.filter((t) => t.active);
  if (active.length === 0) {
    return "Keep at least one active package — there would be no price to charge.";
  }
  const priced = config.packages.tiers.find((t) => t.active && t.price <= 0);
  if (priced) {
    return `Give "${resolveTierLabel(priced)}" a price above zero, or deactivate it.`;
  }
  return null;
}

/** "5 Nov", for promo window copy. Parsed as UTC so it cannot slip a day. */
function shortDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const mon = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][m - 1];
  return `${d} ${mon}${y === new Date().getUTCFullYear() ? "" : ` ${y}`}`;
}

/**
 * Human wording for the promo window — "Ends 30 Nov", "1–30 Nov", or "" when
 * the promo runs open-endedly. Shared so the banner, the pricing section and
 * the admin status line cannot drift apart.
 */
export function describePromoWindow(promo: PromoConfig): string {
  const { startDate: from, endDate: to } = promo;
  if (from && to) return `${shortDate(from)} – ${shortDate(to)}`;
  if (to) return `Ends ${shortDate(to)}`;
  if (from) return `From ${shortDate(from)}`;
  return "";
}

export type PromoStatus =
  | "off"          // switched off
  | "scheduled"    // on, but the window hasn't opened yet
  | "running"      // on, open, and actually lowering a rate
  | "ended"        // on, but the window has closed
  | "no-effect";   // on and open, but no rate beats the standard one

/** The promo's state today — drives the admin status line. */
export function promoStatus(
  config: PricingConfig,
  today: string = lagosToday()
): PromoStatus {
  const p = config.promo;
  if (!p.enabled) return "off";
  if (p.startDate && today < p.startDate) return "scheduled";
  if (p.endDate && today > p.endDate) return "ended";
  return effectiveRates(config, today).active ? "running" : "no-effect";
}
