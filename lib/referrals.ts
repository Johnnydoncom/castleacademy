/**
 * Referral programme & wallet — server side.
 *
 * The arithmetic lives in lib/referral-rules.ts (pure, tested); this file only
 * reads and writes rows. Three properties matter more than anything else here:
 *
 *  1. A referral or wallet failure must NEVER break a booking or a payment
 *     confirmation. The hooks called from the payment paths swallow and log.
 *  2. Idempotent crediting. A booking is marked paid from three places (Nomba
 *     webhook, /api/booking/verify, admin "mark paid"), sometimes more than once.
 *     UNIQUE(kind, booking_id) on wallet_transactions makes the second insert
 *     a no-op instead of a second reward.
 *  3. No double-spending. A wallet hold is taken inside a transaction that
 *     row-locks the customer, so two bookings submitted at once cannot both
 *     spend the same balance.
 */
import { db } from "./db";
import { bookings, customers, referralCodes, venueSettings, walletTransactions } from "./db/schema";
import { and, eq, sql } from "drizzle-orm";
import {
  REFERRAL_MODULE_KEY,
  computeReward,
  isSelfReferral,
  normaliseCode,
  splitPayment,
  summariseLedger,
  type RewardType,
} from "./referral-rules";

// ── Module switch ─────────────────────────────────────────────────────────────

/** Off unless an owner has explicitly switched it on. Errors read as "off". */
export async function isReferralModuleEnabled(): Promise<boolean> {
  try {
    const rows = await db
      .select({ value: venueSettings.value })
      .from(venueSettings)
      .where(eq(venueSettings.key, REFERRAL_MODULE_KEY))
      .limit(1);
    return rows[0]?.value === "1";
  } catch (err) {
    console.error("[referrals] could not read module switch:", err);
    return false;
  }
}

export async function setReferralModuleEnabled(on: boolean): Promise<void> {
  await db
    .insert(venueSettings)
    .values({ key: REFERRAL_MODULE_KEY, value: on ? "1" : "0" })
    .onDuplicateKeyUpdate({ set: { value: on ? "1" : "0", updatedAt: sql`NOW()` } });
}

// ── Codes ─────────────────────────────────────────────────────────────────────

export interface UsableCode {
  id: number;
  code: string;
  customerId: number;
  rewardType: RewardType;
  rewardValue: number;
  referrerEmail: string;
}

/**
 * The code if it can be used right now: module on, code active. Revoking a
 * code (is_active = 0) or switching the module off makes this return null,
 * which is what makes "revoke" take effect immediately everywhere.
 */
export async function findUsableCode(raw: unknown): Promise<UsableCode | null> {
  const code = normaliseCode(raw);
  if (!code) return null;
  if (!(await isReferralModuleEnabled())) return null;
  const rows = await db
    .select({
      id: referralCodes.id,
      code: referralCodes.code,
      customerId: referralCodes.customerId,
      rewardType: referralCodes.rewardType,
      rewardValue: referralCodes.rewardValue,
      isActive: referralCodes.isActive,
      referrerEmail: customers.email,
    })
    .from(referralCodes)
    .innerJoin(customers, eq(customers.id, referralCodes.customerId))
    .where(eq(referralCodes.code, code))
    .limit(1);
  const r = rows[0];
  if (!r || !r.isActive) return null;
  return {
    id: r.id,
    code: r.code,
    customerId: r.customerId,
    rewardType: r.rewardType === "fixed" ? "fixed" : "percent",
    rewardValue: Number(r.rewardValue),
    referrerEmail: String(r.referrerEmail),
  };
}

/**
 * The referral_codes.id to store on a new booking, or null. Invalid, revoked
 * and self-referral codes are ignored rather than rejected: a stale link in
 * someone's browser must never stop them booking the room.
 */
export async function resolveReferralForBooking(
  raw: unknown,
  booker: { customerId: number | null; email: string }
): Promise<number | null> {
  try {
    const code = await findUsableCode(raw);
    if (!code) return null;
    if (isSelfReferral({ customerId: code.customerId, email: code.referrerEmail }, booker)) return null;
    return code.id;
  } catch (err) {
    console.error("[referrals] resolve failed — booking continues without referral:", err);
    return null;
  }
}

