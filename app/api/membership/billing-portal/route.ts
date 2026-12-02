import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { createMemberBillingPortal } from "@/lib/billing";
import { findGymById, findSubscriptionByUserId } from "@/lib/db";
import { isPlatformGym } from "@/lib/gym-payments";
import { canManageCard } from "@/lib/member-card";
import { resolveTenantRequest } from "@/lib/tenant-request";

// Opens Stripe's own page for the signed-in member's card and cancellation. Whose subscription it is comes only from the session.
export async function POST(request: NextRequest) {
  const tenant = resolveTenantRequest(request, { unauthenticatedMessage: "You must be signed in to manage your card." });
  if (!tenant.ok) return tenant.response;
  const { user } = tenant;

  const subscription = findSubscriptionByUserId(user.id);
  if (!subscription || !canManageCard(user, subscription)) {
    return NextResponse.json({ success: false, message: "There is no card subscription to manage here." }, { status: 409 });
  }

  const body = (await request.json().catch(() => null)) as { fromApp?: unknown } | null;
  const portal = await createMemberBillingPortal({
    customerId: subscription.providerCustomerId,
    subscriptionId: subscription.providerSubscriptionId,
    returnPath: body?.fromApp === true ? "/dashboard/membership?source=app" : "/dashboard/membership",
    stripeAccount: subscription.providerAccountId ?? null,
    gymName: isPlatformGym(user.gymId) ? "S&C Performance Coaching" : findGymById(user.gymId!)?.name ?? "Your gym",
  });
  if (!portal.ok) {
    return NextResponse.json({ success: false, message: "Could not open the card page just now. Please try again, or ask us to help." }, { status: 502 });
  }
  return NextResponse.json({ success: true, url: portal.url }, { status: 200 });
}
