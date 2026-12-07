// What a Stripe event does to a member's passes and membership. One set of rules, used by both webhook endpoints:
//   S&C's own account     app/api/stripe/webhook           source.account = null
//   a gym's own account   app/api/webhooks/stripe-connect  source.account = "acct_...", source.gymId = the gym that owns it
//
// A gym controls its own Stripe account, so nothing arriving from it may reach outside that gym: a record is only touched when it belongs
// to a member of that gym and (once paid) to that same account. In the other direction, S&C's endpoint never touches a gym account's records.
// The caller has verified the signature and dealt with repeats. SERVER-ONLY.
import {
  billingIntervalFromOption,
  resolveSubscriptionEntitlement,
} from "@/lib/membership-entitlement";
import { cancelProviderSubscription } from "@/lib/billing";
import { sendMembershipEndedEmail, sendPaymentFailedEmail } from "@/lib/comms";
import { settleAbandonedCheckout } from "@/lib/checkout-recovery";
import { NextResponse } from "next/server";

import { randomUUID } from "crypto";

import {
  createRevenueEvent,
  findAllSubscriptions,
  findMembershipBillingOptionById,
  findMembershipCategoryById,
  findMembershipPackageById,
  findPurchaseById,
  findPurchaseByProviderOrderId,
  findPurchaseByProviderPaymentRef,
  findRevenueEventByProviderRef,
  findSubscriptionByAbandonedCheckout,
  findSubscriptionByPendingSetupOrderId,
  findSubscriptionByProviderOrderId,
  findSubscriptionBySetupOrderId,
  findUserById,
  appendIapEvent,
  recordPaymentEvent,
  savePurchase,
  saveSubscription,
  type MoneyRecordOwnerGym,
  type PurchaseRecord,
  type SubscriptionRecord,
} from "@/lib/db";
import {
  applyPaidPassPurchase,
  passTermsOf,
  applyRefundedPassPurchase,
  transitionPurchase,
} from "@/lib/payments";
import { ownerGymForCatalogPackage } from "@/lib/gym-scope";
import { evaluateProviderTransition, evaluateReferenceMismatch, type EntitlementConflict } from "@/lib/iap/entitlement-conflict";
import { recordProviderConflict } from "@/lib/iap/provider-guard";
import { markWorkplacePaid } from "@/lib/workplace";
import { startDeadlineFrom } from "@/lib/membership-start";
import { findWorkplaceMember } from "@/lib/db";

// A membership subscription doesn't itself carry ownerGym (out of scope for
// this hardening pass — see docs/tenant-boundary-audit-2026-09.md follow-up
// notes), but its gym is derivable the SAME way checkout authorized it in
// the first place: packageId -> category -> gymId, or the global App
// Subscription exception. Re-derived fresh each time rather than trusted
// from anywhere else, so a PaymentEventRecord for a subscription event is
// never silently mis-scoped.
function ownerGymForSubscription(subscription: Pick<SubscriptionRecord, "packageId">): MoneyRecordOwnerGym {
  if (!subscription.packageId) return { scope: "unresolved" };
  const pkg = findMembershipPackageById(subscription.packageId);
  if (!pkg) return { scope: "unresolved" };
  const category = findMembershipCategoryById(pkg.categoryId);
  return ownerGymForCatalogPackage(pkg, category);
}

function addIntervalToNow(intervalDays: number): string {
  const periodEnd = new Date();
  periodEnd.setDate(periodEnd.getDate() + intervalDays);
  return periodEnd.toISOString();
}

export type StripeEventSource = { account: null } | { account: string; gymId: string };

export interface StripeMemberEvent {
  id: string;
  type: string;
  /** When Stripe made the event, in epoch seconds. */
  created?: number;
  data: { object: Record<string, unknown> };
}

