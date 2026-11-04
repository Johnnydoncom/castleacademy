import { computePrice } from "../lib/pricing";
import {
  DEFAULT_PRICING_CONFIG,
  normalisePricingConfig,
  priceList,
  promoStatus,
  resolveTierLabel,
  validatePricingConfig,
  type PricingConfig,
} from "../lib/pricing-config";

let fails = 0;
const check = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  const detail = ok
    ? ""
    : "\n        got " + JSON.stringify(got) + "\n       want " + JSON.stringify(want);
  console.log((ok ? "PASS  " : "FAIL  ") + name + detail);
};
const day = (date: string, s = "09:00", e = "12:00") => ({ date, startTime: s, endTime: e });
const price = (cfg: PricingConfig, days: ReturnType<typeof day>[], today: string) =>
  computePrice({ days, participants: 10 }, cfg, today);

// ════════════════════════════════════════════════════════════════════════════
// 1. THE LIVE ROW, exactly as read from production on 2026-11-04.
// ════════════════════════════════════════════════════════════════════════════
const LIVE_ROW = {
  packages: { hours3: 75000, halfDay: 95000, fullDay: 150000, extraHour: 20000 },
  mondaySpecial: {
    enabled: false, hours3: 65000, windowRate: 160000,
    windowStart: "10:00", windowEnd: "15:00",
  },
  tuesdayDeal: { enabled: false, qualifyingHours: 4, freeHours: 1 },
  multiDay: [
    { minDays: 5, maxDays: 7, percent: 10 },
    { minDays: 3, maxDays: 5, percent: 5 },
  ],
  promo: {
    enabled: true,
    name: "End of Year Promo",
    blurb: "Book any session between November and January and save",
    startDate: "2026-11-01",
    endDate: "2027-01-30",
    packages: { hours3: 50000, halfDay: 60000, fullDay: 100000, extraHour: 10000 },
  },
  earlyBooking: { enabled: false, minDaysAhead: 30, percent: 5 },
  vatRate: 7.5,
  extraPrices: {},
  fridayCommunityNote: "",
  manualNotes: [],
};

const live = normalisePricingConfig(LIVE_ROW);

console.log("-- Migration of the live production row --");
check("3 packages migrated", live.packages.tiers.length, 3);
check("ladder", live.packages.tiers, [
  { hours: 3, label: "3 Hours", price: 75000, active: true },
  { hours: 4, label: "Half Day (4 Hours)", price: 95000, active: true },
  { hours: 8, label: "Full Day (8 Hours)", price: 150000, active: true },
]);
check("extra hour preserved", live.packages.extraHour, 20000);
check("promo sale prices migrated", live.promo.tierPrices, { "3": 50000, "4": 60000, "8": 100000 });
check("promo extra hour migrated", live.promo.extraHour, 10000);
check("promo still enabled", live.promo.enabled, true);
check("promo window intact", [live.promo.startDate, live.promo.endDate], ["2026-11-01", "2027-01-30"]);
check("promo running today", promoStatus(live, "2026-11-04"), "running");

console.log("\n-- Prices charged today must be UNCHANGED by this refactor --");
const q3 = price(live, [day("2026-11-10")], "2026-11-04");
check("3h  (promo)", q3.baseSubtotal, 50000);
check("2h  -> 3h package", price(live, [day("2026-11-10", "09:00", "11:00")], "2026-11-04").baseSubtotal, 50000);
check("3.5h -> 4h package", price(live, [day("2026-11-10", "09:00", "12:30")], "2026-11-04").baseSubtotal, 60000);
check("4h  (promo)", price(live, [day("2026-11-10", "09:00", "13:00")], "2026-11-04").baseSubtotal, 60000);
check("8h  (promo)", price(live, [day("2026-11-10", "08:00", "16:00")], "2026-11-04").baseSubtotal, 100000);
check("10h -> 8h + 2 extra", price(live, [day("2026-11-10", "08:00", "18:00")], "2026-11-04").baseSubtotal, 100000 + 2 * 10000);
check("label on the line", q3.lines[0].label.includes("3 Hours"), true);
check("promo named", q3.promoName, "End of Year Promo");
check("savings", q3.promoSavings, 25000);
check("VAT and total", [q3.vatAmount, q3.total], [3750, 53750]);

console.log("\n-- After the promo ends, standard rates resume --");
check("3h  standard", price(live, [day("2027-03-10")], "2027-02-01").baseSubtotal, 75000);
check("8h  standard", price(live, [day("2027-03-10", "08:00", "16:00")], "2027-02-01").baseSubtotal, 150000);
check("10h standard", price(live, [day("2027-03-10", "08:00", "18:00")], "2027-02-01").baseSubtotal, 150000 + 2 * 20000);

