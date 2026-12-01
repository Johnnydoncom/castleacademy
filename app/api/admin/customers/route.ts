import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { sql, type SQL } from "drizzle-orm";
import { getAdminSession } from "@/lib/auth";
import { isReferralModuleEnabled } from "@/lib/referrals";

export const dynamic = "force-dynamic";

const APP_URL = process.env.APP_URL || "https://thecastleacademy.com";

const SORTS: Record<string, SQL> = {
  recent: sql`x.created_at DESC, x.id DESC`,
  oldest: sql`x.created_at ASC, x.id ASC`,
  name: sql`x.full_name ASC, x.id ASC`,
  bookings: sql`x.paid_bookings DESC, x.bookings_count DESC, x.id DESC`,
  spent: sql`x.total_paid DESC, x.id DESC`,
  balance: sql`x.wallet_balance DESC, x.id DESC`,
};

/**
 * One row per registered customer account, with booking and wallet aggregates.
 * A booking belongs to a customer when it is linked by customer_id, or — for
 * bookings made as a guest before they signed up — by matching email.
 */
const BASE = sql`
  SELECT
    c.id, c.full_name, c.email, c.phone, c.created_at,
    rc.id AS referral_id, rc.code AS referral_code, rc.is_active AS referral_active,
    rc.reward_type, rc.reward_value,
    (SELECT COUNT(*) FROM bookings b
       WHERE b.customer_id = c.id OR (b.customer_id IS NULL AND LOWER(b.email) = c.email)) AS bookings_count,
    (SELECT COUNT(*) FROM bookings b
       WHERE (b.customer_id = c.id OR (b.customer_id IS NULL AND LOWER(b.email) = c.email))
         AND b.payment_status = 'paid') AS paid_bookings,
    (SELECT COALESCE(SUM(b.invoice_total), 0) FROM bookings b
       WHERE (b.customer_id = c.id OR (b.customer_id IS NULL AND LOWER(b.email) = c.email))
         AND b.payment_status = 'paid') AS total_paid,
    (SELECT MAX(b.start_date) FROM bookings b
       WHERE b.customer_id = c.id OR (b.customer_id IS NULL AND LOWER(b.email) = c.email)) AS last_booking,
    (SELECT COALESCE(SUM(w.amount), 0) FROM wallet_transactions w
       WHERE w.customer_id = c.id AND w.status = 'available') AS wallet_balance,
    (SELECT COALESCE(SUM(w.amount), 0) FROM wallet_transactions w
       WHERE w.customer_id = c.id AND w.status = 'pending') AS wallet_pending,
    (SELECT COUNT(*) FROM bookings b
       WHERE rc.id IS NOT NULL AND b.referral_code_id = rc.id AND b.payment_status = 'paid') AS referred_paid
  FROM customers c
  LEFT JOIN referral_codes rc ON rc.customer_id = c.id`;

function rowsOf(result: unknown): any[] {
  return ((result as any)?.[0] ?? []) as any[];
}

/**
 * GET /api/admin/customers
 *   page, pageSize (≤100), q (name/email/phone/code), referral (all|referrer|active|revoked|none),
 *   bookings (all|with|without), wallet (all|positive), from / to (joined, YYYY-MM-DD), sort
 * Any admin may view. Referral and wallet changes go through POST /api/admin/referrals (owner-only).
 */
