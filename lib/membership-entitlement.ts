import {
  findDigitalEntitlementsByUserId,
  findGymById,
  findMembershipBillingOptionById,
  findMembershipPackageById,
  findSubscriptionByUserId,
  findUserById,
  type BillingInterval,
  type DigitalEntitlementRecord,
  type MembershipBillingOptionRecord,
  type MembershipPackageRecord,
  type MembershipPlanRecord,
  type SubscriptionRecord,
} from "./db";
import { liveDigitalEntitlements } from "./digital-entitlement";
import type { MemberAccess } from "./member-access";
import { hasOwnerAccess } from "./permissions";

// Single resolver for "what is this subscription entitled to?".
//
// The entitlement engine (allowance math, booking consumption, waitlist
// eligibility, webhook renewal, member/staff views) is deep and tested and
// reads a MembershipPlanRecord-shaped object. Rather than teach every
// call-site about the catalog, we return that same shape here — derived from
// the catalog PACKAGE the subscription is backed by. Downstream code never
// changes.

// A catalog billing option's cadence collapses onto the app's BillingInterval.
export function billingIntervalFromOption(
  option: Pick<MembershipBillingOptionRecord, "intervalUnit" | "intervalCount"> | undefined
): BillingInterval {
  if (!option || option.intervalUnit === null) return "monthly";
  if (option.intervalUnit === "year") return "annual";
  if (option.intervalUnit === "month" && option.intervalCount === 3) return "quarterly";
  return "monthly";
}

// Builds the plan-shaped entitlement for a catalog package. Exported so the
// checkout/webhook paths derive the same view without a subscription record.
export function planShapeForPackage(
  pkg: MembershipPackageRecord,
  option?: MembershipBillingOptionRecord
): MembershipPlanRecord {
  return {
    id: pkg.id,
    name: pkg.name,
    description: pkg.shortDescription,
    priceCents: option?.amountCents ?? 0,
    billingInterval: billingIntervalFromOption(option),
    // Entitlement lives on the package: unlimited → no cap; otherwise the
    // package's session count is the allowance.
    monthlySessionAllowance:
      pkg.sessionAllowanceType === "unlimited" ? null : pkg.sessionAllowanceCount ?? 0,
    allowedCategories: pkg.eligibleClassTypes,
    isActive: pkg.visible,
    createdAt: pkg.createdAt,
    updatedAt: pkg.updatedAt,
  };
}

// Resolves a subscription to its entitlement view. Returns undefined when the
// subscription isn't backed by a (still-present) catalog package.
export function resolveSubscriptionEntitlement(
  subscription: SubscriptionRecord | undefined | null
): MembershipPlanRecord | undefined {
  if (!subscription?.packageId) return undefined;

  const pkg = findMembershipPackageById(subscription.packageId);
  if (!pkg) return undefined;

  const option = subscription.billingOptionId
    ? findMembershipBillingOptionById(subscription.billingOptionId)
    : undefined;
  return planShapeForPackage(pkg, option);
}

// The two access facts for one member (see lib/member-access.ts for what each unlocks).
//
//   gymMembership: a catalog package that is NOT the app-only package, with status active or past_due. Derived from the
//     subscription row, never a stored flag, so it cannot drift out of sync with the real subscription state.
//   digital:       any live DigitalEntitlementRecord (lib/digital-entitlement.ts): a verified store subscription inside its
//     paid period, or a complimentary staff grant. By default a gym Membership contributes NOTHING to this (owner decision D1).
//     OWNER DECISION 2026-11-08: when GYM_MEMBERSHIP_INCLUDES_APP is "true", a live gym Membership ALSO gives digital access
//     (see gymBundleEnabled below). Nothing is stored for it: it is worked out from the subscription row on every request, so it
//     ends with the Membership, and turning the setting off puts everything back to D1 with no data to undo.
//
// Legacy rows: before the digital entitlement store existed, a complimentary App Subscription was a SubscriptionRecord on the
// app-only package with provider "none". Those rows keep granting digital access (they are the staff comps the owner already
// gave), read through legacyManualDigitalGrant below, until they are converted. A legacy row billed through Google Play is NOT
// honoured: in-app purchases were never switched on in any deployment, so no such row can be a real, paid subscription.
function legacyManualDigitalGrant(subscription: SubscriptionRecord | undefined | null, nowMs: number): boolean {
  if (!subscription?.packageId || subscription.provider !== "none") return false;
  if (subscription.status !== "active" && subscription.status !== "past_due") return false;
  const pkg = findMembershipPackageById(subscription.packageId);
  if (pkg?.deliveryChannel !== "app_only") return false;
  return !subscription.currentPeriodEnd || new Date(subscription.currentPeriodEnd).getTime() > nowMs;
}

function hasGymMembershipRow(subscription: SubscriptionRecord | undefined | null): boolean {
  if (!subscription?.packageId) return false;
  if (subscription.status !== "active" && subscription.status !== "past_due") return false;
  const pkg = findMembershipPackageById(subscription.packageId);
  return !!pkg && pkg.deliveryChannel !== "app_only";
}

// The one switch for "a gym Membership includes the App Subscription features". Exactly "true" turns it on; anything else, including
// unset, is off (D1). It exists so the owner can undo the bundle at once, without a code change, if a store objects to it.
export function gymBundleEnabled(): boolean {
  return process.env.GYM_MEMBERSHIP_INCLUDES_APP?.trim() === "true";
}

/** A workplace gym whose company pays for everyone registered to have the full app (set by the platform operator on the Tenants page). */
export function gymCoversApp(gymId: string | null | undefined): boolean {
  if (!gymId) return false;
  const gym = findGymById(gymId);
  return gym?.workplaceAllowed === true && gym.fullAppForAll === true;
}

function companyCovers(userId: string): boolean {
  const user = findUserById(userId);
  return !!user && !user.archivedAt && user.role === "member" && gymCoversApp(user.gymId);
}

/** True when this member's digital access comes from a live gym Membership (the bundle is on). Used to pick their AI budget and to
 * stop a store purchase they do not need. Not true for a member who also holds a store plan or staff grant: those are checked first. */
export function digitalIncludedWithGym(userId: string): boolean {
  return companyCovers(userId) || (gymBundleEnabled() && hasGymMembershipRow(findSubscriptionByUserId(userId)));
}

export function computeMemberAccess(
  subscription: SubscriptionRecord | undefined | null,
  entitlements: readonly DigitalEntitlementRecord[],
  nowMs: number = Date.now()
): MemberAccess {
  return {
    gymMembership: hasGymMembershipRow(subscription),
    digital:
      liveDigitalEntitlements(entitlements, nowMs).length > 0 ||
      legacyManualDigitalGrant(subscription, nowMs) ||
      (gymBundleEnabled() && hasGymMembershipRow(subscription)),
  };
}

// The shape every /api/mobile/* route and gated web route actually wants (they have a userId, not records in hand).
// Admin managers and the platform operator hold everything without a plan (lib/permissions.ts hasOwnerAccess).
export function resolveMemberAccessForUser(userId: string, nowMs: number = Date.now()): MemberAccess {
  const user = findUserById(userId);
  if (user && !user.archivedAt && hasOwnerAccess(user.role)) return { gymMembership: true, digital: true };
  const access = computeMemberAccess(findSubscriptionByUserId(userId), findDigitalEntitlementsByUserId(userId), nowMs);
  return companyCovers(userId) ? { ...access, digital: true } : access;
}
