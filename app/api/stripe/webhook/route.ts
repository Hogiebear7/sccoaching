import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { hasPaymentEvent } from "@/lib/db";
import {
  isStripeWebhookConfigured,
  verifyStripeSignature,
} from "@/lib/providers/stripe-webhook";
import { applyStripeMemberEvent } from "@/lib/stripe-member-events";

// Stripe event lifecycle endpoint — the ONLY path that credits purchased
// passes or activates Stripe-billed memberships. Safety layers:
//  1. signature verification (whsec_, 5-minute replay window);
//  2. event-id dedupe (Stripe retries reuse the same evt_ id) — replays
//    are acknowledged with 200 and never re-applied;
//  3. purchase/subscription state machines — an event that arrives out of
//    order (e.g. completed after refunded) applies nothing;
//  4. ledger-level idempotency — credits are keyed to the purchase id, so
//    even a *different* event carrying the same consequence can't double-credit.
export async function POST(request: NextRequest) {
  if (!isStripeWebhookConfigured()) {
    console.warn("[stripe webhook] rejected: signing secret not configured");
    return NextResponse.json(
      { success: false, message: "Webhook signing secret is not configured." },
      { status: 401 }
    );
  }

  const rawBody = await request.text();
  const signature = request.headers.get("stripe-signature");

  if (!verifyStripeSignature(rawBody, signature)) {
    console.warn("[stripe webhook] rejected: invalid signature");
    return NextResponse.json(
      { success: false, message: "Invalid webhook signature." },
      { status: 401 }
    );
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }

  const event = (payload ?? {}) as {
    id?: string;
    type?: string;
    created?: number;
    account?: unknown;
    data?: { object?: Record<string, unknown> };
  };

  if (typeof event.id !== "string" || typeof event.type !== "string" || !event.data?.object) {
    console.warn("[stripe webhook] rejected: malformed event payload");
    return NextResponse.json({ success: false, message: "Malformed event." }, { status: 400 });
  }

  // Stripe retries reuse the same event id — a processed id is final.
  if (hasPaymentEvent(event.id)) {
    return NextResponse.json({ success: true, message: "Event already processed." }, { status: 200 });
  }

  // Events from a gym's own account belong to app/api/webhooks/stripe-connect, which checks whose they are. Never applied here.
  if (typeof event.account === "string") {
    return NextResponse.json({ success: true, message: "Connected account event ignored here." }, { status: 200 });
  }

  return applyStripeMemberEvent({ id: event.id, type: event.type, created: event.created, data: { object: event.data.object } }, { account: null });
}
