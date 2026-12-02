import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  appendIapEvent,
  findMembershipCategoryById,
  findMembershipPackageById,
  findSubscriptionByUserId,
  saveSubscription,
  type SubscriptionRecord,
  type SubscriptionStatus,
} from "@/lib/db";
import { ownerGymForCatalogPackage, sameGym, staffAuthorizedForCatalogPackage } from "@/lib/gym-scope";
import { evaluateEntitlementConflict, packageScopeResolver, scopeOfPackage } from "@/lib/iap/entitlement-conflict";
import { can } from "@/lib/permissions";
import { loadTenantUser, resolveTenantRequest } from "@/lib/tenant-request";
import { cancelProviderSubscription } from "@/lib/billing";
import { recordStaffAction } from "@/lib/staff-actions";

const STATUS_VALUES: SubscriptionStatus[] = [
  "inactive",
  "pending",
  "active",
  "past_due",
  "canceled",
];

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ userId: string }> }
) {
  const tenant = resolveTenantRequest(request, { unauthenticatedMessage: "You must be signed in to manage memberships." });
  if (!tenant.ok) return tenant.response;
  const { user: staffUser, ctx } = tenant;

  if (!can(staffUser.role, "members.billing")) {
    return NextResponse.json(
      { success: false, message: "Only staff can manage memberships." },
      { status: 403 }
    );
  }

  const { userId } = await params;
  const member = loadTenantUser(ctx, userId);

  if (!member || !sameGym(staffUser, member)) {
    return NextResponse.json(
      { success: false, message: "Member not found." },
      { status: 404 }
    );
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, message: "Invalid JSON body." },
      { status: 400 }
    );
  }

  const { status, packageId } = (body ?? {}) as Record<string, unknown>;

  if (typeof status !== "string" || !STATUS_VALUES.includes(status as SubscriptionStatus)) {
    return NextResponse.json(
      { success: false, message: "A valid status is required." },
      { status: 400 }
    );
  }

  const existingSubscription = findSubscriptionByUserId(member.id);
  const resolvedPackageId =
    typeof packageId === "string" && packageId.trim()
      ? packageId.trim()
      : existingSubscription?.packageId ?? null;

  // The package is authorized against the GRANTING staff member's gym (not
  // the target member's): package -> category -> gymId. A package whose
  // category can't be resolved fails closed; deliveryChannel === "app_only"
  // is the sole global exception (see lib/gym-scope.ts). Folded into the
  // same not-found response as a genuinely missing package, and it runs
  // before the provider cancel and saveSubscription below.
  const resolvedPackage = resolvedPackageId ? findMembershipPackageById(resolvedPackageId) : undefined;
  const resolvedCategory = resolvedPackage ? findMembershipCategoryById(resolvedPackage.categoryId) : undefined;
  if (
    resolvedPackageId &&
    (!resolvedPackage || !staffAuthorizedForCatalogPackage(staffUser, resolvedPackage, resolvedCategory))
  ) {
    return NextResponse.json(
      { success: false, message: "This package does not exist." },
      { status: 404 }
    );
  }

  if (!resolvedPackageId) {
    return NextResponse.json(
      { success: false, message: "A package is required to set a membership status." },
      { status: 400 }
    );
  }

  // A raw override still may not silently replace a live entitlement of the other kind or a live
  // Google Play subscription (see lib/iap/entitlement-conflict.ts). Only a status that grants access
  // now counts as entitling; setting inactive/pending/canceled is allowed over a live manual
  // entitlement, but never over a live Google Play one, which only Google can end.
  const conflict = evaluateEntitlementConflict(
    existingSubscription,
    { kind: "staff_write", scope: scopeOfPackage(resolvedPackage), entitling: status === "active" || status === "past_due" },
    packageScopeResolver
  );
  if (conflict) {
    appendIapEvent({ type: "staff_write_rejected", userId: member.id, actor: "staff", detail: { code: conflict.code, source: "staff_subscription_override" } });
    return NextResponse.json({ success: false, code: conflict.code, message: conflict.message }, { status: 409 });
  }

  const now = new Date().toISOString();

  // A manual staff override always records provider: "none" — it's separate
  // from the Revolut-backed flow (cash payment, comp membership, correcting
  // a stuck state, etc). It does not touch any in-flight Revolut order.
  //
  // But if the member currently has a LIVE Stripe subscription, walking away
  // from it locally without also cancelling it at the provider would leave
  // Stripe billing them indefinitely with nothing surfacing the mismatch —
  // so cancel it first. Best-effort: a provider failure is reported back to
  // staff rather than silently swallowed, but doesn't block the local status
  // change (the override may be exactly what's needed to correct a stuck
  // state).
  let providerCancelWarning: string | null = null;

  if (existingSubscription?.provider === "stripe" && existingSubscription.providerSubscriptionId) {
    const result = await cancelProviderSubscription({
      provider: "stripe",
      providerSubscriptionId: existingSubscription.providerSubscriptionId,
      stripeAccount: existingSubscription.providerAccountId ?? null,
    });

    if (!result.ok) {
      providerCancelWarning = `Membership status updated, but the live Stripe subscription could not be cancelled automatically (${result.message ?? "unknown error"}). Cancel it manually in the Stripe dashboard.`;
    }
  }

  // The provider call above can take a while. Re-read the row NOW and re-run the entitlement check against it, so a webhook or another request that changed it
  // meanwhile is neither overwritten nor bypassed; everything below is built from the fresh row.
  const current = findSubscriptionByUserId(member.id);
  const conflictNow = evaluateEntitlementConflict(
    current,
    { kind: "staff_write", scope: scopeOfPackage(resolvedPackage), entitling: status === "active" || status === "past_due" },
    packageScopeResolver
  );
  if (conflictNow) {
    appendIapEvent({ type: "staff_write_rejected", userId: member.id, actor: "staff", detail: { code: conflictNow.code, source: "staff_subscription_override" } });
    return NextResponse.json(
      {
        success: false,
        code: conflictNow.code,
        message: providerCancelWarning ? `${conflictNow.message} ${providerCancelWarning}` : conflictNow.message,
      },
      { status: 409 }
    );
  }

  // Switching into "active" (or onto a different package) starts a fresh
  // billing period as far as this app is concerned, so the session count
  // resets. Re-saving an already-active subscription on the same package
  // doesn't touch usage.
  const isEnteringFreshActivePeriod =
    status === "active" &&
    (current?.status !== "active" || current?.packageId !== resolvedPackageId);

  const subscription: SubscriptionRecord = {
    userId: member.id,
    packageId: resolvedPackageId,
    billingOptionId: current?.billingOptionId ?? null,
    status: status as SubscriptionStatus,
    pausedUntil: null,
    statusBeforePause: null,
    provider: "none",
    providerCustomerId: current?.providerCustomerId ?? null,
    // A manual override over an ended Google Play row must not keep the old Play purchase token or paid period.
    providerSubscriptionId: current?.provider === "google_play" ? null : current?.providerSubscriptionId ?? null,
    providerSetupOrderId: current?.providerSetupOrderId ?? null,
    currentPeriodEnd: current?.provider === "google_play" ? null : current?.currentPeriodEnd ?? null,
    lastWebhookEventAt: current?.lastWebhookEventAt ?? null,
    sessionsUsedThisPeriod: isEnteringFreshActivePeriod
      ? 0
      : current?.sessionsUsedThisPeriod ?? 0,
    extraSessionGrants: isEnteringFreshActivePeriod
      ? []
      : current?.extraSessionGrants ?? [],
    periodLapsedNotifiedAt: isEnteringFreshActivePeriod
      ? null
      : current?.periodLapsedNotifiedAt ?? null,
    // Immutable historical provenance: if this member already has a row, its
    // ownerGym wins exactly as stored — falling back to explicit
    // "unresolved" (never silently recomputed) for a row that predates this
    // field — even across a package/tier CHANGE (see
    // SubscriptionRecord.ownerGym's own "known open question" comment in
    // lib/db.ts). Fresh ownership (from the same already-authorized
    // package/category above) is only ever stamped the first time this
    // member gets a subscription row at all.
    ownerGym: current
      ? current.ownerGym ?? { scope: "unresolved" }
      : resolvedPackage
        ? ownerGymForCatalogPackage(resolvedPackage, resolvedCategory)
        : undefined,
    createdAt: current?.createdAt ?? now,
    updatedAt: now,
  };

  saveSubscription(subscription);
  recordStaffAction(staffUser, member, "membership_status_set", { status: subscription.status });

  return NextResponse.json(
    { success: true, message: providerCancelWarning ?? "Membership status updated.", warning: providerCancelWarning },
    { status: 200 }
  );
}
