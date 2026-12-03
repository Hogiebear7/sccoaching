import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { platformMemberCount } from "@/lib/platform-members";
import { getConfiguredTenantBillingWebhookSecret } from "@/lib/app-config";
import { randomUUID } from "crypto";

import { creditCentsFor, TOPUP_MAX_EUR, topUpExpiresAt, topUpMinEur } from "@/lib/ai-topup";
import { addAiTopUp, findGymById, findGyms, hasPaymentEvent, recordPaymentEvent, saveGym } from "@/lib/db";
import { verifyStripeSignatureWithSecret } from "@/lib/providers/stripe-webhook";
import { isIsoDay } from "@/lib/tenant-billing";
import { checkoutBand } from "@/lib/tenant-member-check";
import { bandForCount, bandForNextPeriod, startNewPeriod, tenantPriceMap } from "@/lib/tenant-pricing";
import { intervalFromPeriod, moveSubscriptionToBand } from "@/lib/tenant-subscription";

// POST /api/webhooks/tenant-billing — S&C's OWN Stripe account telling us a tenant gym has paid S&C for the platform (not a member paying a gym: that is
// /api/stripe/webhook). Tenants pay S&C like a gym membership; S&C never holds or moves a tenant's own money.
//
//   checkout.session.completed (a top-up, metadata kind=ai_topup) -> AI allowance credit is added to the gym (lib/ai-topup.ts).
//   invoice.paid -> the gym's paid-through date moves to the end of the period that invoice paid for (never backwards), which lifts a grace period or a lockout at once.
//
// The signature is checked against TENANT_BILLING_WEBHOOK_SECRET, a different secret from the member-payments endpoint, and without it nothing is accepted. The
// gym is found by the Stripe customer id STORED on the gym record (set by a platform operator); nothing in the event body can name a gym, so a forged or
// misrouted event can only ever touch a gym that already carries that customer id. Redelivery is harmless: each event id is applied once. Unknown events and
// customers are acknowledged with a 200 and ignored, so Stripe does not retry them for ever.
export async function POST(request: NextRequest) {
  const secret = getConfiguredTenantBillingWebhookSecret();
  if (!secret) {
    return NextResponse.json({ success: false, message: "Tenant billing webhook is not configured." }, { status: 401 });
  }

  const rawBody = await request.text();
  if (!verifyStripeSignatureWithSecret(secret, rawBody, request.headers.get("stripe-signature"))) {
    console.warn("[tenant billing webhook] rejected: invalid signature");
    return NextResponse.json({ success: false, message: "Invalid webhook signature." }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }
  const event = (payload ?? {}) as { id?: string; type?: string; data?: { object?: Record<string, unknown> } };
  if (typeof event.id !== "string" || typeof event.type !== "string" || !event.data?.object) {
    return NextResponse.json({ success: false, message: "Malformed event." }, { status: 400 });
  }

  const key = `tenant-billing:${event.id}`;
  if (hasPaymentEvent(key)) return NextResponse.json({ success: true, message: "Event already processed." }, { status: 200 });

  const object = event.data.object;
  const ack = (message: string, entityId: string | null) => {
    recordPaymentEvent({ key, provider: "stripe", type: event.type as string, entityId, receivedAt: new Date().toISOString(), ownerGym: { scope: "platform" } });
    return NextResponse.json({ success: true, message }, { status: 200 });
  };

  // An AI allowance top-up (lib/ai-topup.ts): a one-off Checkout payment. The gym is found by the customer id stored on the gym, and the amount is what Stripe says was paid
  // (amount_subtotal, before any tax), never anything the browser sent. Credit is added once per Checkout Session, even if Stripe delivers the event twice.
  if (event.type === "checkout.session.completed") {
    const metadata = (object.metadata ?? {}) as Record<string, unknown>;
    const sessionId = typeof object.id === "string" ? object.id : null;
    if (metadata.kind !== "ai_topup" || !sessionId) return ack("Ignored: not a top-up.", sessionId);
    if (object.mode !== "payment" || object.payment_status !== "paid" || object.currency !== "eur") return ack("Ignored: top-up not paid in euros.", sessionId);
    const topUpCustomer = typeof object.customer === "string" ? object.customer : null;
    const subtotal = typeof object.amount_subtotal === "number" ? object.amount_subtotal : NaN;
    if (!topUpCustomer || !Number.isInteger(subtotal) || subtotal < topUpMinEur() * 100 || subtotal > TOPUP_MAX_EUR * 100) return ack("Ignored: top-up amount out of range.", sessionId);
    const topUpGym = findGyms().find((g) => g.platformBilling?.stripeCustomerId === topUpCustomer);
    if (!topUpGym?.platformBilling || (metadata.gym_id !== undefined && metadata.gym_id !== topUpGym.id)) {
      console.warn("[tenant billing webhook] top-up for a customer no live gym carries");
      return ack("Ignored: no live gym has this customer.", sessionId);
    }
    const now = new Date();
    const expiresAt = topUpExpiresAt(topUpGym.platformBilling.firstPaidAt ?? topUpGym.createdAt, now.getTime());
    if (!expiresAt) return ack("Ignored: gym has no paid days to count cycles from.", sessionId);
    addAiTopUp({ id: randomUUID(), gymId: topUpGym.id, paymentRef: sessionId, paidCents: subtotal, creditCents: creditCentsFor(subtotal), createdAt: now.toISOString(), expiresAt });
    return ack("Top-up credited.", sessionId);
  }

  if (event.type !== "invoice.paid") return ack("Ignored event type.", null);
  // The invoice Stripe makes for a top-up is tagged: it is not a platform subscription payment and must not move the paid-through date or the price band.
  if ((object.metadata as Record<string, unknown> | undefined)?.kind === "ai_topup") return ack("Ignored: top-up invoice.", typeof object.id === "string" ? object.id : null);

  const customer = typeof object.customer === "string" ? object.customer : null;
  const invoiceId = typeof object.id === "string" ? object.id : null;
  if (!customer) return ack("Ignored: no customer.", invoiceId);
  // The invoice for moving up a plan in the middle of a period (upgradeSubscriptionToBand) pays only the price difference for days already running: it is not a renewal, so it must not
  // move the paid-through date, restart the member count for the period, or change the plan again. The upgrade route records the new plan itself, once the charge has succeeded.
  if (object.billing_reason === "subscription_update") return ack("Ignored: plan change invoice.", invoiceId);

  // The end of the period the invoice paid for: the latest period end across its lines.
  const lines = ((object.lines as { data?: unknown } | undefined)?.data ?? []) as Array<{ period?: { start?: unknown; end?: unknown } }>;
  const ends = lines.map((l) => l?.period?.end).filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0);
  if (ends.length === 0) return ack("Ignored: no paid period on the invoice.", invoiceId);
  const paidThrough = new Date(Math.max(...ends) * 1000).toISOString().slice(0, 10);
  if (!isIsoDay(paidThrough)) return ack("Ignored: bad period.", invoiceId);

  const gym = findGyms().find((g) => g.platformBilling?.stripeCustomerId === customer || g.pendingStripeCustomerId === customer);
  if (!gym) {
    console.warn("[tenant billing webhook] invoice for a customer no gym carries");
    return ack("Ignored: no gym has this customer.", invoiceId);
  }

  // Never move the date backwards: an old invoice redelivered late must not shorten a gym that has since paid further ahead.
  if (!gym.platformBilling) {
    // The gym's first payment: it becomes a billed gym only now, so starting checkout and walking away never gave it any free time.
    const { pendingStripeCustomerId: _pending, pendingDeclaredMembers: declaredMembers, ...rest } = gym;
    void _pending;
    const now = new Date().toISOString();
    // Paying is what takes a new gym live: a gym still waiting for listing approval is listed now, with no manual step (owner decision 2026-11-27). A suspended gym stays suspended.
    saveGym({ ...rest, status: rest.status === "pending" ? "active" : rest.status, platformBilling: { paidThrough, stripeCustomerId: customer, firstPaidAt: now, ...(typeof declaredMembers === "number" ? { declaredMembers } : {}) }, updatedAt: now });
  } else if (paidThrough > gym.platformBilling.paidThrough) {
    saveGym({ ...gym, platformBilling: { ...gym.platformBilling, paidThrough }, updatedAt: new Date().toISOString() });
  }

  // Size-based pricing (only when TENANT_PRICES is set): on the first payment the gym's band comes from its member count now; on a renewal the NEXT period's band comes from the
  // highest member count of the period just ended, so removing members before the end of the month does not lower it (lib/tenant-pricing.ts).
  if (tenantPriceMap()) {
    const starts = lines.map((l) => l?.period?.start).filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0);
    const interval = intervalFromPeriod(starts.length ? Math.min(...starts) : 0, Math.max(...ends));
    const live = platformMemberCount(gym.id);
    const before = findGymById(gym.id)?.platformBilling;
    const first = !before?.band;
    // On the first payment the plan is the size the gym said it had (or its real count, if more): the same size it was charged for at checkout.
    const nextBand = first ? (typeof before?.declaredMembers === "number" ? checkoutBand(before.declaredMembers, live) : bandForCount(live)) : bandForNextPeriod(before?.memberHighWater, live);
    const band = first ? nextBand : await moveSubscriptionToBand(customer, interval, before?.band, nextBand);
    // The Stripe call above was awaited after the gym was read: apply the band to the gym as it is NOW.
    const fresh = findGymById(gym.id);
    if (fresh?.platformBilling) {
      saveGym({ ...fresh, platformBilling: { ...fresh.platformBilling, band, interval, memberHighWater: startNewPeriod(live, new Date().toISOString().slice(0, 10)) }, updatedAt: new Date().toISOString() });
    }
  }
  return ack("Gym marked paid.", invoiceId);
}
