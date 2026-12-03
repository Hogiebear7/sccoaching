import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { getConfiguredStripeSecretKey } from "@/lib/app-config";
import { hasPaymentEvent } from "@/lib/db";
import { connectWebhookSecret, findGymByStripeAccount, refreshGymStripe } from "@/lib/gym-stripe";
import { verifyStripeSignatureWithSecret } from "@/lib/providers/stripe-webhook";
import { applyStripeMemberEvent } from "@/lib/stripe-member-events";

// Events from gyms' OWN Stripe accounts (the "connected accounts" webhook in Stripe, with its own signing secret). This is what makes their
// members' passes, memberships, renewals and cancellations happen by themselves. It keeps working when STRIPE_CONNECT_ENABLED is turned off,
// so subscriptions already running are still kept up to date.
export async function POST(request: NextRequest) {
  const secret = connectWebhookSecret();
  const rawBody = await request.text();
  if (!secret || !verifyStripeSignatureWithSecret(secret, rawBody, request.headers.get("stripe-signature"))) {
    console.warn("[stripe connect webhook] rejected: missing secret or invalid signature");
    return NextResponse.json({ success: false, message: "Invalid webhook signature." }, { status: 401 });
  }

  let event: { id?: unknown; type?: unknown; account?: unknown; livemode?: unknown; created?: unknown; data?: { object?: Record<string, unknown> } };
  try {
    event = JSON.parse(rawBody) ?? {};
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }
  if (typeof event.id !== "string" || typeof event.type !== "string" || typeof event.account !== "string" || !event.data?.object) {
    return NextResponse.json({ success: false, message: "Malformed event." }, { status: 400 });
  }

  const ignored = (message: string) => NextResponse.json({ success: true, message }, { status: 200 });

  // Stripe also sends a connected account's pretend-money (test mode) events to a live address. They must never give anyone anything.
  const live = /^(sk|rk)_live_/.test(getConfiguredStripeSecretKey() ?? "");
  if (event.livemode !== live) return ignored("Ignored: wrong mode.");

  const gym = findGymByStripeAccount(event.account);
  if (!gym) return ignored("Ignored: unknown account.");

  if (event.type === "account.updated") {
    await refreshGymStripe(gym.id);
    return ignored("Account status checked.");
  }

  if (hasPaymentEvent(event.id)) return ignored("Event already processed.");
  return applyStripeMemberEvent({ id: event.id, type: event.type, created: typeof event.created === "number" ? event.created : undefined, data: { object: event.data.object } }, { account: event.account, gymId: gym.id });
}
