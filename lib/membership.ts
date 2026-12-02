import { findMembershipCategoryById, findMembershipPackages, findSubscriptionByUserId } from "./db";
import { isPlatformGym } from "./gym-payments";
import { sameGym } from "./gym-scope";
import { isPeriodLapsed } from "./membership-status";

// Whether this member's own gym has anything a member has to hold to book. Booking gating only kicks in once this is true, so a gym
// with nothing set up keeps open booking. S&C: it sells a membership. Any other gym: it sells anything at all (a membership or passes).
// One gym's catalogue never decides this for another gym's members.
export function membershipIsRequired(member: { gymId?: string | null } = {}): boolean {
  const platform = isPlatformGym(member.gymId);
  return findMembershipPackages().some((pkg) => {
    if (!pkg.visible || pkg.deliveryChannel === "app_only") return false;
    if (platform && pkg.packageType !== "membership") return false;
    const category = findMembershipCategoryById(pkg.categoryId);
    if (!category) return false;
    return platform ? isPlatformGym(category.gymId) : sameGym(member, category);
  });
}

export function hasActiveMembership(userId: string): boolean {
  const subscription = findSubscriptionByUserId(userId);
  if (!subscription || subscription.status !== "active") return false;
  return !isPeriodLapsed(subscription);
}
