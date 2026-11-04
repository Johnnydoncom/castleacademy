/**
 * The Monday Special after it stopped being tied to a hardcoded three hours.
 *
 * Monday rates are now attached to a package by its hours, the same scheme the
 * promo uses, so the rule stays unambiguous whatever ladder the owner publishes.
 */
import { computePrice } from "../lib/pricing";
import { normalisePricingConfig, type PricingConfig } from "../lib/pricing-config";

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
// 2026-12-07 is a Monday; 2026-12-09 a Wednesday.
const MON = "2026-12-07";
const WED = "2026-12-09";
const at = (cfg: PricingConfig, date: string, start: string, end: string) =>
  computePrice({ days: [{ date, startTime: start, endTime: end }], participants: 10 }, cfg, TODAY);
const price = (cfg: PricingConfig, date: string, start: string, end: string) =>
  at(cfg, date, start, end).baseSubtotal;

// ════════════════════════════════════════════════════════════════════════════
// 1. The live production row migrates its flat `hours3` rate.
// ════════════════════════════════════════════════════════════════════════════
const LIVE_ROW = {
  packages: { hours3: 75000, halfDay: 95000, fullDay: 150000, extraHour: 20000 },
  mondaySpecial: {
    enabled: false, hours3: 65000, windowRate: 160000,
    windowStart: "10:00", windowEnd: "15:00",
  },
  tuesdayDeal: { enabled: false, qualifyingHours: 4, freeHours: 1 },
  multiDay: [{ minDays: 3, maxDays: 5, percent: 5 }],
  promo: { enabled: false, name: "", blurb: "", startDate: "", endDate: "", packages: {} },
  earlyBooking: { enabled: false, minDaysAhead: 30, percent: 5 },
  vatRate: 7.5, extraPrices: {}, fridayCommunityNote: "", manualNotes: [],
};

console.log("-- Migration of the live row --");
const live = normalisePricingConfig(LIVE_ROW);
check("flat hours3 becomes a 3-hour package rate", live.mondaySpecial.tierPrices, { "3": 65000 });
check("window rate untouched", live.mondaySpecial.windowRate, 160000);
check("still switched off, as in production", live.mondaySpecial.enabled, false);
check("off means Mondays price normally", price(live, MON, "09:00", "12:00"), 75000);

// Switched on, it must behave exactly as the old `hours <= 3` rule did for
// this ladder: 1h, 2h and 3h all fall in the 3-hour package.
const liveOn = normalisePricingConfig({
  ...LIVE_ROW,
  mondaySpecial: { ...LIVE_ROW.mondaySpecial, enabled: true },
});
console.log("\n-- Switched on, the old rule is reproduced exactly --");
check("1h Monday", price(liveOn, MON, "09:00", "10:00"), 65000);
check("2h Monday", price(liveOn, MON, "09:00", "11:00"), 65000);
check("3h Monday", price(liveOn, MON, "09:00", "12:00"), 65000);
check("3.5h Monday falls in the 4h package, no Monday rate", price(liveOn, MON, "09:00", "12:30"), 95000);
check("8h Monday, no Monday rate set", price(liveOn, MON, "08:00", "16:00"), 150000);
check("Wednesday is unaffected", price(liveOn, WED, "09:00", "12:00"), 75000);
check("line names the special", at(liveOn, MON, "09:00", "12:00").lines[0].label.includes("Monday Special"), true);
check("line names the package", at(liveOn, MON, "09:00", "12:00").lines[0].label.includes("3 Hours"), true);

console.log("\n-- The exact-window rate still works --");
// 10:00-15:00 is five hours, which falls in the 8h package at 150k; 160k is
// dearer, so the cheaper-of rule keeps the package price.
check("dearer window rate is not charged", price(liveOn, MON, "10:00", "15:00"), 150000);
const cheapWindow = normalisePricingConfig({
  ...LIVE_ROW,
  mondaySpecial: { ...LIVE_ROW.mondaySpecial, enabled: true, windowRate: 120000 },
});
check("cheaper window rate is charged", price(cheapWindow, MON, "10:00", "15:00"), 120000);
// An hour short of the window: no window rate, so it is simply the package
// that covers four hours.
check("only at those exact times", price(cheapWindow, MON, "10:00", "14:00"), 95000);
check("and only on a Monday", price(cheapWindow, WED, "10:00", "15:00"), 150000);
check("a zero window rate is off", price(normalisePricingConfig({
  ...LIVE_ROW, mondaySpecial: { ...LIVE_ROW.mondaySpecial, enabled: true, windowRate: 0 },
}), MON, "10:00", "15:00"), 150000);

