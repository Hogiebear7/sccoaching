// A card subscription that has been cancelled but is still running out the time already paid for. Stripe tells us with
// customer.subscription.updated; the membership stays active until customer.subscription.deleted arrives.
import type { SubscriptionRecord } from "./db";

/** Null when nothing is booked. endsAt falls back to the paid-up date. */
export function bookedCancellation(subscription: SubscriptionRecord | undefined | null): { endsAt: string | null } | null {
  const booked = subscription?.bookedCancellation;
  if (!subscription || !booked?.cancelling || subscription.provider !== "stripe") return null;
  if (booked.subscriptionId !== subscription.providerSubscriptionId) return null;
  if (subscription.status !== "active" && subscription.status !== "past_due" && subscription.status !== "paused") return null;
  return { endsAt: booked.endsAt ?? subscription.currentPeriodEnd };
}
