import { NextResponse } from "next/server";
import { db, friendlyDbError } from "@/lib/db";
import { bookings, customers, referralCodes, walletTransactions } from "@/lib/db/schema";
import { and, desc, eq, like, or, sql } from "drizzle-orm";
import { getAdminSession } from "@/lib/auth";
import { isReferralModuleEnabled, setReferralModuleEnabled } from "@/lib/referrals";
import {
  normaliseCode,
  suggestCode,
  summariseLedger,
  validateCode,
  validateReward,
} from "@/lib/referral-rules";

export const dynamic = "force-dynamic";

const APP_URL = process.env.APP_URL || "https://thecastleacademy.com";

/**
 * GET /api/admin/referrals                  → module state + every referrer
 * GET /api/admin/referrals?search=ada       → customers to invite
 * GET /api/admin/referrals?ledger=<custId>  → one customer's wallet history
 *
 * Any admin may view. Every change (POST) is owner-only: it moves money.
 */
export async function GET(req: Request) {
  const admin = await getAdminSession();
  if (!admin) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const params = new URL(req.url).searchParams;

  try {
    const search = params.get("search");
    if (search !== null) {
      const q = `%${search.trim()}%`;
      const rows = await db
        .select({
          id: customers.id,
          fullName: customers.fullName,
          email: customers.email,
          phone: customers.phone,
          codeId: referralCodes.id,
        })
        .from(customers)
        .leftJoin(referralCodes, eq(referralCodes.customerId, customers.id))
        .where(or(like(customers.fullName, q), like(customers.email, q)))
        .orderBy(customers.fullName)
        .limit(15);
      return NextResponse.json({
        customers: rows.map((r) => ({
          id: r.id,
          fullName: r.fullName,
          email: r.email,
          phone: r.phone,
          isReferrer: r.codeId != null,
          suggestedCode: suggestCode(String(r.fullName)),
        })),
      });
    }

    const ledger = params.get("ledger");
    if (ledger !== null) {
      const customerId = Number(ledger);
      if (!Number.isInteger(customerId)) return NextResponse.json({ error: "Bad customer id" }, { status: 400 });
      const rows = await db
        .select({
          id: walletTransactions.id,
          kind: walletTransactions.kind,
          amount: walletTransactions.amount,
          status: walletTransactions.status,
          description: walletTransactions.description,
          createdBy: walletTransactions.createdBy,
          createdAt: walletTransactions.createdAt,
          bookingRef: bookings.reference,
          bookingName: bookings.fullName,
          eventDate: bookings.endDate,
        })
        .from(walletTransactions)
        .leftJoin(bookings, eq(bookings.id, walletTransactions.bookingId))
        .where(eq(walletTransactions.customerId, customerId))
        .orderBy(desc(walletTransactions.createdAt), desc(walletTransactions.id))
        .limit(300);
      return NextResponse.json({ transactions: rows, ...summariseLedger(rows) });
    }

    const [enabled, referrers] = await Promise.all([
      isReferralModuleEnabled(),
      db
        .select({
          id: referralCodes.id,
          customerId: referralCodes.customerId,
          code: referralCodes.code,
          rewardType: referralCodes.rewardType,
          rewardValue: referralCodes.rewardValue,
          isActive: referralCodes.isActive,
          createdAt: referralCodes.createdAt,
          fullName: customers.fullName,
          email: customers.email,
          paidReferrals: sql<number>`(SELECT COUNT(*) FROM bookings b WHERE b.referral_code_id = ${referralCodes.id} AND b.payment_status = 'paid')`,
          pendingEarnings: sql<number>`(SELECT COALESCE(SUM(w.amount), 0) FROM wallet_transactions w WHERE w.referral_code_id = ${referralCodes.id} AND w.kind = 'referral_earning' AND w.status = 'pending')`,
          earned: sql<number>`(SELECT COALESCE(SUM(w.amount), 0) FROM wallet_transactions w WHERE w.referral_code_id = ${referralCodes.id} AND w.kind = 'referral_earning' AND w.status = 'available')`,
          balance: sql<number>`(SELECT COALESCE(SUM(w.amount), 0) FROM wallet_transactions w WHERE w.customer_id = ${referralCodes.customerId} AND w.status = 'available')`,
        })
        .from(referralCodes)
        .innerJoin(customers, eq(customers.id, referralCodes.customerId))
        .orderBy(desc(referralCodes.createdAt)),
    ]);

    return NextResponse.json({
      enabled,
      canEdit: admin.role === "owner",
      linkBase: `${APP_URL}/booking?ref=`,
      referrers: referrers.map((r) => ({
        ...r,
        rewardValue: Number(r.rewardValue),
        isActive: Boolean(r.isActive),
        paidReferrals: Number(r.paidReferrals),
        pendingEarnings: Number(r.pendingEarnings),
        earned: Number(r.earned),
        balance: Number(r.balance),
      })),
    });
  } catch (err) {
    console.error("[admin/referrals] GET error:", err);
    return NextResponse.json({ error: "Failed to load referrals" }, { status: 500 });
  }
}