// ════════════════════════════════════════════════════════════════════════════
// 2. The generalisation: a Monday rate on any package the owner chooses.
// ════════════════════════════════════════════════════════════════════════════
console.log("-- A Monday rate on any package --");
const ladder = normalisePricingConfig({
  ...LIVE_ROW,
  packages: {
    tiers: [
      { hours: 2, label: "", price: 50000, active: true },
      { hours: 3, label: "", price: 75000, active: true },
      { hours: 4, label: "", price: 95000, active: true },
      { hours: 8, label: "", price: 150000, active: true },
    ],
    extraHour: 20000,
  },
  mondaySpecial: {
    enabled: true,
    // Rates on packages that had no concept of one before.
    tierPrices: { "2": 35000, "4": 70000, "8": 120000 },
    windowRate: 0, windowStart: "10:00", windowEnd: "15:00",
  },
});
check("2h Monday rate", price(ladder, MON, "09:00", "11:00"), 35000);
check("3h has no Monday rate, pays standard", price(ladder, MON, "09:00", "12:00"), 75000);
check("4h Monday rate", price(ladder, MON, "09:00", "13:00"), 70000);
check("8h Monday rate", price(ladder, MON, "08:00", "16:00"), 120000);
check("all unaffected on a Wednesday", [
  price(ladder, WED, "09:00", "11:00"),
  price(ladder, WED, "09:00", "13:00"),
  price(ladder, WED, "08:00", "16:00"),
], [50000, 95000, 150000]);

console.log("\n-- A Monday rate never raises a price --");
const dearMonday = normalisePricingConfig({
  ...ladder, mondaySpecial: { ...ladder.mondaySpecial, tierPrices: { "2": 90000 } },
});
check("a dearer Monday rate is ignored", price(dearMonday, MON, "09:00", "11:00"), 50000);
check("...and the line does not claim a special", at(dearMonday, MON, "09:00", "11:00").lines[0].label.includes("Monday Special"), false);

console.log("\n-- Over-length Mondays keep their extra hours --");
// 10h runs past the 8h package: 150k + 2 extra hours. The 8h Monday rate of
// 120k must NOT replace that, or the two extra hours vanish.
check("10h Monday is not undercut by the 8h rate", price(ladder, MON, "08:00", "18:00"), 150000 + 2 * 20000);
check("10h Wednesday matches", price(ladder, WED, "08:00", "18:00"), 150000 + 2 * 20000);

console.log("\n-- Retiring a package retires its Monday rate with it --");
const hidden = normalisePricingConfig({
  ...ladder,
  packages: {
    ...ladder.packages,
    tiers: ladder.packages.tiers.map((t) => (t.hours === 2 ? { ...t, active: false } : t)),
  },
});
check("a 2h booking now uses the 3h package at its standard price", price(hidden, MON, "09:00", "11:00"), 75000);
check("the 2h Monday rate is kept for later", hidden.mondaySpecial.tierPrices["2"], 35000);

console.log("\n-- Cheapest wins among package rate, window rate and promo --");
const all = normalisePricingConfig({
  ...ladder,
  mondaySpecial: {
    enabled: true, tierPrices: { "8": 120000 },
    windowRate: 110000, windowStart: "10:00", windowEnd: "15:00",
  },
  promo: {
    enabled: true, name: "Flash", blurb: "", startDate: "", endDate: "",
    tierPrices: { "8": 100000 }, extraHour: 0,
  },
});
// 10:00-15:00 falls in the 8h package. Monday package 120k, window 110k,
// promo 100k -> promo is cheapest.
check("promo undercuts both Monday rates", price(all, MON, "10:00", "15:00"), 100000);
check("...and the line says so", at(all, MON, "10:00", "15:00").lines[0].label.includes("Flash"), true);

const promoDearer = normalisePricingConfig({
  ...all, promo: { ...all.promo, tierPrices: { "8": 130000 } },
});
check("otherwise the cheaper window rate wins", price(promoDearer, MON, "10:00", "15:00"), 110000);
check("...labelled as the Monday Special", at(promoDearer, MON, "10:00", "15:00").lines[0].label.includes("Monday Special"), true);

console.log("\n-- Config hygiene --");
check("junk keys dropped", normalisePricingConfig({
  ...ladder, mondaySpecial: { ...ladder.mondaySpecial, tierPrices: { abc: 5, "3": 60000, "4": 0, "900": 1 } },
}).mondaySpecial.tierPrices, { "3": 60000 });
check("new shape wins over a stale hours3", normalisePricingConfig({
  ...ladder,
  mondaySpecial: { ...ladder.mondaySpecial, hours3: 999999, tierPrices: { "3": 60000 } },
}).mondaySpecial.tierPrices, { "3": 60000 });
check("no Monday data at all is simply empty", normalisePricingConfig({
  ...ladder, mondaySpecial: { enabled: true, windowRate: 0, windowStart: "10:00", windowEnd: "15:00" },
}).mondaySpecial.tierPrices, {});

const twice = normalisePricingConfig(normalisePricingConfig(LIVE_ROW));
check("migration is idempotent", twice.mondaySpecial.tierPrices, { "3": 65000 });

console.log(fails === 0 ? "\nAll checks passed." : "\n" + fails + " FAILED");
process.exit(fails === 0 ? 0 : 1);
