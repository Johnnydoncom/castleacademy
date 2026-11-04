/**
 * Simulates the admin editor's save path end to end, without touching the
 * database: the exact sequence /api/admin/pricing performs on a PUT, run over
 * the live production config plus the edits an owner would actually make.
 */
import { computePrice } from "../lib/pricing";
import {
  MAX_TIER_HOURS,
  normalisePricingConfig,
  priceList,
  resolveTierLabel,
  tierKey,
  validatePostedPackages,
  validatePricingConfig,
  type PackageTier,
  type PricingConfig,
} from "../lib/pricing-config";
import { hashConfig } from "../lib/pricing-config-store";

let fails = 0;
const check = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  const detail = ok
    ? ""
    : "\n        got " + JSON.stringify(got) + "\n       want " + JSON.stringify(want);
  console.log((ok ? "PASS  " : "FAIL  ") + name + detail);
};

const TODAY = "2026-11-04";
const price = (cfg: PricingConfig, start: string, end: string) =>
  computePrice(
    { days: [{ date: "2026-12-10", startTime: start, endTime: end }], participants: 10 },
    cfg,
    TODAY
  ).baseSubtotal;

/** Exactly what the PUT route does, in the same order. */
function save(posted: unknown): { ok: true; config: PricingConfig } | { ok: false; error: string } {
  const problem =
    validatePostedPackages((posted as { packages?: unknown })?.packages) ??
    validatePricingConfig(normalisePricingConfig(posted));
  return problem
    ? { ok: false, error: problem }
    : { ok: true, config: normalisePricingConfig(posted) };
}

// The live production row, as the editor receives it from GET (already migrated).
const LIVE = normalisePricingConfig({
  packages: { hours3: 75000, halfDay: 95000, fullDay: 150000, extraHour: 20000 },
  mondaySpecial: { enabled: false, hours3: 65000, windowRate: 160000, windowStart: "10:00", windowEnd: "15:00" },
  tuesdayDeal: { enabled: false, qualifyingHours: 4, freeHours: 1 },
  multiDay: [{ minDays: 5, maxDays: 7, percent: 10 }, { minDays: 3, maxDays: 5, percent: 5 }],
  promo: {
    enabled: true, name: "End of Year Promo", blurb: "Book any session between November and January and save",
    startDate: "2026-11-01", endDate: "2027-01-30",
    packages: { hours3: 50000, halfDay: 60000, fullDay: 100000, extraHour: 10000 },
  },
  earlyBooking: { enabled: false, minDaysAhead: 30, percent: 5 },
  vatRate: 7.5, extraPrices: {}, fridayCommunityNote: "", manualNotes: [],
});

console.log("-- The editor's own operations --");

/** "Add package" picks one hour past the longest, as the button does. */
const addPackage = (tiers: PackageTier[]): PackageTier[] => {
  const longest = tiers.reduce((max, t) => Math.max(max, t.hours), 0);
  return [...tiers, { hours: Math.min(longest + 1, MAX_TIER_HOURS), label: "", price: 0, active: true }];
};

const added = addPackage(LIVE.packages.tiers);
check("Add lands past the longest package", added[added.length - 1].hours, 9);
check("...and does not collide", new Set(added.map((t) => t.hours)).size, added.length);

const addedPost = { ...LIVE, packages: { ...LIVE.packages, tiers: added } };
check("a new, unpriced package is refused on save", save(addedPost).ok, false);
// The editor blocks the save button on the same rule, so the owner is told
// before the request is made rather than after it is refused.
check("...and the editor blocks it too", typeof validatePricingConfig(addedPost as PricingConfig), "string");

console.log("\n-- A realistic editing session --");
// Owner: add a 2h package at 50k, retire the 4h half-day, delete the 8h full day,
// give the new 2h package a sale price, and raise the 3h price.
const edited = {
  ...LIVE,
  packages: {
    extraHour: 20000,
    tiers: [
      { hours: 2, label: "", price: 50000, active: true },
      { hours: 3, label: "", price: 80000, active: true },
      { hours: 4, label: "Half Day (4 Hours)", price: 95000, active: false },
      { hours: 5, label: "Workshop Day", price: 110000, active: true },
    ],
  },
  promo: { ...LIVE.promo, tierPrices: { ...LIVE.promo.tierPrices, [tierKey(2)]: 40000 } },
};

const result = save(edited);
check("save accepted", result.ok, true);
if (!result.ok) process.exit(1);
const saved = result.config;

check("ladder stored", saved.packages.tiers.map((t) => [t.hours, t.price, t.active]), [
  [2, 50000, true],
  [3, 80000, true],
  [4, 95000, false],
  [5, 110000, true],
]);
check("custom label kept", resolveTierLabel(saved.packages.tiers[3]), "Workshop Day");
check("retired package keeps its price", saved.packages.tiers[2].price, 95000);

console.log("\n-- What customers are now charged --");
// Promo is live: 2h sale 40k; 3h sale 50k (still set, and below the new 80k).
check("2h  -> 2h sale", price(saved, "09:00", "11:00"), 40000);
check("3h  -> 3h sale", price(saved, "09:00", "12:00"), 50000);
check("4h  -> 4h is hidden, so the 5h package", price(saved, "09:00", "13:00"), 110000);
check("5h  -> 5h package", price(saved, "09:00", "14:00"), 110000);
// Longest ACTIVE is 5h; the 8h package was deleted. 7h = 110k + 2 extra hours,
// and the running promo's extra-hour rate of 10k applies rather than the 20k.
check("7h  -> 5h + 2 promo extra hours", price(saved, "09:00", "16:00"), 110000 + 2 * 10000);

console.log("\n-- The public price list matches --");
const list = priceList(saved, TODAY);
check("only active packages listed", list.tiers.map((t) => t.hours), [2, 3, 5]);
check("labels", list.tiers.map((t) => t.label), ["2 Hours", "3 Hours", "Workshop Day"]);
check("prices shown", list.tiers.map((t) => [t.standardPrice, t.price, t.onPromo]), [
  [50000, 40000, true],
  [80000, 50000, true],
  [110000, 110000, false],
]);
check("promo still named", list.promoName, "End of Year Promo");

console.log("\n-- A sale price on the deleted 8h package is inert, not lost --");
check("8h sale still stored", saved.promo.tierPrices[tierKey(8)], 100000);
check("but nothing is priced at it", list.tiers.some((t) => t.price === 100000), false);

console.log("\n-- Changing the ladder invalidates outstanding quotes --");
check("config hash moves", hashConfig(LIVE) !== hashConfig(saved), true);

console.log("\n-- The editor cannot publish an unusable ladder --");
const allOff = save({ ...saved, packages: { ...saved.packages, tiers: saved.packages.tiers.map((t) => ({ ...t, active: false })) } });
check("everything deactivated is refused", allOff.ok, false);
const freebie = save({ ...saved, packages: { ...saved.packages, tiers: [{ hours: 3, label: "", price: 0, active: true }] } });
check("a free package is refused", freebie.ok, false);
check("...and the live config is untouched by a refusal", price(LIVE, "09:00", "12:00"), 50000);

console.log(fails === 0 ? "\nAll checks passed." : "\n" + fails + " FAILED");
process.exit(fails === 0 ? 0 : 1);
