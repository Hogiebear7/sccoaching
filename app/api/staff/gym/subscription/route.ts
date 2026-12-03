import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { platformMemberCount } from "@/lib/platform-members";
import { findGymById, saveGym } from "@/lib/db";
import { bandForCount, bandLabel, tenantPriceMap } from "@/lib/tenant-pricing";
import { bandRank, validDeclaredMembers } from "@/lib/tenant-member-check";
import { createTenantCheckout, createTenantCustomer, createTenantPortal, tenantSubscriptionConfigured, upgradeSubscriptionToBand } from "@/lib/tenant-subscription";
import { resolveStaffTenantRequest } from "@/lib/tenant-request";

// POST /api/staff/gym/subscription { action: "checkout" | "portal" | "upgrade", interval?, memberCount? } — a gym's own admin pays S&C for the platform, or manages that subscription. The gym is always the acting
// admin's own (from their account, never from the request). Returns a Stripe page to send the browser to; nothing is marked paid here, the invoice.paid webhook does that.
//
// Starting checkout gives a gym NO free time. Its Stripe customer is remembered as pendingStripeCustomerId only; it becomes a billed gym (with a paid-through date) when the
// first invoice is actually paid (the webhook). A gym that starts and walks away stays unbilled and, because the platform team approves gyms by hand, is never listed.

export async function POST(request: NextRequest) {
  const auth = resolveStaffTenantRequest(request, "gym.manageBranding", { allowWhenLocked: true });
  if (!auth.ok) return auth.response;
  if (!auth.user.gymId) return NextResponse.json({ success: false, message: "S&C's own gym has no platform subscription." }, { status: 403 });
  const gym = findGymById(auth.user.gymId);
  if (!gym) return NextResponse.json({ success: false, message: "No gym found for this account." }, { status: 404 });
  if (!tenantSubscriptionConfigured()) return NextResponse.json({ success: false, message: "Online payment is not switched on yet. The platform team will send you a payment link." }, { status: 503 });

  let action: unknown;
  let interval: unknown;
  let memberCount: unknown;
  try {
    const body = (await request.json()) as { action?: unknown; interval?: unknown; memberCount?: unknown };
    action = body.action;
    interval = body.interval;
    memberCount = body.memberCount;
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }
  if (action !== "checkout" && action !== "portal" && action !== "upgrade") return NextResponse.json({ success: false, message: "Choose checkout, portal or upgrade." }, { status: 400 });

  // Moving up a plan in the middle of a billing period (lib/tenant-member-check.ts): only for a gym that is paying, only to the plan its real member numbers need. Stripe charges the
  // price difference for the rest of the period, the billing date does not change, and the whole thing is refused if the card cannot pay it.
  if (action === "upgrade") {
    const billing = gym.platformBilling;
    if (!billing?.stripeCustomerId || !billing.band) return NextResponse.json({ success: false, message: "Your gym is not on a paid plan yet." }, { status: 400 });
    const needed = bandForCount(Math.max(billing.memberHighWater?.peak ?? 0, platformMemberCount(gym.id)));
    if (bandRank(needed) <= bandRank(billing.band)) return NextResponse.json({ success: false, message: "Your plan already covers your members." }, { status: 400 });
    const moved = await upgradeSubscriptionToBand(billing.stripeCustomerId, billing.interval ?? "month", needed);
    if (!moved.ok) return NextResponse.json({ success: false, message: moved.message }, { status: 402 });
    // Stripe was awaited after the gym was read: apply the new plan to the gym as it is NOW.
    const fresh = findGymById(gym.id) ?? gym;
    if (fresh.platformBilling) {
      const check = fresh.platformBilling.memberCheck;
      const memberCheck = check && (check.status === "warned" || check.status === "locked") ? { ...check, status: "resolved" as const, checkedAt: new Date().toISOString() } : check;
      saveGym({ ...fresh, platformBilling: { ...fresh.platformBilling, band: needed, ...(memberCheck ? { memberCheck } : {}) }, updatedAt: new Date().toISOString() });
    }
    return NextResponse.json({ success: true, message: `You are now on the ${bandLabel(needed).toLowerCase()} plan. You paid only the difference for the rest of this billing period, and your renewal date has not changed.`, data: { band: needed } });
  }

  // Before a gym's first payment, with plans by size on, it says roughly how many members it has and pays for that size (or the members it already has, if more). Gyms already paying are not asked.
  let priceCount = platformMemberCount(gym.id);
  let declared: number | null = null;
  if (action === "checkout" && tenantPriceMap() && !gym.platformBilling) {
    if (!validDeclaredMembers(memberCount)) return NextResponse.json({ success: false, message: "Enter roughly how many members your gym has, as a whole number. Include the people you are about to add." }, { status: 400 });
    declared = memberCount;
    priceCount = Math.max(memberCount, priceCount);
  }

  let customerId = gym.platformBilling?.stripeCustomerId ?? gym.pendingStripeCustomerId ?? null;
  if (!customerId) {
    const created = await createTenantCustomer(gym, auth.user.email);
    if (!created.ok) return NextResponse.json({ success: false, message: created.message }, { status: 502 });
    customerId = created.customerId;
    // Stripe was awaited after the gym was read: apply the customer id to the gym as it is NOW.
    const fresh = findGymById(gym.id) ?? gym;
    saveGym(
      fresh.platformBilling
        ? { ...fresh, platformBilling: { ...fresh.platformBilling, stripeCustomerId: customerId }, updatedAt: new Date().toISOString() }
        : { ...fresh, pendingStripeCustomerId: customerId, updatedAt: new Date().toISOString() }
    );
  }

  if (declared !== null) {
    const latest = findGymById(gym.id) ?? gym;
    if (latest.pendingDeclaredMembers !== declared) saveGym({ ...latest, pendingDeclaredMembers: declared, updatedAt: new Date().toISOString() });
  }

  const chosen = interval === "year" ? "year" : "month";
  const result = action === "checkout" ? await createTenantCheckout(gym, customerId, chosen, priceCount) : await createTenantPortal(customerId);
  if (!result.ok) return NextResponse.json({ success: false, message: result.message }, { status: 502 });
  return NextResponse.json({ success: true, data: { url: result.url } });
}
