import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  appendIapEvent,
  findMembershipBillingOptionById,
  findMembershipCategoryById,
  findMembershipPackageById,
  findPurchaseByIdempotencyKey,
  findSubscriptionByUserId,
  savePurchase,
  saveSubscription,
  updateSubscription,
  type MoneyRecordOwnerGym,
  type PurchaseRecord,
  type SubscriptionRecord,
} from "@/lib/db";
import { activeBillingProvider, createCatalogCheckout, isPendingCheckoutStale } from "@/lib/billing";
import { PAY_AT_GYM_MESSAGE, paysThroughPlatformCheckout } from "@/lib/gym-payments";
import { catalogScopesMatch, isGlobalCatalogPackage, ownerGymForCatalogPackage } from "@/lib/gym-scope";
import { ENTITLEMENT_CONFLICT_MEMBER_MESSAGE, evaluateEntitlementConflict, packageScopeResolver, scopeOfPackage } from "@/lib/iap/entitlement-conflict";
import { gymCheckoutAccount, stripeConnectEnabled } from "@/lib/gym-stripe";
import { packageRefusal } from "@/lib/limited-offer";
import { passHoldFor } from "@/lib/membership-start";
import { isPeriodLapsed } from "@/lib/membership-status";
import { cleanPaymentLink } from "@/lib/payment-link";
import { isPurchaseCheckoutReusable } from "@/lib/payments";
import { inTenant } from "@/lib/tenant-context";
import { resolveTenantRequest } from "@/lib/tenant-request";
import { noteFirstPaymentDate, workplacePurchaseRule } from "@/lib/workplace";

