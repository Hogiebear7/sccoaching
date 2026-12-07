// When a membership's month starts (owner decisions 2026-12-07).
//
// 1. A regular gym membership is paid on the day they join, but its monthly period (and so the renewal date) starts on the day of their FIRST CLASS, or 10 days after
//    paying, whichever comes first. Until then the first period simply runs from the payment. When it starts, the period end moves to start + one interval and Stripe's next
//    charge is moved to the same moment (no extra payment, no refund), so the app and Stripe always agree. Usage already counted is kept.
// 2. Someone with a New Year pass that is still running joins a membership with the first payment delayed to the day the pass ends; the membership is inactive until then
//    (held as a pause that ends that day), so there is no free overlap. A pass that has not started yet blocks joining, so the end date is always known.
// Everything is optional on the subscription record, set only here and in the checkout and webhook, and absent on every existing subscription.
import { findAllSubscriptions, findMembershipBillingOptionById, findSubscriptionByUserId, updateSubscription, type SubscriptionRecord } from "./db";
import { billingIntervalFromOption } from "./membership-entitlement";
import { passClockStatus } from "./payments";
import { startStripeSubscriptionNow, updateStripeTrialEnd } from "./providers/stripe";

export const START_GRACE_DAYS = 10;
/** Stripe will not accept a delayed first payment less than 48 hours away; one hour of margin. */
export const MIN_HOLD_MS = 49 * 3_600_000;

export const PASS_NOT_STARTED_MESSAGE = "Book your first class on your pass first, then you can join a membership.";

export function monthsOf(interval: "monthly" | "quarterly" | "annual"): number {
  return interval === "annual" ? 12 : interval === "quarterly" ? 3 : 1;
}

/** Calendar-month arithmetic in UTC that clamps the day (31 Jan + 1 month = 28 Feb), like Stripe's own. */
export function addMonthsUTC(from: Date, months: number): Date {
  const d = new Date(from.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

export function startDeadlineFrom(paidAt: Date): string {
  return new Date(paidAt.getTime() + START_GRACE_DAYS * 86_400_000).toISOString();
}

/** True while a membership has been paid but its month has not started. */
export function isWaitingToStart(sub: Pick<SubscriptionRecord, "startDeadlineAt" | "startedAt"> | undefined | null): boolean {
  return !!sub?.startDeadlineAt && !sub.startedAt;
}

export type PassHold = { ok: true; until: Date | null } | { ok: false; message: string };

/** What a running New Year pass means for someone joining a membership now: when the first payment waits for, or a refusal if the pass has not started. */
export function passHoldFor(userId: string, now: Date = new Date()): PassHold {
  const clock = passClockStatus(userId, now);
  if (!clock) return { ok: true, until: null };
  if (clock.state === "waiting") return { ok: false, message: PASS_NOT_STARTED_MESSAGE };
  const end = new Date(clock.by).getTime();
  return { ok: true, until: new Date(Math.max(end, now.getTime() + MIN_HOLD_MS)) };
}

async function syncStripe(sub: SubscriptionRecord, endISO: string): Promise<boolean> {
  if (sub.provider !== "stripe" || !sub.providerSubscriptionId) return true; // nothing at a provider to move
  return updateStripeTrialEnd(sub.providerSubscriptionId, Math.floor(new Date(endISO).getTime() / 1000), sub.providerAccountId ?? null);
}

/**
 * Starts the membership's first month now (first class booked, or day 10). Once only: the local record is claimed first in one synchronous write, then Stripe is
 * told; if Stripe fails the claim stays and `startSynced` stays false so the daily job retries the Stripe step.
 */
export async function startMembershipClock(userId: string, now: Date = new Date()): Promise<"started" | "sync failed" | "not waiting"> {
  const current = findSubscriptionByUserId(userId);
  if (!current || current.status !== "active" || !isWaitingToStart(current)) return "not waiting";
  const interval = billingIntervalFromOption(current.billingOptionId ? findMembershipBillingOptionById(current.billingOptionId) : undefined);
  const end = addMonthsUTC(now, monthsOf(interval));

  let claimed = false;
  const updated = updateSubscription(userId, (cur) => {
    if (cur.status !== "active" || !isWaitingToStart(cur)) return null;
    claimed = true;
    const keepLater = cur.currentPeriodEnd && cur.currentPeriodEnd > end.toISOString() ? cur.currentPeriodEnd : end.toISOString();
    return { startedAt: now.toISOString(), startSynced: false, currentPeriodEnd: keepLater, updatedAt: now.toISOString() };
  });
  if (!claimed || !updated) return "not waiting";

  const ok = await syncStripe(updated, updated.currentPeriodEnd ?? end.toISOString());
  if (ok) updateSubscription(userId, () => ({ startSynced: true }));
  return ok ? "started" : "sync failed";
}

/** Subscriptions the daily job should act on: past day 10 and still waiting, or started but Stripe not yet told. */
export function dueForStart(now: Date = new Date()): { userId: string; kind: "start" | "retry" }[] {
  const nowIso = now.toISOString();
  const due: { userId: string; kind: "start" | "retry" }[] = [];
  for (const s of findAllSubscriptions()) {
    if (s.status !== "active") continue;
    if (isWaitingToStart(s) && s.startDeadlineAt! <= nowIso) due.push({ userId: s.userId, kind: "start" });
    else if (s.startedAt && s.startSynced === false) due.push({ userId: s.userId, kind: "retry" });
  }
  return due;
}

/** Retries telling Stripe the moved date for a membership that already started locally. */
export async function retryStartSync(userId: string): Promise<boolean> {
  const sub = findSubscriptionByUserId(userId);
  if (!sub?.startedAt || sub.startSynced !== false || !sub.currentPeriodEnd) return true;
  if (new Date(sub.currentPeriodEnd).getTime() <= Date.now() + 3_600_000) {
    updateSubscription(userId, () => ({ startSynced: true })); // too late to move; Stripe's own invoice sets the period
    return true;
  }
  const ok = await syncStripe(sub, sub.currentPeriodEnd);
  if (ok) updateSubscription(userId, () => ({ startSynced: true }));
  return ok;
}

/**
 * Staff start a membership that is being held until a pass ends, now (the member's pass finished early and they have joined). Stripe is told to take the first payment
 * straight away; locally the membership becomes active with a fresh month from today. If the payment then fails, Stripe's failed-payment event marks it past due as usual.
 */
export async function startHeldMembershipNow(userId: string, now: Date = new Date()): Promise<{ ok: true } | { ok: false; message: string }> {
  const current = findSubscriptionByUserId(userId);
  if (!current || current.status !== "paused" || !current.activatesAt) return { ok: false, message: "This membership is not waiting for a pass to end." };
  if (current.provider === "stripe" && current.providerSubscriptionId) {
    const ok = await startStripeSubscriptionNow(current.providerSubscriptionId, current.providerAccountId ?? null);
    if (!ok) return { ok: false, message: "Stripe did not accept that, so nothing was changed. Try again in a moment." };
  }
  const interval = billingIntervalFromOption(current.billingOptionId ? findMembershipBillingOptionById(current.billingOptionId) : undefined);
  const end = addMonthsUTC(now, monthsOf(interval)).toISOString();
  updateSubscription(userId, (cur) =>
    cur.status === "paused" && cur.activatesAt
      ? { status: "active", pausedUntil: null, statusBeforePause: null, activatesAt: null, startedAt: now.toISOString(), startSynced: true, currentPeriodEnd: end, updatedAt: now.toISOString() }
      : null
  );
  return { ok: true };
}