/**
 * POST /api/admin/referrals — owner only.
 * { action: "set_module", enabled }
 * { action: "save_referrer", customerId, code, rewardType, rewardValue, isActive }
 * { action: "set_active", id, isActive }               (revoke / restore)
 * { action: "adjust_wallet", customerId, amount, reason }  (± whole naira)
 * { action: "void_transaction", id }                   (pending reward only)
 */
export async function POST(req: Request) {
  const admin = await getAdminSession();
  if (!admin) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (admin.role !== "owner") {
    return NextResponse.json({ error: "Only the owner can change referrals and wallets." }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const action = body?.action;

  try {
    if (action === "set_module") {
      await setReferralModuleEnabled(body.enabled === true);
      return NextResponse.json({ success: true, enabled: body.enabled === true });
    }

    if (action === "save_referrer") {
      const customerId = Number(body.customerId);
      if (!Number.isInteger(customerId) || customerId <= 0) {
        return NextResponse.json({ error: "Choose a customer." }, { status: 400 });
      }
      const exists = await db.select({ id: customers.id }).from(customers).where(eq(customers.id, customerId)).limit(1);
      if (!exists.length) return NextResponse.json({ error: "Customer not found." }, { status: 404 });

      const code = normaliseCode(body.code);
      const codeErr = validateCode(code);
      if (codeErr) return NextResponse.json({ error: codeErr }, { status: 400 });
      const rewardErr = validateReward(body.rewardType, body.rewardValue);
      if (rewardErr) return NextResponse.json({ error: rewardErr }, { status: 400 });

      const clash = await db
        .select({ customerId: referralCodes.customerId })
        .from(referralCodes)
        .where(eq(referralCodes.code, code))
        .limit(1);
      if (clash.length && clash[0].customerId !== customerId) {
        return NextResponse.json({ error: `The code ${code} already belongs to another referrer.` }, { status: 409 });
      }

      const values = {
        code,
        rewardType: body.rewardType as string,
        rewardValue: String(Number(body.rewardValue)),
        isActive: body.isActive === false ? 0 : 1,
      };
      await db
        .insert(referralCodes)
        .values({ customerId, createdBy: admin.username, ...values })
        .onDuplicateKeyUpdate({ set: { ...values, updatedAt: sql`NOW()` } });
      return NextResponse.json({ success: true });
    }

    if (action === "set_active") {
      const id = Number(body.id);
      if (!Number.isInteger(id)) return NextResponse.json({ error: "Bad id" }, { status: 400 });
      await db
        .update(referralCodes)
        .set({ isActive: body.isActive ? 1 : 0, updatedAt: sql`NOW()` })
        .where(eq(referralCodes.id, id));
      return NextResponse.json({ success: true });
    }

    if (action === "adjust_wallet") {
      const customerId = Number(body.customerId);
      const amount = Number(body.amount);
      const reason = String(body.reason ?? "").trim();
      if (!Number.isInteger(customerId)) return NextResponse.json({ error: "Bad customer id" }, { status: 400 });
      if (!Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 10_000_000) {
        return NextResponse.json({ error: "Enter a whole-naira amount (negative to deduct)." }, { status: 400 });
      }
      if (reason.length < 3) return NextResponse.json({ error: "Please give a reason." }, { status: 400 });
      await db.insert(walletTransactions).values({
        customerId,
        kind: "admin_adjustment",
        amount,
        status: "available",
        description: reason.slice(0, 255),
        createdBy: admin.username,
      });
      return NextResponse.json({ success: true });
    }

    if (action === "void_transaction") {
      const id = Number(body.id);
      if (!Number.isInteger(id)) return NextResponse.json({ error: "Bad id" }, { status: 400 });
      const result = await db
        .update(walletTransactions)
        .set({ status: "void", createdBy: admin.username, updatedAt: sql`NOW()` })
        .where(
          and(
            eq(walletTransactions.id, id),
            eq(walletTransactions.kind, "referral_earning"),
            eq(walletTransactions.status, "pending")
          )
        );
      if (!Number((result as any)?.[0]?.affectedRows)) {
        return NextResponse.json({ error: "Only a pending referral reward can be cancelled." }, { status: 409 });
      }
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err) {
    console.error("[admin/referrals] POST error:", err);
    return NextResponse.json({ error: friendlyDbError(err) ?? "Failed to save" }, { status: 500 });
  }
}
