// Whose money is it? (Owner rule, 2026-12-02: money from another gym's members must never enter S&C's own Stripe account.)
//
// This site has ONE built-in card checkout and it runs on S&C's own Stripe account, so it may only ever take money for S&C's own gym.
// Every other gym is paid DIRECTLY: it puts its own payment link (Stripe, Revolut, SumUp and so on) on a price, the member pays on that page,
// and the gym's staff record the payment. S&C never receives, holds or passes on that money.
//
// (Separate and intended: a gym paying S&C for the platform and AI top-ups, lib/tenant-subscription.ts, and S&C's App Subscription sold in the app stores.)
import { findGymById, type MoneyRecordOwnerGym } from "./db";
import { PRIMARY_GYM_SLUG } from "./primary-gym";

/** S&C's own gym: no gym id (the long-standing convention), or the gym record carrying S&C's slug. */
export function isPlatformGym(gymId: string | null | undefined): boolean {
  return !gymId || findGymById(gymId)?.slug === PRIMARY_GYM_SLUG;
}

/** True only when S&C's own checkout may take this payment: an S&C member buying an S&C package. Anything unproven is refused. */
export function paysThroughPlatformCheckout(memberGymId: string | null | undefined, owner: MoneyRecordOwnerGym): boolean {
  return owner.scope === "gym" && isPlatformGym(owner.gymId) && isPlatformGym(memberGymId);
}

export const PAY_AT_GYM_MESSAGE = "Your gym takes payments itself. Ask your gym how to pay for this.";
