import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { bookings, referralCodes, walletTransactions } from "@/lib/db/schema";
import { and, desc, eq, sql } from "drizzle-orm";
import { getCustomerSession } from "@/lib/customer-auth";
import { isReferralModuleEnabled } from "@/lib/referrals";
import { describeReward, summariseLedger } from "@/lib/referral-rules";

export const dynamic = "force-dynamic";

const APP_URL = process.env.APP_URL || "https://thecastleacademy.com";

/**
 * GET /api/customer/wallet
 * The signed-in customer's wallet balance, history and — only if they are an
 * active referrer and the module is on — their referral code and link.
 */
export async function GET() {
  const session = await getCustomerSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const customerId = Number(session.id);

  try {
    const [moduleEnabled, codeRows, txRows] = await Promise.all([
      isReferralModuleEnabled(),
      db
        .select({
          id: referralCodes.id,
          code: referralCodes.code,
          rewardType: referralCodes.rewardType,
          rewardValue: referralCodes.rewardValue,
          isActive: referralCodes.isActive,
        })
        .from(referralCodes)
        .where(eq(referralCodes.customerId, customerId))
        .limit(1),
      db
        .select({
          id: walletTransactions.id,
          kind: walletTransactions.kind,
          amount: walletTransactions.amount,
          status: walletTransactions.status,
          description: walletTransactions.description,
          createdAt: walletTransactions.createdAt,
          bookingRef: bookings.reference,
          eventDate: bookings.endDate,
        })
        .from(walletTransactions)
        .leftJoin(bookings, eq(bookings.id, walletTransactions.bookingId))
        .where(eq(walletTransactions.customerId, customerId))
        .orderBy(desc(walletTransactions.createdAt), desc(walletTransactions.id)),
    ]);

    const { balance, pending } = summariseLedger(txRows);
    const code = codeRows[0];
    const referral =
      moduleEnabled && code && code.isActive
        ? {
            code: code.code,
            link: `${APP_URL}/booking?ref=${encodeURIComponent(code.code)}`,
            rewardLabel: describeReward(code.rewardType, Number(code.rewardValue)),
          }
        : null;

    let stats = null;
    if (code) {
      const s = await db
        .select({
          bookings: sql<number>`COALESCE(SUM(CASE WHEN ${walletTransactions.status} <> 'void' THEN 1 ELSE 0 END), 0)`,
          earned: sql<number>`COALESCE(SUM(CASE WHEN ${walletTransactions.status} <> 'void' THEN ${walletTransactions.amount} ELSE 0 END), 0)`,
        })
        .from(walletTransactions)
        .where(
          and(
            eq(walletTransactions.customerId, customerId),
            eq(walletTransactions.kind, "referral_earning")
          )
        );
      stats = { paidReferrals: Number(s[0]?.bookings ?? 0), totalEarned: Number(s[0]?.earned ?? 0) };
    }

    return NextResponse.json({
      balance,
      pending,
      referral,
      stats,
      transactions: txRows.slice(0, 100).map((t) => ({
        id: t.id,
        kind: t.kind,
        amount: Number(t.amount),
        status: t.status,
        description: t.description,
        createdAt: t.createdAt,
        bookingRef: t.bookingRef,
        eventDate: t.eventDate,
      })),
    });
  } catch (err) {
    console.error("[customer/wallet] GET error:", err);
    return NextResponse.json({ error: "Failed to load wallet" }, { status: 500 });
  }
}
