import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { isOwner, getAdminSession } from "@/lib/auth";
import { loadPricingConfig, savePricingConfig } from "@/lib/pricing-config-store";
import {
  normalisePricingConfig,
  validatePostedPackages,
  validatePricingConfig,
} from "@/lib/pricing-config";

/**
 * GET/PUT the pricing structure.
 *
 * Owner-only: these values decide what every customer is charged, so they sit
 * behind the same gate as venue settings and admin accounts.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await isOwner())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { config } = await loadPricingConfig();
  return NextResponse.json({ config });
}

export async function PUT(req: Request) {
  if (!(await isOwner())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  try {
    const session = await getAdminSession();

    const posted = (body as { config?: unknown })?.config ?? body;

    // A package ladder with nothing active (or an active package priced at
    // zero) cannot charge anybody. This is checked against the POSTED payload
    // first: `normalisePricingConfig` falls back to the built-in defaults in
    // that case, which is the right behaviour when reading a corrupt row but
    // would, on a save, quietly republish the default price list over whatever
    // the owner actually charges.
    const problem =
      validatePostedPackages((posted as { packages?: unknown })?.packages) ??
      validatePricingConfig(normalisePricingConfig(posted));
    if (problem) {
      return NextResponse.json({ error: problem }, { status: 400 });
    }

    const candidate = normalisePricingConfig(posted);

    // savePricingConfig normalises every field, so a bad value falls back to the
    // current default rather than taking pricing down.
    const config = await savePricingConfig(candidate, session?.username ?? "owner");
    // The marketing pages render these figures, so bust their cache now rather
    // than leaving the site advertising the old rate until the next rebuild.
    revalidatePath("/", "layout");
    revalidatePath("/booking");

    return NextResponse.json({ success: true, config });
  } catch (err) {
    console.error("[API/admin/pricing] save failed:", err);
    return NextResponse.json({ error: "Failed to save pricing" }, { status: 500 });
  }
}

