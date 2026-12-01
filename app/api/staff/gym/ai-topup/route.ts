import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { aiTopUpEnabled, topUpMinEur, validTopUpEur } from "@/lib/ai-topup";
import { findGymById } from "@/lib/db";
import { gymIsLive } from "@/lib/tenant-live";
import { resolveStaffTenantRequest } from "@/lib/tenant-request";
import { createAiTopUpCheckout, tenantSubscriptionConfigured } from "@/lib/tenant-subscription";

// POST /api/staff/gym/ai-topup { amountEur } — a gym's own owner or admin buys extra AI allowance. The gym is always the acting admin's own (from their account, never from the
// request), and only a live, paid gym can top up. Returns a Stripe page to send the browser to; no credit is added here, the tenant-billing webhook adds it once Stripe confirms
// the payment (lib/ai-topup.ts). OFF unless TENANT_AI_TOPUP_ENABLED is "true".
export async function POST(request: NextRequest) {
  const auth = resolveStaffTenantRequest(request, "gym.manageBranding");
  if (!auth.ok) return auth.response;
  if (!aiTopUpEnabled()) return NextResponse.json({ success: false, message: "Top-ups are not available yet." }, { status: 404 });
  if (!auth.user.gymId) return NextResponse.json({ success: false, message: "S&C's own gym does not use top-ups." }, { status: 403 });
  const gym = findGymById(auth.user.gymId);
  if (!gym) return NextResponse.json({ success: false, message: "No gym found for this account." }, { status: 404 });
  const customerId = gym.platformBilling?.stripeCustomerId;
  if (!gymIsLive(gym) || !customerId) return NextResponse.json({ success: false, message: "Top-ups are available once your gym is live and paid." }, { status: 403 });
  if (!tenantSubscriptionConfigured()) return NextResponse.json({ success: false, message: "Online payment is not switched on yet." }, { status: 503 });

  let amountEur: unknown;
  try {
    amountEur = ((await request.json()) as { amountEur?: unknown }).amountEur;
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }
  if (!validTopUpEur(amountEur)) return NextResponse.json({ success: false, message: `Choose a whole number of euros from ${topUpMinEur()} to 500.` }, { status: 400 });

  const result = await createAiTopUpCheckout(gym, customerId, amountEur);
  if (!result.ok) return NextResponse.json({ success: false, message: result.message }, { status: 502 });
  return NextResponse.json({ success: true, data: { url: result.url } });
}