export async function GET(req: Request) {
  const admin = await getAdminSession();
  if (!admin) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const p = new URL(req.url).searchParams;
  const page = Math.max(1, Number.parseInt(p.get("page") || "1", 10) || 1);
  const pageSize = Math.min(100, Math.max(5, Number.parseInt(p.get("pageSize") || "20", 10) || 20));
  const offset = (page - 1) * pageSize;

  const where: SQL[] = [];
  const q = (p.get("q") || "").trim();
  if (q) {
    const like = `%${q}%`;
    where.push(
      sql`(x.full_name LIKE ${like} OR x.email LIKE ${like} OR x.phone LIKE ${like} OR x.referral_code LIKE ${like})`
    );
  }
  switch (p.get("referral")) {
    case "referrer":
      where.push(sql`x.referral_id IS NOT NULL`);
      break;
    case "active":
      where.push(sql`x.referral_id IS NOT NULL AND x.referral_active = 1`);
      break;
    case "revoked":
      where.push(sql`x.referral_id IS NOT NULL AND x.referral_active = 0`);
      break;
    case "none":
      where.push(sql`x.referral_id IS NULL`);
      break;
  }
  if (p.get("bookings") === "with") where.push(sql`x.bookings_count > 0`);
  if (p.get("bookings") === "without") where.push(sql`x.bookings_count = 0`);
  if (p.get("wallet") === "positive") where.push(sql`(x.wallet_balance > 0 OR x.wallet_pending > 0)`);
  const from = p.get("from");
  const to = p.get("to");
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) where.push(sql`x.created_at >= ${from}`);
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) where.push(sql`x.created_at < DATE_ADD(${to}, INTERVAL 1 DAY)`);

  const whereSql = where.length ? sql`WHERE ${sql.join(where, sql` AND `)}` : sql``;
  const order = SORTS[p.get("sort") || "recent"] ?? SORTS.recent;

  try {
    const [listRes, countRes, totalsRes, enabled] = await Promise.all([
      db.execute(sql`SELECT * FROM (${BASE}) x ${whereSql} ORDER BY ${order} LIMIT ${sql.raw(String(pageSize))} OFFSET ${sql.raw(String(offset))}`),
      db.execute(sql`SELECT COUNT(*) AS n FROM (${BASE}) x ${whereSql}`),
      db.execute(sql`
        SELECT
          (SELECT COUNT(*) FROM customers) AS customers,
          (SELECT COUNT(*) FROM referral_codes WHERE is_active = 1) AS active_referrers,
          (SELECT COALESCE(SUM(amount), 0) FROM wallet_transactions WHERE status = 'available') AS wallet_total,
          (SELECT COALESCE(SUM(amount), 0) FROM wallet_transactions WHERE status = 'pending') AS pending_total`),
      isReferralModuleEnabled(),
    ]);

    const totals = rowsOf(totalsRes)[0] ?? {};
    return NextResponse.json({
      page,
      pageSize,
      total: Number(rowsOf(countRes)[0]?.n ?? 0),
      canEdit: admin.role === "owner",
      referralModuleEnabled: enabled,
      linkBase: `${APP_URL}/booking?ref=`,
      totals: {
        customers: Number(totals.customers ?? 0),
        activeReferrers: Number(totals.active_referrers ?? 0),
        walletTotal: Number(totals.wallet_total ?? 0),
        pendingTotal: Number(totals.pending_total ?? 0),
      },
      customers: rowsOf(listRes).map((r) => ({
        id: Number(r.id),
        fullName: String(r.full_name),
        email: String(r.email),
        phone: r.phone ? String(r.phone) : null,
        createdAt: r.created_at,
        bookingsCount: Number(r.bookings_count),
        paidBookings: Number(r.paid_bookings),
        totalPaid: Number(r.total_paid),
        lastBooking: r.last_booking,
        walletBalance: Number(r.wallet_balance),
        walletPending: Number(r.wallet_pending),
        referral: r.referral_id
          ? {
              id: Number(r.referral_id),
              code: String(r.referral_code),
              isActive: Number(r.referral_active) === 1,
              rewardType: r.reward_type === "fixed" ? "fixed" : "percent",
              rewardValue: Number(r.reward_value),
              referredPaid: Number(r.referred_paid),
            }
          : null,
      })),
    });
  } catch (err) {
    console.error("[admin/customers] GET error:", err);
    return NextResponse.json({ error: "Failed to load customers" }, { status: 500 });
  }
}