// ── Wallet ────────────────────────────────────────────────────────────────────

export async function getWalletSummary(customerId: number): Promise<{ balance: number; pending: number }> {
  const rows = await db
    .select({ amount: walletTransactions.amount, status: walletTransactions.status })
    .from(walletTransactions)
    .where(eq(walletTransactions.customerId, customerId));
  return summariseLedger(rows);
}

/**
 * Reserve up to `total` from the customer's wallet for this booking and record
 * it on the booking. Returns the ₦ applied (0 when there is nothing to apply).
 *
 * The debit counts against the balance immediately, so the same money cannot be
 * spent twice while the booking awaits payment. If the booking lapses unpaid
 * the hold is voided (releaseWalletHold / the cron sweep).
 */
export async function holdWallet(
  customerId: number,
  booking: { id: number; reference: string },
  total: number
): Promise<number> {
  return db.transaction(async (tx) => {
    // Serialise wallet spends per customer for the life of this transaction.
    await tx.execute(sql`SELECT id FROM customers WHERE id = ${customerId} FOR UPDATE`);

    const rows = await tx
      .select({ amount: walletTransactions.amount, status: walletTransactions.status })
      .from(walletTransactions)
      .where(eq(walletTransactions.customerId, customerId));
    const { balance } = summariseLedger(rows);
    const { walletApplied } = splitPayment(total, balance, true);
    if (walletApplied <= 0) return 0;

    await tx.insert(walletTransactions).values({
      customerId,
      kind: "booking_debit",
      amount: -walletApplied,
      status: "available",
      bookingId: booking.id,
      description: `Applied to booking ${booking.reference}`,
    });
    await tx
      .update(bookings)
      .set({ walletApplied, updatedAt: sql`NOW()` })
      .where(eq(bookings.id, booking.id));
    return walletApplied;
  });
}

/** Give back a hold on a booking that will not be paid. Never touches a paid booking. */
export async function releaseWalletHold(bookingId: number): Promise<void> {
  try {
    await db.execute(sql`
      UPDATE wallet_transactions w
      JOIN bookings b ON b.id = w.booking_id
      SET w.status = 'void', w.updated_at = NOW()
      WHERE w.kind = 'booking_debit' AND w.booking_id = ${bookingId}
        AND w.status = 'available' AND b.payment_status <> 'paid'`);
  } catch (err) {
    console.error(`[referrals] releaseWalletHold(${bookingId}) failed:`, err);
  }
}

// ── Payment / cancellation hooks ──────────────────────────────────────────────

/**
 * Call after a booking becomes paid, from every path that does that.
 * Safe to call repeatedly. Never throws.
 */
