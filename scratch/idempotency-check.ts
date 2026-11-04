import { normalisePricingConfig } from "../lib/pricing-config";
import { hashConfig } from "../lib/pricing-config-store";
const LIVE = {
  packages: { hours3: 75000, halfDay: 95000, fullDay: 150000, extraHour: 20000 },
  mondaySpecial: { enabled: false, hours3: 65000, windowRate: 160000, windowStart: "10:00", windowEnd: "15:00" },
  tuesdayDeal: { enabled: false, qualifyingHours: 4, freeHours: 1 },
  multiDay: [{ minDays: 5, maxDays: 7, percent: 10 }, { minDays: 3, maxDays: 5, percent: 5 }],
  promo: { enabled: true, name: "End of Year Promo", blurb: "b", startDate: "2026-11-01", endDate: "2027-01-30",
           packages: { hours3: 50000, halfDay: 60000, fullDay: 100000, extraHour: 10000 } },
  earlyBooking: { enabled: false, minDaysAhead: 30, percent: 5 },
  vatRate: 7.5, extraPrices: {}, fridayCommunityNote: "", manualNotes: [],
};
const once = normalisePricingConfig(LIVE);
const twice = normalisePricingConfig(once);
const thrice = normalisePricingConfig(JSON.parse(JSON.stringify(twice)));
const same = JSON.stringify(once) === JSON.stringify(twice) && JSON.stringify(twice) === JSON.stringify(thrice);
console.log(same ? "PASS  normalise is idempotent" : "FAIL  normalise is NOT idempotent");
console.log(hashConfig(once) === hashConfig(thrice) ? "PASS  config hash is stable" : "FAIL  hash drifts");
process.exit(same ? 0 : 1);