/** Applies one verified event and answers the webhook. */
export function applyStripeMemberEvent(event: StripeMemberEvent, source: StripeEventSource) {
  // A gym's account may only reach its own members.
  const inScope = (userId: string) => source.account === null || findUserById(userId)?.gymId === source.gymId;
  // For the moment before payment is confirmed: the row may still carry the OLD account, so only the member's gym can be checked.
  const mine = <T extends { userId: string }>(row: T | undefined): T | undefined => (row && inScope(row.userId) ? row : undefined);
  // For anything already tied to a payment: it must be on this same account as well.
  const onThisAccount = <T extends { userId: string; providerAccountId?: string | null }>(row: T | undefined): T | undefined =>
    row && inScope(row.userId) && (row.providerAccountId ?? null) === source.account ? row : undefined;

  const object = event.data.object;
  // ownerGym defaults to "unresolved" — every branch below that DOES resolve
  // to a purchase or subscription passes its derived ownership explicitly;
  // only genuinely unmatched/ignored events fall through to the default.
  const ack = (message: string, ownerGym: MoneyRecordOwnerGym = { scope: "unresolved" }) => {
    recordPaymentEvent({
      key: event.id as string,
      provider: "stripe",
      type: event.type as string,
      entityId: typeof object.id === "string" ? object.id : null,
      receivedAt: new Date().toISOString(),
      ownerGym,
    });
    return NextResponse.json({ success: true, message }, { status: 200 });
  };

  // A completion or reference that would touch a row billed by a DIFFERENT paid provider (Google Play or Revolut) while
  // that provider's entitlement is live. The row is left exactly as it is (provider, reference, paid-through date, token),
  // the refusal is audited, and the webhook is still acknowledged with a 200 (a retry would be refused the same way, and
  // the event id is recorded so a redelivery is skipped). Nothing is cancelled or refunded automatically: moving a paying
  // member between providers is a policy decision, so staff reconcile from the audit event.
  const refuse = (row: SubscriptionRecord, conflict: EntitlementConflict, reference: string | null) => {
    recordProviderConflict({ userId: row.userId, incoming: "stripe", existingProvider: row.provider, conflict, source: "stripe_webhook", reference });
    console.warn("[stripe webhook] cross-provider conflict: completion not applied", { code: conflict.code });
    return ack("Not applied: another provider's subscription is already active.", ownerGymForSubscription(row));
  };

  // ── Checkout session lifecycle ────────────────────────────────────────
  if (
    event.type === "checkout.session.completed" ||
    event.type === "checkout.session.async_payment_succeeded"
  ) {
    const sessionId = typeof object.id === "string" ? object.id : null;
    const mode = typeof object.mode === "string" ? object.mode : null;
    const paymentStatus =
      typeof object.payment_status === "string" ? object.payment_status : null;

    if (mode === "payment" && sessionId) {
      const purchase = onThisAccount(findOneOffPurchaseForSession(sessionId, object));
      if (!purchase) return ack("No matching purchase.");
      const purchaseOwnerGym = purchase.ownerGym ?? { scope: "unresolved" as const };
      // Delayed payment methods complete the session before the money moves;
      // apply only once Stripe reports paid.
      if (paymentStatus !== "paid") return ack("Awaiting payment settlement.", purchaseOwnerGym);

      const paid = transitionPurchase(purchase, "paid");
      if (!paid) return ack("No transition applied.", purchaseOwnerGym);

      markWorkplacePaid(purchase.userId);

      const withRef: PurchaseRecord = {
        ...paid,
        providerPaymentRef:
          typeof object.payment_intent === "string" ? object.payment_intent : null,
      };
      savePurchase(withRef);

      if (purchase.kind === "pass_pack") {
        // productId is a catalog package (one-time class-pass / top-up),
        // which credits the pass ledger.
        const pkg = findMembershipPackageById(purchase.productId);
        if (pkg) {
          applyPaidPassPurchase(withRef, {
            passCount: pkg.sessionAllowanceCount ?? 1,
            name: pkg.name,
            ...passTermsOf(pkg),
          });
          return ack("Passes credited.", purchaseOwnerGym);
        }
        console.warn("[stripe webhook] paid pass purchase has no package row", {
          purchaseId: purchase.id,
        });
        return ack("Passes credited.", purchaseOwnerGym);
      }

      // A membership-kind one-off purchase has no catalog path anymore.
      console.warn("[stripe webhook] unexpected membership-kind purchase", {
        purchaseId: purchase.id,
      });
      return ack("No membership activation applied.", purchaseOwnerGym);
    }

    if (mode === "subscription" && sessionId) {
      const nowIso = new Date().toISOString();

      // ── Confirmed SWITCH ── The member staged a change to a different option
      // while staying active on their current one. Promote the staged change
      // onto the active fields (fresh period on the new option) and cancel the
      // PREVIOUS provider subscription so it can't keep billing. The active
      // membership was untouched until this moment — so an abandoned switch
      // simply never reaches here and leaves the member on their old plan.
      let switching = mine(findSubscriptionByPendingSetupOrderId(sessionId));

      // LATE completion: the cleanup job (or a Play takeover) moved this checkout out of the pending fields, but the member paid
      // anyway. Reconcile it exactly as an on-time switch would be (same provider guard), instead of matching nothing.
      let lateRecovery: { sessionId: string } | null = null;
      if (!switching && !mine(findSubscriptionBySetupOrderId(sessionId))) {
        const late = findSubscriptionByAbandonedCheckout(sessionId);
        if (late && inScope(late.subscription.userId)) {
          switching = {
            ...late.subscription,
            pendingPackageId: late.checkout.packageId,
            pendingBillingOptionId: late.checkout.billingOptionId,
            pendingSetupOrderId: sessionId,
            pendingStartedAt: late.checkout.startedAt,
          };
          lateRecovery = { sessionId };
        }
      }

      if (switching) {
        // Check and write below are one synchronous block (no await), so a concurrent delivery cannot interleave.
        const switchConflict = evaluateProviderTransition(switching, "stripe");
        if (switchConflict) {
          // Another provider holds a live entitlement: refuse. A late payment in this state needs MANUAL recovery (cancel and
          // refund at Stripe is staff's decision, never automatic), so say so in the audit trail.
          if (lateRecovery) {
            appendIapEvent({ provider: "stripe", type: "late_checkout_recovery", userId: switching.userId, actor: "provider", detail: { outcome: "conflict_manual_recovery", existingProvider: switching.provider } });
          }
          return refuse(switching, switchConflict, sessionId);
        }

        const newSubId =
          typeof object.subscription === "string" ? object.subscription : switching.providerSubscriptionId;
        const previousSubId = switching.provider === "stripe" ? switching.providerSubscriptionId : null;
        const newOption = switching.pendingBillingOptionId
          ? findMembershipBillingOptionById(switching.pendingBillingOptionId)
          : undefined;
        const interval = billingIntervalFromOption(newOption);

        saveSubscription({
          ...switching,
          provider: "stripe",
          providerAccountId: source.account,
          packageId: switching.pendingPackageId ?? switching.packageId,
          billingOptionId: switching.pendingBillingOptionId ?? switching.billingOptionId,
          status: "active",
          providerSubscriptionId: newSubId,
          providerCustomerId:
            typeof object.customer === "string" ? object.customer : switching.providerCustomerId,
          providerSetupOrderId: sessionId,
          currentPeriodEnd: addIntervalToNow(interval === "annual" ? 365 : interval === "quarterly" ? 90 : 30),
          // A switch starts a fresh period on the new option (no proration).
          sessionsUsedThisPeriod: 0,
          extraSessionGrants: [],
          periodLapsedNotifiedAt: null,
          pendingPackageId: null,
          pendingBillingOptionId: null,
          pendingSetupOrderId: null,
          pendingStartedAt: null,
          abandonedCheckouts: lateRecovery ? settleAbandonedCheckout(switching.abandonedCheckouts, lateRecovery.sessionId, nowIso) : switching.abandonedCheckouts,
          lastWebhookEventAt: nowIso,
          updatedAt: nowIso,
        });
        if (lateRecovery) {
          appendIapEvent({ provider: "stripe", type: "late_checkout_recovery", userId: switching.userId, actor: "provider", detail: { outcome: "applied" } });
        }

        if (previousSubId && previousSubId !== newSubId) {
          void cancelProviderSubscription({ provider: "stripe", providerSubscriptionId: previousSubId, stripeAccount: switching.providerAccountId ?? null }).then((r) => {
            if (!r.ok)
              console.warn("[stripe webhook] switch: could not cancel previous subscription — staff should reconcile", {
                previousSubId,
                message: r.message,
              });
          });
        }
        return ack(
          "Switch confirmed — new membership active, previous subscription cancelled.",
          ownerGymForSubscription(switching)
        );
      }

      const subscription = mine(findSubscriptionBySetupOrderId(sessionId));
      if (!subscription) {
        console.warn("[stripe webhook] no subscription matches session", { sessionId });
        return ack("No matching subscription.");
      }
      // Found by setup-order id alone, which a row can carry after it was taken over by another provider. Never trust it
      // by itself: refuse when a different provider holds a live entitlement. One synchronous block, as above.
      const freshConflict = evaluateProviderTransition(subscription, "stripe");
      if (freshConflict) return refuse(subscription, freshConflict, sessionId);
      const previousSubId = subscription.provider === "stripe" ? subscription.providerSubscriptionId : null;
      const newSubId =
        typeof object.subscription === "string" ? object.subscription : subscription.providerSubscriptionId;
      const plan = resolveSubscriptionEntitlement(subscription);
      const isFreshPeriod = subscription.status !== "active";
      // A workplace member whose first payment waits for their induction (lib/workplace.ts): nothing has been paid, and the period runs to
      // that date (plus a day, so the membership doesn't look lapsed while Stripe takes the payment).
      const chargeOn = findWorkplaceMember(subscription.userId)?.chargeOn;
      const waitingUntil = paymentStatus === "no_payment_required" && chargeOn && new Date(chargeOn).getTime() > Date.now() ? chargeOn : null;
      if (paymentStatus === "paid") markWorkplacePaid(subscription.userId);
      // Joined while a New Year pass was running (lib/membership-start.ts): nothing is paid yet, the membership is held as a pause that ends the day the first payment is taken.
      const holdUntil = !waitingUntil && paymentStatus === "no_payment_required" && subscription.activatesAt && new Date(subscription.activatesAt).getTime() > Date.now() ? subscription.activatesAt : null;
      // A regular gym membership paid today: its first month starts at the first class, or 10 days from now, whichever comes first.
      const joinedPkg = subscription.packageId ? findMembershipPackageById(subscription.packageId) : undefined;
      const startsLater = isFreshPeriod && !waitingUntil && !holdUntil && paymentStatus === "paid" && !!joinedPkg && joinedPkg.deliveryChannel !== "app_only" && joinedPkg.packageType === "membership";
      saveSubscription({
        ...subscription,
        ...(holdUntil ? { pausedUntil: holdUntil, statusBeforePause: "active" as const } : {}),
        ...(startsLater ? { startDeadlineAt: startDeadlineFrom(new Date()), startedAt: null, startSynced: undefined } : {}),
        provider: "stripe",
        providerAccountId: source.account,
        status: holdUntil ? "paused" : "active",
        providerSubscriptionId: newSubId,
        providerCustomerId:
          typeof object.customer === "string" ? object.customer : subscription.providerCustomerId,
        currentPeriodEnd: holdUntil
          ? new Date(new Date(holdUntil).getTime() + 86_400_000).toISOString()
          : waitingUntil
          ? new Date(new Date(waitingUntil).getTime() + 86_400_000).toISOString()
          : addIntervalToNow(plan?.billingInterval === "annual" ? 365 : plan?.billingInterval === "quarterly" ? 90 : 30),
        sessionsUsedThisPeriod: isFreshPeriod ? 0 : subscription.sessionsUsedThisPeriod,
        extraSessionGrants: isFreshPeriod ? [] : subscription.extraSessionGrants,
        periodLapsedNotifiedAt: isFreshPeriod ? null : subscription.periodLapsedNotifiedAt,
        lastWebhookEventAt: nowIso,
        updatedAt: nowIso,
      });
      // Re-subscribe safety: if this activation replaced a DIFFERENT live
      // provider subscription (e.g. a past-due member starting a new one),
      // cancel the old one so it can't double-bill.
      if (previousSubId && newSubId && previousSubId !== newSubId) {
        void cancelProviderSubscription({ provider: "stripe", providerSubscriptionId: previousSubId, stripeAccount: subscription.providerAccountId ?? null }).then((r) => {
          if (!r.ok)
            console.warn("[stripe webhook] re-subscribe: could not cancel previous subscription", {
              previousSubId,
              message: r.message,
            });
        });
      }
      return ack("Membership activated.", ownerGymForSubscription(subscription));
    }

    return ack("Session mode not handled.");
  }

  if (event.type === "checkout.session.async_payment_failed") {
    const sessionId = typeof object.id === "string" ? object.id : null;
    const purchase = sessionId ? onThisAccount(findOneOffPurchaseForSession(sessionId, object)) : undefined;
    if (purchase) transitionPurchase(purchase, "failed");
    return ack("Payment failure recorded.", purchase?.ownerGym ?? { scope: "unresolved" });
  }

  if (event.type === "checkout.session.expired") {
    const sessionId = typeof object.id === "string" ? object.id : null;
    const purchase = sessionId ? onThisAccount(findOneOffPurchaseForSession(sessionId, object)) : undefined;
    if (purchase) transitionPurchase(purchase, "cancelled");
    return ack("Expired session recorded.", purchase?.ownerGym ?? { scope: "unresolved" });
  }

  // ── Refunds (pass packs) ──────────────────────────────────────────────
  if (event.type === "charge.refunded") {
    const paymentIntent =
      typeof object.payment_intent === "string" ? object.payment_intent : null;
    const metadataPurchaseId = readMetadataPurchaseId(object);
    const purchase = onThisAccount(
      (paymentIntent ? findPurchaseByProviderPaymentRef(paymentIntent) : undefined) ??
        (metadataPurchaseId ? findPurchaseById(metadataPurchaseId) : undefined)
    );

    if (purchase && purchase.kind === "pass_pack") {
      const refunded = transitionPurchase(purchase, "refunded");
      if (refunded) applyRefundedPassPurchase(refunded);
      return ack(
        refunded ? "Refund applied." : "No transition applied.",
        purchase.ownerGym ?? { scope: "unresolved" }
      );
    }

    // Not a pass-pack purchase — check whether this charge belongs to a
    // membership subscription instead. A refund here isn't auto-revoked:
    // distinguishing "full cancellation refund" from "prorated adjustment,
    // access should continue" isn't safely inferable from this event alone,
    // so surface it for staff to review and action manually rather than
    // guessing at entitlement.
    const customerId = typeof object.customer === "string" ? object.customer : null;
    const subscriptionMatch = customerId
      ? findAllSubscriptions().find((s) => s.provider === "stripe" && s.providerCustomerId === customerId && !!onThisAccount(s))
      : undefined;

    if (subscriptionMatch) {
      console.warn(
        "[stripe webhook] Membership charge refunded — staff review required (entitlement not auto-revoked).",
        { userId: subscriptionMatch.userId, customerId, chargeId: typeof object.id === "string" ? object.id : null }
      );
      return ack("Membership refund noted — staff review required.", ownerGymForSubscription(subscriptionMatch));
    }

    return ack("No matching purchase for refund.");
  }

  // ── Renewals ──────────────────────────────────────────────────────────
  // invoice.paid is the source of truth for billing periods: the covered
  // service period comes from the invoice lines, not from our own interval
  // arithmetic. Handles the first invoice (correcting the synthetic period
  // set at activation), every renewal, and successful past-due retries.
  // invoice.payment_succeeded is the same consequence under a legacy name;
  // both are safe to process because a period can only roll forward once.
  if (event.type === "invoice.paid" || event.type === "invoice.payment_succeeded") {
    const subscriptionId = readInvoiceSubscriptionId(object);
    const subscription = subscriptionId ? onThisAccount(findSubscriptionByProviderOrderId(subscriptionId)) : undefined;

    if (!subscription) return ack("No matching subscription for invoice.");
    const invoiceMismatch = evaluateReferenceMismatch(subscription, "stripe");
    if (invoiceMismatch) return refuse(subscription, invoiceMismatch, subscriptionId);
    const subscriptionOwnerGym = ownerGymForSubscription(subscription);

    // A canceled membership stays canceled — a final invoice settling after
    // customer.subscription.deleted must not resurrect access.
    if (subscription.status === "canceled") return ack("Subscription is canceled.", subscriptionOwnerGym);

    // Revenue ledger: the invoice id is the payment's own identity, distinct
    // from event.id — invoice.paid and invoice.payment_succeeded can both
    // fire for the same invoice, so dedupe on the invoice id itself rather
    // than relying on the outer per-event hasPaymentEvent check.
    const invoiceId = typeof object.id === "string" ? object.id : null;
    const amountPaid = typeof object.amount_paid === "number" ? object.amount_paid : 0;
    // The revenue ledger is S&C's own books: money paid to a gym on its own account is never written into it.
    if (source.account === null && invoiceId && amountPaid > 0 && !findRevenueEventByProviderRef("stripe", invoiceId)) {
      createRevenueEvent({
        id: randomUUID(),
        userId: subscription.userId,
        packageId: subscription.packageId ?? null,
        billingOptionId: subscription.billingOptionId ?? null,
        amountCents: amountPaid,
        currency: typeof object.currency === "string" ? object.currency : "eur",
        provider: "stripe",
        providerRef: invoiceId,
        source: "membership_renewal",
        receivedAt: new Date().toISOString(),
        // The subscription's own immutable historical provenance — never a
        // client-supplied value, never recomputed from the current package
        // (see RevenueEventRecord.ownerGym's own comment in lib/db.ts).
        ownerGym: subscription.ownerGym ?? { scope: "unresolved" },
      });
    }

    if (amountPaid > 0) markWorkplacePaid(subscription.userId);

    // A membership held until a pass ends: the free first invoice must not switch it on. The invoice that actually charges (after the pass) does.
    if (subscription.status === "paused" && subscription.activatesAt && amountPaid === 0 && new Date(subscription.activatesAt).getTime() > Date.now()) {
      return ack("Held until the pass ends.", subscriptionOwnerGym);
    }

    const paidPeriodEnd = readInvoicePeriodEnd(object);
    const now = new Date().toISOString();

    // The period only ever rolls forward. An invoice whose covered period
    // doesn't extend past what we already have (replays under a different
    // event id, the duplicate legacy event, out-of-order delivery) still
    // confirms payment — so it can recover past_due — but never resets
    // usage or shortens the period a member is already inside.
    const advancesPeriod =
      paidPeriodEnd !== null &&
      (subscription.currentPeriodEnd === null || paidPeriodEnd > subscription.currentPeriodEnd);

    saveSubscription({
      ...subscription,
      ...(subscription.activatesAt && amountPaid > 0 ? { activatesAt: null, pausedUntil: null, statusBeforePause: null } : {}),
      status: "active",
      currentPeriodEnd: advancesPeriod ? paidPeriodEnd : subscription.currentPeriodEnd,
      sessionsUsedThisPeriod: advancesPeriod ? 0 : subscription.sessionsUsedThisPeriod,
      extraSessionGrants: advancesPeriod ? [] : subscription.extraSessionGrants,
      periodLapsedNotifiedAt: advancesPeriod ? null : subscription.periodLapsedNotifiedAt,
      lastWebhookEventAt: now,
      updatedAt: now,
    });

    return ack(advancesPeriod ? "Billing period rolled." : "Payment confirmed.", subscriptionOwnerGym);
  }

  // ── Booked cancellations ──────────────────────────────────────────────
  // A cancellation made on Stripe takes effect at the end of the paid period. Only that fact is recorded here: status and dates are
  // still driven by the invoice and deleted events. The same event also reports a cancellation being undone.
  if (event.type === "customer.subscription.updated") {
    const subscriptionId = typeof object.id === "string" ? object.id : null;
    const subscription = subscriptionId ? onThisAccount(findSubscriptionByProviderOrderId(subscriptionId)) : undefined;
    if (!subscriptionId || !subscription || subscription.providerSubscriptionId !== subscriptionId) return ack("No matching subscription.");
    const mismatch = evaluateReferenceMismatch(subscription, "stripe");
    if (mismatch) return refuse(subscription, mismatch, subscriptionId);

    const cancelAt = typeof object.cancel_at === "number" ? object.cancel_at : null;
    const cancelling = object.cancel_at_period_end === true || cancelAt !== null;
    const previous = subscription.bookedCancellation?.subscriptionId === subscriptionId ? subscription.bookedCancellation : null;
    const eventAt = event.created ?? Math.floor(Date.now() / 1000);
    const ownerGym = ownerGymForSubscription(subscription);
    if (previous && eventAt < previous.eventAt) return ack("An older change: ignored.", ownerGym);
    if (!cancelling && !previous?.cancelling) return ack("Nothing to record.", ownerGym);

    saveSubscription({
      ...subscription,
      bookedCancellation: { subscriptionId, cancelling, endsAt: cancelAt !== null ? new Date(cancelAt * 1000).toISOString() : null, eventAt },
      updatedAt: new Date().toISOString(),
    });
    return ack(cancelling ? "Cancellation noted." : "Cancellation withdrawn.", ownerGym);
  }

  // ── Subscription lifecycle ────────────────────────────────────────────
  if (event.type === "invoice.payment_failed" || event.type === "customer.subscription.deleted") {
    const subscriptionId =
      event.type === "customer.subscription.deleted"
        ? typeof object.id === "string"
          ? object.id
          : null
        : readInvoiceSubscriptionId(object);

    if (subscriptionId) {
      // Reuses the shared finder: Stripe subscription ids are stored in
      // providerSubscriptionId, which this finder matches on.
      const subscription = onThisAccount(findSubscriptionByProviderOrderId(subscriptionId));
      if (subscription) {
        const statusMismatch = evaluateReferenceMismatch(subscription, "stripe");
        if (statusMismatch) return refuse(subscription, statusMismatch, subscriptionId);
        saveSubscription({
          ...subscription,
          status: event.type === "invoice.payment_failed" ? "past_due" : "canceled",
          lastWebhookEventAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        // Tell the member (off unless COMMS_ENABLED=true; once per Stripe event, so a retry can't send it twice; never blocks the webhook).
        // A subscription that was already canceled or past_due isn't announced again.
        if (event.type === "invoice.payment_failed" && subscription.status !== "past_due") void sendPaymentFailedEmail(subscription.userId, event.id);
        if (event.type === "customer.subscription.deleted" && subscription.status !== "canceled") void sendMembershipEndedEmail(subscription.userId, event.id);
        return ack("Subscription status updated.", ownerGymForSubscription(subscription));
      }
    }
    return ack("No matching subscription.");
  }

  return ack("Event ignored.");
}

// One-off purchases (pass packs and intro memberships) are matched
// primarily by session id (providerOrderId) with the metadata purchase id
// as belt-and-braces.
function findOneOffPurchaseForSession(
  sessionId: string,
  object: Record<string, unknown>
): PurchaseRecord | undefined {
  const byOrder = findPurchaseByProviderOrderId(sessionId);
  if (byOrder) return byOrder;
  const metadataId = readMetadataPurchaseId(object);
  if (metadataId) return findPurchaseById(metadataId);
  return undefined;
}

// Invoice → subscription id across Stripe API versions: older versions put
// it at invoice.subscription; 2025+ versions nest it under
// invoice.parent.subscription_details.subscription.
function readInvoiceSubscriptionId(object: Record<string, unknown>): string | null {
  if (typeof object.subscription === "string") return object.subscription;
  const parent = object.parent;
  if (typeof parent === "object" && parent !== null) {
    const details = (parent as Record<string, unknown>).subscription_details;
    if (typeof details === "object" && details !== null) {
      const sub = (details as Record<string, unknown>).subscription;
      if (typeof sub === "string") return sub;
    }
  }
  return null;
}

// The service period an invoice covers ends at the latest line period end
// (epoch seconds). invoice.period_end is the invoicing window, not the
// covered service period, so it is only a last-resort fallback.
function readInvoicePeriodEnd(object: Record<string, unknown>): string | null {
  let latest = 0;

  const lines = object.lines;
  if (typeof lines === "object" && lines !== null) {
    const data = (lines as Record<string, unknown>).data;
    if (Array.isArray(data)) {
      for (const line of data) {
        if (typeof line !== "object" || line === null) continue;
        const period = (line as Record<string, unknown>).period;
        if (typeof period !== "object" || period === null) continue;
        const end = (period as Record<string, unknown>).end;
        if (typeof end === "number" && end > latest) latest = end;
      }
    }
  }

  if (latest === 0 && typeof object.period_end === "number") latest = object.period_end;

  return latest > 0 ? new Date(latest * 1000).toISOString() : null;
}

function readMetadataPurchaseId(object: Record<string, unknown>): string | null {
  const metadata = object.metadata;
  if (typeof metadata === "object" && metadata !== null) {
    const id = (metadata as Record<string, unknown>).purchase_id;
    if (typeof id === "string" && id.trim()) return id;
  }
  return null;
}