export async function onBookingPaid(bookingId: number): Promise<void> {
  try {
    const rows = await db
      .select({
        id: bookings.id,
        reference: bookings.reference,
        referralCodeId: bookings.referralCodeId,
        invoiceSubtotal: bookings.invoiceSubtotal,
        walletApplied: bookings.walletApplied,
        customerId: bookings.customerId,
        email: bookings.email,
      })
      .from(bookings)
      .where(eq(bookings.id, bookingId))
      .limit(1);
    const b = rows[0];
    if (!b) return;

    // A late payment on a booking whose hold the cron had already released:
    // the customer was charged the reduced amount, so the debit stands again.
    if (Number(b.walletApplied) > 0) {
      await db
        .update(walletTransactions)
        .set({ status: "available", updatedAt: sql`NOW()` })
        .where(
          and(
            eq(walletTransactions.kind, "booking_debit"),
            eq(walletTransactions.bookingId, b.id),
            eq(walletTransactions.status, "void")
          )
        );
    }

    if (!b.referralCodeId) return;
    if (!(await isReferralModuleEnabled())) return;

    const codeRows = await db
      .select({
        id: referralCodes.id,
        customerId: referralCodes.customerId,
        rewardType: referralCodes.rewardType,
        rewardValue: referralCodes.rewardValue,
        isActive: referralCodes.isActive,
        referrerEmail: customers.email,
      })
      .from(referralCodes)
      .innerJoin(customers, eq(customers.id, referralCodes.customerId))
      .where(eq(referralCodes.id, b.referralCodeId))
      .limit(1);
    const code = codeRows[0];
    // Revoked between booking and payment → no reward.
    if (!code || !code.isActive) return;
    if (
      isSelfReferral(
        { customerId: code.customerId, email: String(code.referrerEmail) },
        { customerId: b.customerId, email: String(b.email) }
      )
    ) {
      return;
    }

    const amount = computeReward(
      code.rewardType === "fixed" ? "fixed" : "percent",
      Number(code.rewardValue),
      Number(b.invoiceSubtotal ?? 0)
    );
    if (amount <= 0) return;

    await db
      .insert(walletTransactions)
      .values({
        customerId: code.customerId,
        kind: "referral_earning",
        amount,
        status: "pending",
        bookingId: b.id,
        referralCodeId: code.id,
        description: `Referral reward — booking ${b.reference}`,
      })
      // UNIQUE(kind, booking_id): a repeat call leaves the first reward alone.
      .onDuplicateKeyUpdate({ set: { id: sql`id` } });
  } catch (err) {
    console.error(`[referrals] onBookingPaid(${bookingId}) failed — payment unaffected:`, err);
  }
}

/**
 * Call when a booking is cancelled. Voids a referral reward not yet paid out,
 * and returns the wallet hold if the booking was never paid. The wallet portion
 * of a cancelled PAID booking is left for the admin to refund by hand, in line
 * with the cancellation policy. Never throws.
 */
export async function onBookingCancelled(bookingId: number): Promise<void> {
  try {
    await db
      .update(walletTransactions)
      .set({ status: "void", updatedAt: sql`NOW()` })
      .where(
        and(
          eq(walletTransactions.kind, "referral_earning"),
          eq(walletTransactions.bookingId, bookingId),
          eq(walletTransactions.status, "pending")
        )
      );
    await releaseWalletHold(bookingId);
  } catch (err) {
    console.error(`[referrals] onBookingCancelled(${bookingId}) failed:`, err);
  }
}

// ── Cron sweep ────────────────────────────────────────────────────────────────

function affected(result: unknown): number {
  return Number((result as any)?.[0]?.affectedRows ?? 0);
}

/**
 * Runs with the expire-pending cron. Catches anything a hook missed:
 *  - pending rewards whose event has ended (and is still paid) → available
 *  - pending rewards on cancelled / refunded / reversed bookings → void
 *  - wallet holds on bookings that expired or were cancelled unpaid → void
 */
export async function sweepReferrals(): Promise<{ matured: number; voided: number; released: number }> {
  const voided = affected(
    await db.execute(sql`
      UPDATE wallet_transactions w
      JOIN bookings b ON b.id = w.booking_id
      SET w.status = 'void', w.updated_at = NOW()
      WHERE w.kind = 'referral_earning' AND w.status = 'pending'
        AND (b.status = 'cancelled' OR b.payment_status IN ('refunded', 'reversed'))`)
  );

  const matured = affected(
    await db.execute(sql`
      UPDATE wallet_transactions w
      JOIN bookings b ON b.id = w.booking_id
      SET w.status = 'available', w.updated_at = NOW()
      WHERE w.kind = 'referral_earning' AND w.status = 'pending'
        AND b.payment_status = 'paid' AND b.status <> 'cancelled'
        AND (b.end_date < CURDATE() OR (b.end_date = CURDATE() AND b.end_time < CURTIME()))`)
  );

  const released = affected(
    await db.execute(sql`
      UPDATE wallet_transactions w
      JOIN bookings b ON b.id = w.booking_id
      SET w.status = 'void', w.updated_at = NOW()
      WHERE w.kind = 'booking_debit' AND w.status = 'available'
        AND b.payment_status <> 'paid' AND b.status IN ('cancelled', 'expired')`)
  );

  return { matured, voided, released };
}
