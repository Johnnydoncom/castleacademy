/**
 * Regression checks for the referral / wallet arithmetic (lib/referral-rules.ts).
 * Pure — no database. Run: npx tsx scratch/referral-check.ts
 */
import {
  amountDue,
  computeReward,
  describeReward,
  isSelfReferral,
  normaliseCode,
  splitPayment,
  suggestCode,
  summariseLedger,
  validateCode,
  validateReward,
} from "../lib/referral-rules";

let failed = 0;
let passed = 0;
function eq(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL  ${name}\n      expected ${JSON.stringify(expected)}\n      got      ${JSON.stringify(actual)}`);
  }
}

// ── The owner's worked example ───────────────────────────────────────────────
// ₦5,000 wallet, ₦100,000 booking → pays ₦95,000.
eq("example: 5k wallet on 100k", splitPayment(100_000, 5_000, true), { walletApplied: 5_000, payable: 95_000 });
// With VAT the wallet comes off the VAT-inclusive total; VAT itself is unchanged.
eq("wallet off VAT-inclusive total", splitPayment(107_500, 5_000, true), { walletApplied: 5_000, payable: 102_500 });

// ── splitPayment ─────────────────────────────────────────────────────────────
eq("opted out uses nothing", splitPayment(100_000, 5_000, false), { walletApplied: 0, payable: 100_000 });
eq("wallet covers everything", splitPayment(80_000, 120_000, true), { walletApplied: 80_000, payable: 0 });
eq("exact cover", splitPayment(80_000, 80_000, true), { walletApplied: 80_000, payable: 0 });
eq("negative balance contributes nothing", splitPayment(80_000, -3_000, true), { walletApplied: 0, payable: 80_000 });
eq("empty wallet", splitPayment(80_000, 0, true), { walletApplied: 0, payable: 80_000 });
eq("zero total", splitPayment(0, 5_000, true), { walletApplied: 0, payable: 0 });
eq("garbage inputs are safe", splitPayment(NaN, NaN, true), { walletApplied: 0, payable: 0 });

// ── computeReward: % is on the PRE-VAT subtotal ──────────────────────────────
eq("5% of 100k subtotal", computeReward("percent", 5, 100_000), 5_000);
eq("2.5% rounds", computeReward("percent", 2.5, 75_001), 1_875);
eq("percent capped at 50", computeReward("percent", 500, 100_000), 50_000);
eq("fixed reward", computeReward("fixed", 7_500, 100_000), 7_500);
eq("fixed never exceeds the booking", computeReward("fixed", 50_000, 30_000), 30_000);
eq("zero subtotal earns nothing", computeReward("percent", 5, 0), 0);
eq("null subtotal earns nothing", computeReward("percent", 5, null as unknown as number), 0);
eq("zero rate earns nothing", computeReward("fixed", 0, 100_000), 0);
eq("negative rate earns nothing", computeReward("percent", -5, 100_000), 0);

// ── amountDue ────────────────────────────────────────────────────────────────
eq("due after wallet", amountDue(107_500, 5_000), 102_500);
eq("due with no wallet", amountDue(107_500, 0), 107_500);
eq("due null wallet (pre-migration row)", amountDue(107_500, null), 107_500);
eq("due never negative", amountDue(10_000, 20_000), 0);

// ── summariseLedger: only 'available' is spendable ───────────────────────────
eq(
  "ledger",
  summariseLedger([
    { amount: 5_000, status: "available" }, // matured reward
    { amount: 3_000, status: "pending" }, // event not yet happened
    { amount: -4_000, status: "available" }, // held / spent on a booking
    { amount: -2_000, status: "void" }, // hold returned
    { amount: 1_000, status: "void" }, // cancelled reward
    { amount: 500, status: "available" }, // admin credit
  ]),
  { balance: 1_500, pending: 3_000 }
);
eq("empty ledger", summariseLedger([]), { balance: 0, pending: 0 });

// ── codes ────────────────────────────────────────────────────────────────────
eq("normalise trims and uppercases", normaliseCode("  ada eze7k "), "ADAEZE7K");
eq("normalise non-string", normaliseCode(42), "");
eq("valid code", validateCode("ADAEZE7K2Q"), null);
eq("dash inside ok", validateCode("CASTLE-VIP"), null);
eq("too short", validateCode("AB") !== null, true);
eq("too long", validateCode("A".repeat(21)) !== null, true);
eq("leading dash", validateCode("-ABCD") !== null, true);
eq("symbols", validateCode("AB$CD") !== null, true);
const seq = [0.1, 0.5, 0.9, 0.3];
let i = 0;
const fixedRandom = () => seq[i++ % seq.length];
const s = suggestCode("Adaeze Okafor", fixedRandom);
eq("suggested code is valid", validateCode(s), null);
eq("suggested code uses first name", s.startsWith("ADAEZE"), true);
eq("suggested code fallback prefix", suggestCode("  ", fixedRandom).startsWith("CA"), true);
eq("suggested code for odd names is valid", validateCode(suggestCode("Ọlá-Olúwa", fixedRandom)), null);

// ── rewards validation ───────────────────────────────────────────────────────
eq("5% ok", validateReward("percent", 5), null);
eq("string number ok", validateReward("percent", "2.5"), null);
eq("51% refused", validateReward("percent", 51) !== null, true);
eq("zero refused", validateReward("fixed", 0) !== null, true);
eq("fractional naira refused", validateReward("fixed", 10.5) !== null, true);
eq("unknown type refused", validateReward("bonus", 5) !== null, true);
eq("describe percent", describeReward("percent", 5), "5% of each booking (before VAT)");
eq("describe fixed", describeReward("fixed", 5000), "₦5,000 per booking");

// ── self-referral ────────────────────────────────────────────────────────────
const ref = { customerId: 7, email: "Ada@Example.com" };
eq("same account", isSelfReferral(ref, { customerId: 7, email: "x@y.z" }), true);
eq("same email, guest", isSelfReferral(ref, { customerId: null, email: " ada@example.com " }), true);
eq("different person", isSelfReferral(ref, { customerId: 8, email: "bola@example.com" }), false);
eq("guest, different email", isSelfReferral(ref, { customerId: null, email: "bola@example.com" }), false);

console.log(failed ? `\n${failed} FAILED, ${passed} passed` : `PASS  all ${passed} referral checks`);
process.exit(failed ? 1 : 0);