console.log("\n-- Multi-day percentage still stacks on the promo --");
const three = price(live, [day("2026-12-01"), day("2026-12-02"), day("2026-12-03")], "2026-11-04");
check("3 days x 50k", three.baseSubtotal, 150000);
check("5% off", three.discountAmount, 7500);
check("total", three.total, Math.round((150000 - 7500) * 1.075));

// ════════════════════════════════════════════════════════════════════════════
// 2. THE NEW CAPABILITY. The ladder from the owner's own example.
// ════════════════════════════════════════════════════════════════════════════
console.log("\n-- A custom ladder: 2h/3h/4h/5h/8h --");
const ladder = normalisePricingConfig({
  ...LIVE_ROW,
  packages: {
    tiers: [
      { hours: 2, label: "", price: 50000, active: true },
      { hours: 3, label: "", price: 75000, active: true },
      { hours: 4, label: "", price: 95000, active: true },
      { hours: 5, label: "", price: 110000, active: true },
      { hours: 8, label: "", price: 150000, active: true },
    ],
    extraHour: 20000,
  },
  promo: { ...LIVE_ROW.promo, enabled: false },
});
check("5 packages", ladder.packages.tiers.length, 5);
check(
  "auto labels",
  ladder.packages.tiers.map((t) => resolveTierLabel(t)),
  ["2 Hours", "3 Hours", "Half Day (4 Hours)", "5 Hours", "Full Day (8 Hours)"]
);
check("1h  -> 2h package", price(ladder, [day("2026-12-02", "09:00", "10:00")], "2026-11-04").baseSubtotal, 50000);
check("2h  -> 2h package", price(ladder, [day("2026-12-02", "09:00", "11:00")], "2026-11-04").baseSubtotal, 50000);
check("2.5h-> 3h package", price(ladder, [day("2026-12-02", "09:00", "11:30")], "2026-11-04").baseSubtotal, 75000);
check("5h  -> 5h package", price(ladder, [day("2026-12-02", "09:00", "14:00")], "2026-11-04").baseSubtotal, 110000);
check("6h  -> 8h package", price(ladder, [day("2026-12-02", "09:00", "15:00")], "2026-11-04").baseSubtotal, 150000);
check("9h  -> 8h + 1 extra", price(ladder, [day("2026-12-02", "08:00", "17:00")], "2026-11-04").baseSubtotal, 170000);

console.log("\n-- Deactivating a package removes it from pricing and display --");
const noFive = normalisePricingConfig({
  ...ladder,
  packages: {
    ...ladder.packages,
    tiers: ladder.packages.tiers.map((t) => (t.hours === 5 ? { ...t, active: false } : t)),
  },
});
check("5h package retained in config", noFive.packages.tiers.length, 5);
check("but not in the price list", priceList(noFive, "2026-11-04").tiers.map((t) => t.hours), [2, 3, 4, 8]);
check("5h booking now pays the 8h price", price(noFive, [day("2026-12-02", "09:00", "14:00")], "2026-11-04").baseSubtotal, 150000);
check("its price is kept for later", noFive.packages.tiers.find((t) => t.hours === 5)?.price, 110000);

console.log("\n-- Deleting removes it entirely --");
const deleted = normalisePricingConfig({
  ...ladder,
  packages: { ...ladder.packages, tiers: ladder.packages.tiers.filter((t) => t.hours !== 5) },
});
check("4 packages left", deleted.packages.tiers.length, 4);

console.log("\n-- Extra hours follow the longest ACTIVE package --");
const topOff = normalisePricingConfig({
  ...ladder,
  packages: {
    ...ladder.packages,
    tiers: ladder.packages.tiers.map((t) => (t.hours === 8 ? { ...t, active: false } : t)),
  },
});
check("7h with the 8h hidden", price(topOff, [day("2026-12-02", "09:00", "16:00")], "2026-11-04").baseSubtotal, 110000 + 2 * 20000);

console.log("\n-- Sale prices key off hours, so reordering cannot move them --");
const reordered = normalisePricingConfig({
  ...ladder,
  packages: { ...ladder.packages, tiers: [...ladder.packages.tiers].reverse() },
  promo: {
    enabled: true, name: "Flash", blurb: "", startDate: "", endDate: "",
    tierPrices: { "2": 40000, "5": 90000 }, extraHour: 0,
  },
});
check("re-sorted ascending", reordered.packages.tiers.map((t) => t.hours), [2, 3, 4, 5, 8]);
check("2h sale applied", price(reordered, [day("2026-12-02", "09:00", "11:00")], "2026-11-04").baseSubtotal, 40000);
check("5h sale applied", price(reordered, [day("2026-12-02", "09:00", "14:00")], "2026-11-04").baseSubtotal, 90000);
check("3h untouched", price(reordered, [day("2026-12-02", "09:00", "12:00")], "2026-11-04").baseSubtotal, 75000);

