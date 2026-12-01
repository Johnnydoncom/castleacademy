/**
 * Referral & wallet arithmetic — PURE, no `lib/db` import.
 *
 * Client components (the booking form, the admin editor) import from here, so
 * this file must never touch the database (see the same split in
 * lib/pricing-config.ts). Everything that moves money is decided here and is
 * covered by scratch/referral-check.ts.
 *
 * Owner decisions this encodes (2026-12-01):
 *   - % rewards are taken on the booking's PRE-VAT subtotal.
 *   - A fixed reward is ₦ per paid booking, never more than that subtotal.
 *   - The wallet is a part-payment off the final VAT-inclusive total; it never
 *     changes the price, the VAT or the quote.
 */

export type RewardType = "percent" | "fixed";

export const REWARD_TYPES: readonly RewardType[] = ["percent", "fixed"] as const;

/** Upper bounds — a typo of 500 instead of 5 should be refused, not paid. */
export const MAX_PERCENT = 50;
export const MAX_FIXED = 10_000_000;

export const CODE_MIN = 4;
export const CODE_MAX = 20;
const CODE_RE = /^[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])?$/;

/** How long a referral link is remembered in the visitor's browser. */
export const REFERRAL_LINK_DAYS = 30;
export const REFERRAL_STORAGE_KEY = "ca_referral";

/** venue_settings key holding "1"/"0" for the module switch. */
export const REFERRAL_MODULE_KEY = "referral_module_enabled";

/** Uppercase, strip whitespace. Returns "" for anything unusable. */
export function normaliseCode(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, "").toUpperCase().slice(0, CODE_MAX + 1);
}

/** Null when acceptable, otherwise a message for the admin. */
export function validateCode(code: string): string | null {
  if (code.length < CODE_MIN || code.length > CODE_MAX) {
    return `Codes are ${CODE_MIN}–${CODE_MAX} characters.`;
  }
  if (!CODE_RE.test(code)) {
    return "Use letters, numbers and dashes only (no dash at the start or end).";
  }
  return null;
}

/**
 * A readable default code: up to 6 letters of the first name plus 4 random
 * characters, e.g. "ADAEZE7K2Q". Ambiguous characters (0/O, 1/I) are left out
 * so a code read aloud or off a flyer is typed correctly.
 */
export function suggestCode(fullName: string, random: () => number = Math.random): string {
  const letters = (fullName.split(/\s+/)[0] ?? "")
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 6);
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let tail = "";
  for (let i = 0; i < 4; i++) tail += alphabet[Math.floor(random() * alphabet.length)];
  const prefix = letters.length >= 2 ? letters : "CA";
  return `${prefix}${tail}`;
}

/** Null when acceptable, otherwise a message for the admin. */
export function validateReward(type: unknown, value: unknown): string | null {
  if (type !== "percent" && type !== "fixed") return "Choose a percentage or a fixed amount.";
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return "The reward must be greater than zero.";
  if (type === "percent" && n > MAX_PERCENT) return `Percentages are capped at ${MAX_PERCENT}%.`;
  if (type === "fixed" && n > MAX_FIXED) return "That fixed amount is too large.";
  if (type === "fixed" && !Number.isInteger(n)) return "Fixed rewards are whole naira.";
  return null;
}

/**
 * What a referrer earns for one paid booking, in whole naira.
 * `subtotalExVat` is bookings.invoice_subtotal (post-discount, pre-VAT).
 */
export function computeReward(type: RewardType, value: number, subtotalExVat: number): number {
  const base = Math.max(0, Math.floor(Number(subtotalExVat) || 0));
  const v = Number(value);
  if (!base || !Number.isFinite(v) || v <= 0) return 0;
  if (type === "percent") return Math.round((base * Math.min(v, MAX_PERCENT)) / 100);
  return Math.min(Math.round(v), base);
}

/**
 * Split a booking total between wallet and Nomba.
 * A negative balance (possible after an admin debit) contributes nothing.
 */
export function splitPayment(
  total: number,
  walletBalance: number,
  useWallet: boolean
): { walletApplied: number; payable: number } {
  const t = Math.max(0, Math.round(Number(total) || 0));
  const bal = Math.max(0, Math.floor(Number(walletBalance) || 0));
  const walletApplied = useWallet ? Math.min(bal, t) : 0;
  return { walletApplied, payable: t - walletApplied };
}

/** What the customer still owes on a booking once the wallet part is taken off. */
export function amountDue(invoiceTotal: number | null | undefined, walletApplied: number | null | undefined): number {
  return Math.max(0, Math.round(Number(invoiceTotal) || 0) - Math.max(0, Math.round(Number(walletApplied) || 0)));
}

export interface LedgerRow {
  amount: number;
  status: string;
}

/** Balance = available rows only; pending earnings are reported separately. */
export function summariseLedger(rows: LedgerRow[]): { balance: number; pending: number } {
  let balance = 0;
  let pending = 0;
  for (const r of rows) {
    const a = Math.round(Number(r.amount) || 0);
    if (r.status === "available") balance += a;
    else if (r.status === "pending") pending += a;
  }
  return { balance, pending };
}

/** "5%" or "₦5,000 per booking" — for labels in the account and admin UIs. */
export function describeReward(type: string, value: number | string): string {
  const n = Number(value);
  if (type === "percent") return `${Number.isInteger(n) ? n : n.toFixed(2)}% of each booking (before VAT)`;
  return `₦${Math.round(n).toLocaleString("en-NG")} per booking`;
}

/** Same customer, or the same email address, may not earn from their own booking. */
export function isSelfReferral(
  referrer: { customerId: number; email: string },
  booker: { customerId: number | null; email: string }
): boolean {
  if (booker.customerId != null && Number(booker.customerId) === Number(referrer.customerId)) return true;
  const a = referrer.email.trim().toLowerCase();
  const b = booker.email.trim().toLowerCase();
  return a !== "" && a === b;
}
