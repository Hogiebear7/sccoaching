// Who gets "Manage my card or cancel": an S&C member with a card subscription taken by this site's own checkout. Every other gym is paid
// directly (lib/gym-payments.ts), so its members manage that with their gym.
import type { SubscriptionRecord } from "./db";
import { isPlatformGym } from "./gym-payments";

export function canManageCard(member: { gymId?: string | null }, subscription: SubscriptionRecord | undefined | null): boolean {
  if (!subscription || subscription.provider !== "stripe" || !isPlatformGym(member.gymId)) return false;
  if (!subscription.providerCustomerId && !subscription.providerSubscriptionId) return false;
  return subscription.status === "active" || subscription.status === "past_due" || subscription.status === "paused";
}
