import { randomUUID } from "crypto";

import { resolveSubscriptionEntitlement } from "@/lib/membership-entitlement";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  createRevenueEvent,
  findMembershipBillingOptionById,
  findMembershipPackageById,
  findPurchaseByProviderOrderId,
  findRevenueEventByProviderRef,
  findSubscriptionByProviderOrderId,
  hasPaymentEvent,
  hashPurchaseToken,
  recordPaymentEvent,
  saveSubscription,
} from "@/lib/db";
import { evaluateReferenceMismatch } from "@/lib/iap/entitlement-conflict";
import { recordProviderConflict } from "@/lib/iap/provider-guard";
import {
  applyPaidPassPurchase,
  passTermsOf,
  applyRefundedPassPurchase,
  transitionPurchase,
} from "@/lib/payments";
import {
  isRevolutTimestampFresh,
  isRevolutWebhookConfigured,
  mapRevolutEventToStatus,
  verifyRevolutSignature,
} from "@/lib/providers/revolut-webhook";

function addIntervalToNow(intervalDays: number): string {
  const periodEnd = new Date();
  periodEnd.setDate(periodEnd.getDate() + intervalDays);
  return periodEnd.toISOString();
}

// Server-side billing lifecycle endpoint. Revolut (or any future provider)
// posts events here; this is the ONLY thing allowed to move a subscription
// to "active" — client requests never do. Signature verification is what
// makes that trustworthy.
export async function POST(request: NextRequest) {
  if (!isRevolutWebhookConfigured()) {
    console.warn("[billing webhook] rejected: webhook signing secret not configured");
    return NextResponse.json(
      { success: false, message: "Webhook signing secret is not configured." },
      { status: 401 }
    );
  }

  const rawBody = await request.text();
  const signature = request.headers.get("revolut-signature");
  const timestamp = request.headers.get("revolut-request-timestamp");

  if (!isRevolutTimestampFresh(timestamp)) {
    console.warn("[billing webhook] rejected: missing or stale Revolut-Request-Timestamp", { timestamp });
    return NextResponse.json(
      { success: false, message: "Webhook timestamp missing or stale." },
      { status: 401 }
    );
  }

  if (!verifyRevolutSignature(rawBody, timestamp, signature)) {
    console.warn("[billing webhook] rejected: invalid signature");
    return NextResponse.json(
      { success: false, message: "Invalid webhook signature." },
      { status: 401 }
    );
  }

  let payload: unknown;

  try {
    payload = JSON.parse(rawBody);
  } catch {
    console.warn("[billing webhook] rejected: body was not valid JSON");
    return NextResponse.json(
      { success: false, message: "Invalid JSON body." },
      { status: 400 }
    );
  }

  const {
    event,
    order_id: rawOrderId,
    subscription_id: rawSubscriptionId,
  } = (payload ?? {}) as Record<string, unknown>;

  // Subscription lifecycle events (SUBSCRIPTION_INITIATED etc.) may carry
  // the subscription ID in subscription_id rather than order_id depending
  // on the Revolut API version. Accept either and prefer order_id.
  const entityId =
    typeof rawOrderId === "string"
      ? rawOrderId
      : typeof rawSubscriptionId === "string"
        ? rawSubscriptionId
        : null;

  if (typeof event !== "string" || entityId === null) {
    console.warn("[billing webhook] rejected: missing event or entity id", { payload });
    return NextResponse.json(
      { success: false, message: "Malformed webhook payload." },
      { status: 400 }
    );
  }

  // ── One-off purchases (class pass packs) ─────────────────────────────
  // Checked before the subscription path: a pass-pack order id can never be
  // a subscription id. All outcomes acknowledge with 200 so the provider
  // stops retrying; the event ledger is what makes replays harmless.
  const purchase = findPurchaseByProviderOrderId(entityId);

  if (purchase && purchase.kind === "pass_pack") {
    const eventKey = `${event}:${entityId}`;

    if (hasPaymentEvent(eventKey)) {
      return NextResponse.json(
        { success: true, message: "Event already processed." },
        { status: 200 }
      );
    }

    if (event === "ORDER_COMPLETED") {
      const paid = transitionPurchase(purchase, "paid");
      if (paid) {
        // productId is a catalog package (one-time class-pass / top-up).
        const pkg = findMembershipPackageById(purchase.productId);
        if (pkg) {
          applyPaidPassPurchase(paid, {
            passCount: pkg.sessionAllowanceCount ?? 1,
            name: pkg.name,
            ...passTermsOf(pkg),
          });
        } else {
          console.warn("[billing webhook] paid pass purchase has no package row", {
            purchaseId: purchase.id,
            productId: purchase.productId,
          });
        }
      }
      recordPaymentEvent({
        key: eventKey,
        provider: "revolut",
        type: event,
        entityId,
        receivedAt: new Date().toISOString(),
        ownerGym: purchase.ownerGym ?? { scope: "unresolved" },
      });
      return NextResponse.json(
        { success: true, message: paid ? "Passes credited." : "No transition applied." },
        { status: 200 }
      );
    }

    if (event === "ORDER_FAILED" || event === "ORDER_PAYMENT_DECLINED") {
      transitionPurchase(purchase, "failed");
    } else if (event === "ORDER_CANCELLED") {
      transitionPurchase(purchase, "cancelled");
    } else if (event === "ORDER_REFUNDED") {
      const refunded = transitionPurchase(purchase, "refunded");
      if (refunded) applyRefundedPassPurchase(refunded);
    } else {
      // ORDER_AUTHORISED and anything else: informational for a pass pack.
      return NextResponse.json({ success: true, message: "Event ignored." }, { status: 200 });
    }

    recordPaymentEvent({
      key: eventKey,
      provider: "revolut",
      type: event,
      entityId,
      receivedAt: new Date().toISOString(),
      ownerGym: purchase.ownerGym ?? { scope: "unresolved" },
    });
    return NextResponse.json({ success: true, message: "Purchase updated." }, { status: 200 });
  }

  const nextStatus = mapRevolutEventToStatus(event);

  // Unhandled event type (e.g. a dispute event) — acknowledge so Revolut
  // doesn't retry, but there's nothing to update.
  if (!nextStatus) {
    return NextResponse.json({ success: true, message: "Event ignored." }, { status: 200 });
  }

  const subscription = findSubscriptionByProviderOrderId(entityId);

  if (!subscription) {
    console.warn("[billing webhook] no subscription matches entity id", { entityId, event });
    return NextResponse.json(
      { success: true, message: "No matching subscription for this order." },
      { status: 200 }
    );
  }

  // Cross-provider guard. The row was found by an id this event carries, but it is billed through a DIFFERENT paid
  // provider (Stripe or Google Play). Never overwrite it: the row, its provider, reference, paid-through date and audit
  // history stay exactly as they are, the refusal is audited (no payload text), and the webhook is acknowledged with a
  // 200 so Revolut stops retrying. Nothing is cancelled or refunded automatically; staff reconcile from the audit event.
  // This is one synchronous block from the lookup above to the save below (no await), so a concurrent delivery cannot
  // interleave.
  const providerConflict = evaluateReferenceMismatch(subscription, "revolut");
  if (providerConflict) {
    // Revolut has no per-event id here, so a redelivery of the same refused event used to add a duplicate audit row each time.
    // Dedupe on a stable key: a SHA-256 of "<event>:<order id>". Only the hash is stored (the reference and payload are not),
    // and only the AUDIT is deduplicated: the response and the untouched row are the same on every delivery.
    const conflictKey = `revolut_conflict:${hashPurchaseToken(`${event}:${entityId}`)}`;
    if (!hasPaymentEvent(conflictKey)) {
      recordPaymentEvent({
        key: conflictKey,
        provider: "revolut",
        type: event,
        entityId: null,
        receivedAt: new Date().toISOString(),
        ownerGym: subscription.ownerGym ?? { scope: "unresolved" },
      });
      recordProviderConflict({
        userId: subscription.userId,
        incoming: "revolut",
        existingProvider: subscription.provider,
        conflict: providerConflict,
        source: "revolut_webhook",
        reference: entityId,
      });
    }
    console.warn("[billing webhook] cross-provider conflict: event not applied", { code: providerConflict.code });
    return NextResponse.json({ success: true, message: "Not applied: another provider's subscription is already active." }, { status: 200 });
  }

  // Revolut doesn't guarantee webhook delivery order. If a fresher event was
  // already applied to this subscription, a late/out-of-order delivery
  // shouldn't be allowed to regress its status.
  const eventTimestampMs = Number(timestamp);
  const lastAppliedMs = subscription.lastWebhookEventAt
    ? new Date(subscription.lastWebhookEventAt).getTime()
    : null;

  if (lastAppliedMs !== null && eventTimestampMs <= lastAppliedMs) {
    console.warn("[billing webhook] ignored out-of-order event", {
      entityId,
      event,
      eventTimestampMs,
      lastAppliedMs,
    });
    return NextResponse.json(
      { success: true, message: "Event is older than the last applied update; ignored." },
      { status: 200 }
    );
  }

  // Revenue ledger: ORDER_COMPLETED is Revolut's actual payment-succeeded
  // signal (ORDER_AUTHORISED/SUBSCRIPTION_INITIATED precede capture and
  // aren't confirmed money). Unlike Stripe's invoice.paid, Revolut's webhook
  // payload carries no charged amount, so this uses the billing option's
  // currently configured price as a best-effort figure — it won't reflect a
  // coupon, a manual adjustment, or a price changed since the subscription
  // started. Dedupe on entityId (the order id), which is unique per charge.
  if (event === "ORDER_COMPLETED" && !findRevenueEventByProviderRef("revolut", entityId)) {
    const option = subscription.billingOptionId
      ? findMembershipBillingOptionById(subscription.billingOptionId)
      : undefined;
    if (option && option.amountCents > 0) {
      createRevenueEvent({
        id: randomUUID(),
        userId: subscription.userId,
        packageId: subscription.packageId ?? null,
        billingOptionId: subscription.billingOptionId ?? null,
        amountCents: option.amountCents,
        currency: option.currency,
        provider: "revolut",
        providerRef: entityId,
        source: "membership_renewal",
        receivedAt: new Date().toISOString(),
        // The subscription's own immutable historical provenance — never a
        // client-supplied value, never recomputed from the current package
        // (see RevenueEventRecord.ownerGym's own comment in lib/db.ts).
        ownerGym: subscription.ownerGym ?? { scope: "unresolved" },
      });
    }
  }

  const plan = resolveSubscriptionEntitlement(subscription);

  // Revolut's webhook payload doesn't include a period-end date, so when a
  // subscription becomes active this is computed locally from the plan's
  // billing interval rather than sourced from the provider. A freshly
  // computed period end means a new period is starting, so session usage
  // resets with it.
  const isFreshPeriod = nextStatus === "active" && Boolean(plan);
  const currentPeriodEnd = isFreshPeriod
    ? addIntervalToNow(
        plan!.billingInterval === "annual" ? 365 : plan!.billingInterval === "quarterly" ? 90 : 30
      )
    : nextStatus === "active"
      ? subscription.currentPeriodEnd
      : null;

  saveSubscription({
    ...subscription,
    status: nextStatus,
    currentPeriodEnd,
    sessionsUsedThisPeriod: isFreshPeriod ? 0 : subscription.sessionsUsedThisPeriod,
    extraSessionGrants: isFreshPeriod ? [] : subscription.extraSessionGrants,
    periodLapsedNotifiedAt: isFreshPeriod ? null : subscription.periodLapsedNotifiedAt,
    lastWebhookEventAt: new Date(eventTimestampMs).toISOString(),
    updatedAt: new Date().toISOString(),
  });

  return NextResponse.json({ success: true, message: "Subscription updated." }, { status: 200 });
}