// Catalog checkout: the member picked a billing option (a price) under a
// package (the entitlement). Recurring → subscription checkout that the
// webhook activates into a package-backed SubscriptionRecord. One-time →
// a pass-pack PurchaseRecord that the webhook credits by package. Entitlement
// always comes from the package, never from the price.
export async function POST(request: NextRequest) {
  // The member's tenant is derived from the authenticated account, never from the request body.
  const tenant = resolveTenantRequest(request, { unauthenticatedMessage: "You must be signed in to check out." });
  if (!tenant.ok) return tenant.response;
  const { user, ctx } = tenant;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }

  const { billingOptionId } = (body ?? {}) as Record<string, unknown>;
  if (typeof billingOptionId !== "string" || !billingOptionId.trim()) {
    return NextResponse.json(
      { success: false, message: "A billing option is required." },
      { status: 400 }
    );
  }

  const option = findMembershipBillingOptionById(billingOptionId.trim());
  const pkg = option ? findMembershipPackageById(option.packageId) : undefined;

  // Ownership: option -> package -> category -> gymId. An ordinary package
  // must belong to the member's own gym; a package whose category can't be
  // resolved fails closed. deliveryChannel === "app_only" is the sole
  // global exception (the one platform-wide App Subscription product) —
  // see lib/gym-scope.ts. Folded into the same not-found response as a
  // missing/hidden option so a cross-gym option's existence isn't revealed,
  // and it runs before any subscription/purchase is saved.
  const category = pkg ? findMembershipCategoryById(pkg.categoryId) : undefined;
  const ownedByMemberGym = !!pkg && (isGlobalCatalogPackage(pkg) || (!!category && inTenant(ctx, category)));

  if (!option || !pkg || !option.visible || !pkg.visible || !ownedByMemberGym) {
    return NextResponse.json(
      { success: false, message: "This option is not available." },
      { status: 404 }
    );
  }

  // The App-only digital plan is sold ONLY through Google Play and the App Store (owner decision D3, 2026-10-15): there is no
  // website purchase flow for it, so a web checkout for it is refused whatever its visibility. This is the server-side wall;
  // hiding the option in the page is not what enforces it.
  if (scopeOfPackage(pkg) === "app_subscription") {
    appendIapEvent({ type: "staff_write_rejected", userId: user.id, actor: "user", detail: { code: "app_plan_not_assignable", source: "web_checkout_app_only" } });
    return NextResponse.json({ success: false, code: "app_plan_not_assignable", message: ENTITLEMENT_CONFLICT_MEMBER_MESSAGE.app_plan_not_assignable }, { status: 409 });
  }

  // Workplace gyms (lib/workplace.ts): confirmed details, only the prices for the member's own answer, and an induction booked first.
  const workplace = workplacePurchaseRule(user, option);
  if (!workplace.ok) {
    return NextResponse.json({ success: false, code: workplace.code, message: workplace.message }, { status: workplace.status });
  }

  // Same resolution that just authorized this checkout, persisted onto the
  // money record it produces — see lib/gym-scope.ts's MoneyRecordOwnerGym
  // builders. ownedByMemberGym above already guarantees this resolves to a
  // real gym or the global exception, never "unresolved", for a purchase
  // that actually gets created below.
  const ownerGym = ownerGymForCatalogPackage(pkg, category);

  // Owner rule: money from another gym's members never enters S&C's Stripe (lib/gym-payments.ts). With automatic payments switched on
  // (lib/gym-stripe.ts) that gym's payment is made ON ITS OWN Stripe account and the rest of this route carries on, naming that account in
  // every call and record. Otherwise it is paid on its own payment link, nothing is recorded here, and its staff record it afterwards.
  const platformMoney = paysThroughPlatformCheckout(user.gymId, ownerGym);
  const gymAccount = !platformMoney && stripeConnectEnabled() && ownerGym.scope === "gym" && ownerGym.gymId === user.gymId ? gymCheckoutAccount(user.gymId) : null;
  if (workplace.needsInduction && !gymAccount && !platformMoney) {
    return NextResponse.json({ success: false, code: "pay_at_gym", message: PAY_AT_GYM_MESSAGE }, { status: 409 });
  }
  if (!platformMoney && !gymAccount) {
    const refusal = packageRefusal(pkg, user.id);
    if (refusal) {
      return NextResponse.json({ success: false, message: refusal }, { status: 409 });
    }
    const current = findSubscriptionByUserId(user.id);
    if (option.billingType === "recurring" && current?.billingOptionId === option.id && current.status === "active" && !isPeriodLapsed(current)) {
      return NextResponse.json({ success: false, message: "You're already on this membership — nothing to do." }, { status: 409 });
    }
    // With automatic payments on, links are no longer used: a gym that hasn't finished connecting is paid at the gym.
    const link = cleanPaymentLink(stripeConnectEnabled() ? null : option.paymentLinkUrl);
    if (!link.ok || !link.value) {
      return NextResponse.json({ success: false, code: "pay_at_gym", message: PAY_AT_GYM_MESSAGE }, { status: 409 });
    }
    return NextResponse.json({ success: true, external: true, checkoutUrl: link.value, message: "Opening your gym's payment page." }, { status: 200 });
  }

  if (activeBillingProvider() !== "stripe") {
    return NextResponse.json(
      {
        success: false,
        message: "Online payment isn't set up yet. Ask staff about joining at the club.",
      },
      { status: 503 }
    );
  }

  const now = new Date().toISOString();

  // ── One-time: a class pass / top-up purchase ─────────────────────────
  if (option.billingType === "one_time") {
    // A trial pass: once per member, and only before any membership. Refused here as well as hidden in the catalogue.
    const refusal = packageRefusal(pkg, user.id);
    if (refusal) {
      return NextResponse.json({ success: false, message: refusal }, { status: 409 });
    }
    const key = `${user.id}:catalog:${option.id}`;
    const existing = findPurchaseByIdempotencyKey(key);
    if (existing && existing.userId === user.id && (existing.providerAccountId ?? null) === gymAccount && isPurchaseCheckoutReusable(existing)) {
      return NextResponse.json(
        { success: true, checkoutUrl: existing.checkoutUrl, message: "Resuming your existing checkout." },
        { status: 200 }
      );
    }

    const purchase: PurchaseRecord = {
      id: randomUUID(),
      userId: user.id,
      kind: "pass_pack",
      // productId is the PACKAGE — the webhook credits its session count.
      productId: pkg.id,
      description: `${pkg.name} — ${option.name}`,
      amountCents: option.amountCents,
      status: "pending",
      provider: "stripe",
      providerAccountId: gymAccount,
      providerOrderId: null,
      providerPaymentRef: null,
      checkoutUrl: null,
      idempotencyKey: existing ? `${key}:${Date.now()}` : key,
      ownerGym,
      createdAt: now,
      updatedAt: now,
    };
    savePurchase(purchase);

    const checkout = await createCatalogCheckout({
      member: { id: user.id, email: user.email },
      option,
      productName: `${pkg.name} (${option.name})`,
      reference: purchase.id,
      stripeAccount: gymAccount,
    });

    if (checkout.error || !checkout.sessionId) {
      savePurchase({ ...purchase, status: "failed", updatedAt: new Date().toISOString() });
      return NextResponse.json(
        { success: false, message: "Could not start checkout. Please try again." },
        { status: 502 }
      );
    }

    savePurchase({
      ...purchase,
      providerOrderId: checkout.sessionId,
      checkoutUrl: checkout.checkoutUrl,
      updatedAt: new Date().toISOString(),
    });

    return NextResponse.json(
      { success: true, checkoutUrl: checkout.checkoutUrl, message: "Redirecting you to checkout." },
      { status: 200 }
    );
  }

  // ── Recurring: a membership subscription ─────────────────────────────
  const existingSubscription = findSubscriptionByUserId(user.id);
  const hasActiveMembership =
    existingSubscription?.status === "active" &&
    !isPeriodLapsed({ status: existingSubscription.status, currentPeriodEnd: existingSubscription.currentPeriodEnd });

  // Re-buying the exact option you're actively on → nothing to do.
  if (hasActiveMembership && existingSubscription!.billingOptionId === option.id) {
    return NextResponse.json(
      { success: false, message: "You're already on this membership — nothing to do." },
      { status: 409 }
    );
  }

  // ── SWITCH: the member is actively subscribed and picked a DIFFERENT
  // option. Stage it as a pending change WITHOUT touching the active fields,
  // so their current membership and access stay intact until (and unless) the
  // new payment confirms. On confirmation the webhook promotes the pending
  // change and cancels the previous subscription — no duplicate active
  // subscription, no double billing, no proration for the current period.
  if (hasActiveMembership) {
    const sub = existingSubscription!;

    // Duplicate-click / retry: a fresh switch to this same option is already
    // in flight — don't start a second Stripe checkout for it.
    if (
      sub.pendingBillingOptionId === option.id &&
      sub.pendingSetupOrderId &&
      sub.pendingStartedAt &&
      !isPendingCheckoutStale(sub.pendingStartedAt)
    ) {
      return NextResponse.json(
        { success: false, message: "A switch to this option is already in progress. Complete or wait a few minutes." },
        { status: 409 }
      );
    }

    // Cross-scope guard: an ordinary web/Stripe switch must stay within the
    // member's CURRENT ownership scope. Gym-owned membership and the
    // platform-global App Subscription (deliveryChannel: "app_only", see
    // lib/gym-scope.ts) are two structurally different products, not points
    // on one price ladder — App Subscription is sold only through the mobile
    // IAP flow (app/api/mobile/billing/google-play/verify/route.ts), never
    // through this generic catalog checkout. Scope is resolved from the
    // subscription's CURRENT packageId — what the member is switching FROM
    // right now — never from the immutable SubscriptionRecord.ownerGym field:
    // ownerGym freezes ORIGINAL enrollment scope forever by design (see its
    // own "KNOWN OPEN QUESTION" comment in lib/db.ts) and this guard neither
    // reads nor writes it. A current package/category that no longer
    // resolves (deleted/legacy row) is treated as unresolved and fails
    // closed, exactly like an unresolved target — see catalogScopesMatch.
    const currentPackage = sub.packageId ? findMembershipPackageById(sub.packageId) : undefined;
    const currentCategory = currentPackage ? findMembershipCategoryById(currentPackage.categoryId) : undefined;
    const currentScope: MoneyRecordOwnerGym = currentPackage
      ? ownerGymForCatalogPackage(currentPackage, currentCategory)
      : { scope: "unresolved" };

    if (!catalogScopesMatch(currentScope, ownerGym)) {
      return NextResponse.json(
        { success: false, message: "This option is not available." },
        { status: 404 }
      );
    }

    const startedAt = new Date().toISOString();
    // Stage the switch — active fields (packageId/billingOptionId/status/
    // providerSubscriptionId/currentPeriodEnd) are untouched.
    saveSubscription({
      ...sub,
      pendingPackageId: pkg.id,
      pendingBillingOptionId: option.id,
      pendingSetupOrderId: null,
      pendingStartedAt: startedAt,
      updatedAt: startedAt,
    });

    const switchCheckout = await createCatalogCheckout({
      member: { id: user.id, email: user.email },
      option,
      productName: `${pkg.name} — ${option.name}`,
      reference: `${user.id}:switch:${option.id}:${Date.now()}`,
      stripeAccount: gymAccount,
    });

    if (switchCheckout.error || !switchCheckout.sessionId) {
      // Roll the staged switch back so the member is left cleanly on their
      // current membership, exactly as before they clicked.
      // The Stripe call above took a while: undo only OUR staged switch, on the row as it is NOW (a webhook may have promoted or changed it meanwhile).
      updateSubscription(user.id, (current) =>
        current.pendingStartedAt === startedAt
          ? { pendingPackageId: null, pendingBillingOptionId: null, pendingSetupOrderId: null, pendingStartedAt: null, updatedAt: new Date().toISOString() }
          : null
      );
      return NextResponse.json(
        { success: false, message: `Could not start checkout: ${switchCheckout.error ?? "unknown error"}` },
        { status: 502 }
      );
    }

    // Attach the session id so the webhook can find and promote this switch.
    updateSubscription(user.id, (current) =>
      current.pendingStartedAt === startedAt
        ? { pendingSetupOrderId: switchCheckout.sessionId, updatedAt: new Date().toISOString() }
        : null
    );

    return NextResponse.json(
      { success: true, checkoutUrl: switchCheckout.checkoutUrl, message: "Redirecting you to checkout to switch." },
      { status: 200 }
    );
  }

  // ── FRESH JOIN / RENEW ──
  // The branch below writes a fresh "pending" row over whatever the member has. The app-only plan can no longer reach here
  // (refused above); this stays as defence in depth against it ever being written as a gym row.
  const freshJoinConflict = evaluateEntitlementConflict(
    existingSubscription,
    { kind: "staff_write", scope: scopeOfPackage(pkg), entitling: true },
    packageScopeResolver
  );
  if (freshJoinConflict) {
    appendIapEvent({ type: "staff_write_rejected", userId: user.id, actor: "user", detail: { code: freshJoinConflict.code, source: "web_checkout" } });
    return NextResponse.json({ success: false, code: freshJoinConflict.code, message: ENTITLEMENT_CONFLICT_MEMBER_MESSAGE[freshJoinConflict.code] }, { status: 409 });
  }

  // No active membership to protect from here on. Existing flow.
  // Don't stack a duplicate checkout while a fresh one for this exact option
  // is still in progress.
  if (
    existingSubscription?.status === "pending" &&
    existingSubscription.billingOptionId === option.id &&
    !isPendingCheckoutStale(existingSubscription.updatedAt)
  ) {
    return NextResponse.json(
      {
        success: false,
        message: "A checkout for this option is already in progress. Complete or wait a few minutes.",
      },
      { status: 409 }
    );
  }

  // Someone with a New Year pass still running joins with the first payment delayed to the day the pass ends, and the membership inactive until then. A pass that has not
  // started yet cannot be joined over (its end date is not known). Workplace gyms keep their own delayed first payment.
  const passHold = option.billingType === "recurring" && !workplace.firstPaymentAt && pkg.deliveryChannel !== "app_only" ? passHoldFor(user.id) : ({ ok: true, until: null } as const);
  if (!passHold.ok) return NextResponse.json({ success: false, message: passHold.message }, { status: 409 });

  const pendingBase: SubscriptionRecord = {
    userId: user.id,
    activatesAt: passHold.until ? passHold.until.toISOString() : null,
    packageId: pkg.id,
    billingOptionId: option.id,
    status: "pending",
    pausedUntil: null,
    statusBeforePause: null,
    provider: "stripe",
    providerCustomerId: existingSubscription?.providerCustomerId ?? null,
    providerSubscriptionId: existingSubscription?.providerSubscriptionId ?? null,
    // The account those two ids are on (the OLD one, until the webhook confirms the new payment and its account).
    providerAccountId: existingSubscription?.providerAccountId ?? null,
    providerSetupOrderId: null,
    currentPeriodEnd: null,
    lastWebhookEventAt: null,
    // A pending checkout isn't payment confirmation, so usage carries over
    // until the webhook starts a fresh period.
    sessionsUsedThisPeriod: existingSubscription?.sessionsUsedThisPeriod ?? 0,
    extraSessionGrants: existingSubscription?.extraSessionGrants ?? [],
    periodLapsedNotifiedAt: existingSubscription?.periodLapsedNotifiedAt ?? null,
    // Immutable historical provenance (SubscriptionRecord.ownerGym): if this
    // user already has a row (even lapsed/canceled — re-subscribing to the
    // same catalog doesn't relocate their original enrollment), its ownerGym
    // wins exactly as stored, falling back to explicit "unresolved" (never
    // silently recomputed) for a row that predates this field. Fresh
    // ownership — the SAME resolution already computed above for this
    // checkout's own PurchaseRecord — is only ever stamped the first time
    // this user gets a subscription row at all.
    ownerGym: existingSubscription ? existingSubscription.ownerGym ?? { scope: "unresolved" } : ownerGym,
    createdAt: existingSubscription?.createdAt ?? now,
    updatedAt: now,
  };
  saveSubscription(pendingBase);

  const checkout = await createCatalogCheckout({
    member: { id: user.id, email: user.email },
    option,
    productName: `${pkg.name} — ${option.name}`,
    reference: `${user.id}:${option.id}:${Date.now()}`,
    stripeAccount: gymAccount,
    trialEnd: workplace.firstPaymentAt ? Math.floor(workplace.firstPaymentAt.getTime() / 1000) : passHold.until ? Math.floor(passHold.until.getTime() / 1000) : null,
  });

  if (checkout.error || !checkout.sessionId) {
    return NextResponse.json(
      { success: false, message: `Could not start checkout: ${checkout.error ?? "unknown error"}` },
      { status: 502 }
    );
  }
  if (workplace.needsInduction) noteFirstPaymentDate(user.id, workplace.firstPaymentAt);

  // The webhook finds this subscription by its setup-order (session) id.
  // Only the setup-order id is added, to the row as it is NOW (the Stripe call took a while).
  updateSubscription(user.id, () => ({ providerSetupOrderId: checkout.sessionId, updatedAt: new Date().toISOString() }));

  return NextResponse.json(
    { success: true, checkoutUrl: checkout.checkoutUrl, message: "Redirecting you to checkout." },
    { status: 200 }
  );
}
