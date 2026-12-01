import { NextResponse } from "next/server";
import { findUsableCode, isReferralModuleEnabled } from "@/lib/referrals";
import { normaliseCode } from "@/lib/referral-rules";
import { getCustomerSession } from "@/lib/customer-auth";

export const dynamic = "force-dynamic";

/**
 * GET /api/referral/validate?code=XXXX
 * Lets the booking form tell the customer whether their code will count.
 * Deliberately says nothing about whose code it is.
 */
export async function GET(req: Request) {
  const code = normaliseCode(new URL(req.url).searchParams.get("code"));
  // No code → just report whether the module is on, so the form can hide the field.
  if (!code) return NextResponse.json({ valid: false, code: "", enabled: await isReferralModuleEnabled() });
  try {
    const found = await findUsableCode(code);
    if (!found) return NextResponse.json({ valid: false, code });
    const session = await getCustomerSession().catch(() => null);
    if (session && Number(session.id) === found.customerId) {
      return NextResponse.json({ valid: false, code, reason: "own" });
    }
    return NextResponse.json({ valid: true, code: found.code });
  } catch (err) {
    console.error("[referral/validate] failed:", err);
    return NextResponse.json({ valid: false, code });
  }
}
