// "What pays for this booking?" in one place, so booking, the waitlist, staff booking and the timetable can never disagree.
//
//   pass  one of the member's bought passes, which only books the class types ticked on the package it came from
//   plan  their membership (counted against its allowance)
//   open  nothing is needed (their gym sells nothing yet)
//
// A pass is enough on its own: no membership needed. A member with a membership uses a pass only when the membership can't take this class
// (a class type it doesn't include, or its allowance used up).
import { findSubscriptionByUserId } from "./db";
import { hasActiveMembership, membershipIsRequired } from "./membership";
import { resolveSubscriptionEntitlement } from "./membership-entitlement";
import { purchasedPassBalance } from "./payments";
import { isClassEligibleForPlan, remainingSessions } from "./scheduling-status";

export type BookingCover =
  | { ok: true; source: "pass" | "plan" | "open" }
  | { ok: false; reason: "no_membership" | "pass_other_classes" }
  | { ok: false; reason: "not_in_plan" | "no_sessions"; planName: string };

export type BookingDenied = Extract<BookingCover, { ok: false }>;

export function bookingCover(member: { id: string; gymId?: string | null }, classType: string, { countSessions = true }: { countSessions?: boolean } = {}): BookingCover {
  const subscription = findSubscriptionByUserId(member.id);
  const plan = resolveSubscriptionEntitlement(subscription);
  const hasPassForClass = () => purchasedPassBalance(member.id, new Date(), classType) > 0;

  if (membershipIsRequired(member) && !hasActiveMembership(member.id)) {
    if (hasPassForClass()) return { ok: true, source: "pass" };
    return { ok: false, reason: purchasedPassBalance(member.id) > 0 ? "pass_other_classes" : "no_membership" };
  }

  if (!subscription || !plan) return { ok: true, source: "open" };

  if (!isClassEligibleForPlan(classType, plan)) {
    return hasPassForClass() ? { ok: true, source: "pass" } : { ok: false, reason: "not_in_plan", planName: plan.name };
  }
  if (countSessions) {
    const remaining = remainingSessions(plan, subscription);
    if (remaining !== null && remaining <= 0) {
      return hasPassForClass() ? { ok: true, source: "pass" } : { ok: false, reason: "no_sessions", planName: plan.name };
    }
  }
  return { ok: true, source: "plan" };
}

/** Why a member can't book, as the member reads it. */
export function bookingRefusal(denied: BookingDenied, action: "book classes" | "join a waitlist" = "book classes"): string {
  switch (denied.reason) {
    case "no_membership":
      return `An active membership or class pass is required to ${action}. Choose one on the Membership page.`;
    case "pass_other_classes":
      return "Your passes can't be used for this type of class. Choose a membership or pass that includes it on the Membership page.";
    case "not_in_plan":
      return `Your plan (${denied.planName}) doesn't include access to this class type.`;
    case "no_sessions":
      return "You've used all of your sessions for this billing period, and you have no pass packs left that cover this class.";
  }
}

/** The same, for a staff member booking someone else in. */
export function staffBookingRefusal(denied: BookingDenied): string {
  switch (denied.reason) {
    case "no_membership":
      return "This member needs an active membership or a class pass to be booked into classes.";
    case "pass_other_classes":
      return "This member's passes can't be used for this type of class.";
    case "not_in_plan":
      return `This member's plan (${denied.planName}) doesn't include access to this class type.`;
    case "no_sessions":
      return "This member has used all of their sessions for this billing period and has no pass packs left that cover this class.";
  }
}

/** The short line shown on a class in the timetable. */
export function bookingBlockLabel(denied: BookingDenied): string {
  switch (denied.reason) {
    case "no_membership":
      return "No active membership";
    case "pass_other_classes":
      return "Your passes don't cover this class";
    case "not_in_plan":
      return `Not included in your plan (${denied.planName})`;
    case "no_sessions":
      return "No remaining sessions this period";
  }
}
