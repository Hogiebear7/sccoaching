import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { isPlatformGym } from "@/lib/gym-payments";
import { startGymStripeSetup, stripeConnectEnabled } from "@/lib/gym-stripe";
import { resolveStaffTenantRequest } from "@/lib/tenant-request";

// "Connect Stripe": a gym's owner or admin sets up the gym's OWN Stripe account. The gym is always the caller's own, never a client id.
export async function POST(request: NextRequest) {
  const auth = resolveStaffTenantRequest(request, "gym.manageBranding");
  if (!auth.ok) return auth.response;
  const gymId = auth.user.gymId;
  if (!gymId || isPlatformGym(gymId)) return NextResponse.json({ success: false, message: "S&C's own gym already takes payments through its own Stripe." }, { status: 403 });
  if (!stripeConnectEnabled()) return NextResponse.json({ success: false, message: "Automatic card payments are not switched on yet." }, { status: 503 });

  const started = await startGymStripeSetup(gymId, auth.user.email);
  if (!started.ok) return NextResponse.json({ success: false, message: "Stripe didn't answer. Please try again in a minute." }, { status: 502 });
  return NextResponse.json({ success: true, url: started.url }, { status: 200 });
}
