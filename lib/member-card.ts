// Who gets "Manage my card or cancel": a member with a card subscription on the right Stripe account. An S&C member's is on S&C's own account;
// another gym's member's is on that gym's connected account (lib/gym-stripe.ts). A mismatch is refused. Pay-by-link members manage it with their gym.
import { findGymById, type SubscriptionRecord } from "./db";
import { isPlatformGym } from "./gym-payments";

export function canManageCard(member: { gymId?: string | null }, subscription: SubscriptionRecord | undefined | null): boolean {
  if (!subscription || subscription.provider !== "stripe") return false;
  const account = subscription.providerAccountId ?? null;
  if (isPlatformGym(member.gymId)) {
    if (account) return false;
  } else if (!account || findGymById(member.gymId!)?.stripeConnect?.accountId !== account) return false;
  if (!subscription.providerCustomerId && !subscription.providerSubscriptionId) return false;
  return subscription.status === "active" || subscription.status === "past_due" || subscription.status === "paused";
}
