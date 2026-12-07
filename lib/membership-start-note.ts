import { formatMembershipDate } from "./membership-status";
import type { SubscriptionRecord } from "./db";

/** The sentence on the Membership page about when the first month starts, or when a membership switches on after a pass. Null when there is nothing to say. */
export function membershipStartNote(sub: Pick<SubscriptionRecord, "status" | "startDeadlineAt" | "startedAt" | "activatesAt" | "pausedUntil"> | undefined | null): string | null {
  if (!sub) return null;
  if (sub.status === "paused" && sub.activatesAt && sub.pausedUntil && new Date(sub.activatesAt).getTime() > Date.now()) {
    return `Your membership starts on ${formatMembershipDate(sub.activatesAt)}, when your pass ends. Nothing is charged until then.`;
  }
  if (sub.status === "active" && sub.startDeadlineAt && !sub.startedAt) {
    return `You have paid. Your first month starts on the day of your first class, or on ${formatMembershipDate(sub.startDeadlineAt)}, whichever comes first.`;
  }
  return null;
}