console.log("\n-- A sale price left on a retired package is never charged --");
const staleSale = normalisePricingConfig({
  ...reordered,
  packages: { ...reordered.packages, tiers: reordered.packages.tiers.filter((t) => t.hours !== 2) },
});
check("2h gone, a 2h booking pays the 3h price", price(staleSale, [day("2026-12-02", "09:00", "11:00")], "2026-11-04").baseSubtotal, 75000);

console.log("\n-- Config hygiene --");
check("duplicate hours collapsed", normalisePricingConfig({
  packages: { tiers: [
    { hours: 3, label: "A", price: 10000, active: true },
    { hours: 3, label: "B", price: 99000, active: true },
  ], extraHour: 5000 },
}).packages.tiers.length, 1);
check("zero-priced package is held back", normalisePricingConfig({
  packages: { tiers: [
    { hours: 3, label: "", price: 75000, active: true },
    { hours: 4, label: "", price: 0, active: true },
  ], extraHour: 5000 },
}).packages.tiers[1].active, false);
check("empty ladder falls back to defaults", normalisePricingConfig({
  packages: { tiers: [], extraHour: 1 },
}).packages.tiers, DEFAULT_PRICING_CONFIG.packages.tiers);
check("all-inactive falls back to defaults", normalisePricingConfig({
  packages: { tiers: [{ hours: 3, label: "", price: 75000, active: false }], extraHour: 1 },
}).packages.tiers, DEFAULT_PRICING_CONFIG.packages.tiers);
check("absurd hours rejected", normalisePricingConfig({
  packages: { tiers: [
    { hours: 3, label: "", price: 75000, active: true },
    { hours: 800, label: "", price: 9, active: true },
  ], extraHour: 1 },
}).packages.tiers.length, 1);
check("half hours allowed", normalisePricingConfig({
  packages: { tiers: [{ hours: 2.5, label: "", price: 60000, active: true }], extraHour: 1 },
}).packages.tiers[0].hours, 2.5);
check("hours rounded to the nearest half", normalisePricingConfig({
  packages: { tiers: [{ hours: 2.7, label: "", price: 60000, active: true }], extraHour: 1 },
}).packages.tiers[0].hours, 2.5);

console.log("\n-- validatePricingConfig guards the write boundary --");
check("good config passes", validatePricingConfig(ladder), null);
check("no active package rejected", typeof validatePricingConfig({
  ...ladder,
  packages: { ...ladder.packages, tiers: ladder.packages.tiers.map((t) => ({ ...t, active: false })) },
}), "string");
check("active-but-free rejected", typeof validatePricingConfig({
  ...ladder,
  packages: { ...ladder.packages, tiers: [{ hours: 3, label: "", price: 0, active: true }] },
}), "string");

console.log("\n-- Weekday specials still work against the ladder --");
const mon = normalisePricingConfig({
  ...ladder,
  mondaySpecial: {
    enabled: true, hours3: 65000, windowRate: 160000,
    windowStart: "10:00", windowEnd: "15:00",
  },
});
// 2026-12-07 is a Monday. The 2h package at 50k beats the 65k Monday rate.
check("2h Monday keeps the cheaper 2h package", price(mon, [day("2026-12-07", "09:00", "11:00")], "2026-11-04").baseSubtotal, 50000);
// The 3h package is 75k; the Monday 3h rate of 65k wins.
const m3 = price(mon, [day("2026-12-07", "09:00", "12:00")], "2026-11-04");
check("3h Monday takes the Monday Special", m3.baseSubtotal, 65000);
check("...and says so", m3.lines[0].label.includes("Monday Special"), true);

const tue = normalisePricingConfig({
  ...ladder,
  tuesdayDeal: { enabled: true, qualifyingHours: 4, freeHours: 1 },
});
// 2026-12-08 is a Tuesday: a 5h booking is charged at the 4h package, 95k.
check("Tuesday deal uses the 4h package", price(tue, [day("2026-12-08", "09:00", "14:00")], "2026-11-04").baseSubtotal, 95000);

console.log(fails === 0 ? "\nAll checks passed." : "\n" + fails + " FAILED");
process.exit(fails === 0 ? 0 : 1);
