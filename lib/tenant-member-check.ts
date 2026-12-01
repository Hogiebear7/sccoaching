// The first-week member-count check for a gym on size-based pricing (owner decision 2026-12-01).
//
// When a gym subscribes it says how many members it has, and pays for that size (or its real member count if that is higher). Seven days after its first payment, the platform looks at
// the real numbers once. If the gym is MORE THAN 25% above what it said AND that count is in a higher price band than the one it paid for, it gets a warning: move up to the right plan
// within 7 days, or access is paused until it does. A small difference that stays in the same band, or ordinary growth, never triggers anything. If the gym moves up, only the price
// difference for the rest of the month is charged and its renewal date does not change (lib/tenant-subscription.ts, upgradeSubscriptionToBand).
//
// This file is the rules only (pure: no datastore, no clock of its own, no network) so they can be tested exhaustively. The daily job is lib/jobs/tenant-member-check.ts.
import type { GymMemberCheck, GymPlatformBilling } from "./gyms-schema";
import { bandForCount, TENANT_BANDS, type TenantBand } from "./tenant-pricing";

export const MEMBER_CHECK_AFTER_DAYS = 7;
export const MEMBER_CHECK_WARNING_DAYS = 7;
/** How far above the number it gave a gym may be before the check applies: 25%. */
export const MEMBER_CHECK_TOLERANCE = 1.25;
export const MEMBER_CHECK_CONTACT = "info@sandccoaching.com";
/** A declared member count is a whole number from 0 to this (a typing slip, not a plan). */
export const DECLARED_MEMBERS_MAX = 100_000;

const DAY_MS = 86_400_000;

export function validDeclaredMembers(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= DECLARED_MEMBERS_MAX;
}

export function bandRank(band: TenantBand): number {
  return TENANT_BANDS.findIndex((b) => b.key === band);
}

/** The band a gym is priced in when it subscribes: the bigger of what it said and the members it already has. */
export function checkoutBand(declared: number, liveCount: number): TenantBand {
  return bandForCount(Math.max(declared, liveCount));
}

/** Whole days since the gym first paid (0 on the first day). */
export function daysSincePaid(firstPaidAt: string | undefined, now: Date): number | null {
  const first = firstPaidAt ? new Date(firstPaidAt).getTime() : NaN;
  return Number.isFinite(first) ? Math.floor((now.getTime() - first) / DAY_MS) : null;
}

/**
 * The band the gym should be on given what it said and how many members it has. Returns null when nothing is wrong: the gym is within 25% of what it said, or its real count is
 * still in the band it paid for.
 */
export function requiredBandFor(declared: number, paidBand: TenantBand, count: number): TenantBand | null {
  if (count <= declared * MEMBER_CHECK_TOLERANCE) return null;
  const needed = bandForCount(count);
  return bandRank(needed) > bandRank(paidBand) ? needed : null;
}

export type MemberCheckOutcome =
  | { kind: "none" }
  | { kind: "set"; check: GymMemberCheck; notify: "warned" | "locked" | null };

/** The members the check looks at: `live` is the count today, `peak` the highest count that held two days in a row this billing period (lib/tenant-pricing.ts). */
export type MemberCounts = { live: number; peak: number };

function warnedCheck(nowIso: string, now: Date, count: number, required: TenantBand, source: "first-week" | "yearly", keep?: GymMemberCheck): GymMemberCheck {
  return {
    ...(keep?.yearlyCheckedMonth ? { yearlyCheckedMonth: keep.yearlyCheckedMonth } : {}),
    status: "warned", checkedAt: nowIso, count, requiredBand: required, warnedAt: nowIso, lockAt: new Date(now.getTime() + MEMBER_CHECK_WARNING_DAYS * DAY_MS).toISOString(), source,
  };
}

/** Days in the month of `now` (UTC). */
function daysInMonth(now: Date): number {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
}

/**
 * What to do for one gym today.
 *
 * First week (owner decision 2026-12-01). The gym's real numbers are read on day 6, day 7 and day 8 after its first payment, so a gym cannot import members and take them off again just
 * before the check:
 *  - over the line on day 7 -> warned (whatever day 6 said);
 *  - over on day 6 but not on day 7 -> read once more on day 8: still over -> warned, not over -> carries on as normal;
 *  - not over on day 6 or day 7 -> fine, never checked again in the first week.
 * "Over the line" = more than 25% above what the gym said AND in a higher price band than it paid for. The count is the members the gym has that day.
 *
 * Yearly plans (owner decision 2026-12-01). A gym paying yearly could grow into a bigger band any time in the year, so once a month, on the day of the month it first paid, its
 * highest two-days-in-a-row count for the year so far is compared with the band it pays for. In a higher band -> warned, the same 7 days then paused, and moving up charges only
 * the difference for the rest of the year. Taking members off does not clear it (it is the year's peak); only moving up does.
 *
 * Warned: fixed (the paid band now covers the count) -> "resolved"; deadline passed -> "locked" (access paused until it moves up). Locked: fixed -> "resolved".
 */
export function memberCheckOutcome(billing: GymPlatformBilling | undefined, countsIn: MemberCounts | number, now: Date): MemberCheckOutcome {
  if (!billing?.band || typeof billing.declaredMembers !== "number") return { kind: "none" };
  const counts: MemberCounts = typeof countsIn === "number" ? { live: countsIn, peak: countsIn } : countsIn;
  const nowIso = now.toISOString();
  const current = billing.memberCheck;
  const days = daysSincePaid(billing.firstPaidAt, now);

  // --- First week
  if (!current || current.status === "watching") {
    if (days === null || days < 6) return { kind: "none" };
    const required = requiredBandFor(billing.declaredMembers, billing.band, counts.live);
    const watching = current?.status === "watching";
    if (!watching && days === 6) return { kind: "set", check: { status: "watching", checkedAt: nowIso, day6High: required !== null, ...(required ? { count: counts.live } : {}) }, notify: null };
    if (required) return { kind: "set", check: warnedCheck(nowIso, now, counts.live, required, "first-week"), notify: "warned" };
    // Not over today. Over on day 6 and today is only day 7: wait for day 8.
    if (watching && current.day6High && days < 8) return { kind: "none" };
    return { kind: "set", check: { status: "ok", checkedAt: nowIso }, notify: null };
  }

  // --- A warning in progress
  if (current.status === "warned" || current.status === "locked") {
    const count = current.source === "yearly" ? counts.peak : counts.live;
    // Fixed once the plan the gym pays for covers the members it has (it moved up).
    if (bandRank(billing.band) >= bandRank(bandForCount(count))) return { kind: "set", check: { ...current, status: "resolved", checkedAt: nowIso }, notify: null };
    const required = bandForCount(count);
    const check: GymMemberCheck = { ...current, count, requiredBand: required, checkedAt: nowIso };
    if (current.status === "warned" && current.lockAt && now.getTime() >= new Date(current.lockAt).getTime()) {
      return { kind: "set", check: { ...check, status: "locked" }, notify: "locked" };
    }
    return { kind: "set", check, notify: null };
  }

  // --- Yearly plans: once a month, on the day of the month the gym first paid (or the month's last day if it is shorter), from the second month on.
  if (billing.interval === "year" && days !== null && days >= 28) {
    const month = nowIso.slice(0, 7);
    if (current.yearlyCheckedMonth === month) return { kind: "none" };
    const anchorDay = new Date(billing.firstPaidAt!).getUTCDate();
    if (now.getUTCDate() < Math.min(anchorDay, daysInMonth(now))) return { kind: "none" };
    const needed = bandForCount(counts.peak);
    if (bandRank(needed) > bandRank(billing.band)) return { kind: "set", check: warnedCheck(nowIso, now, counts.peak, needed, "yearly", current), notify: "warned" };
    return { kind: "set", check: { ...current, checkedAt: nowIso, yearlyCheckedMonth: month }, notify: null };
  }
  return { kind: "none" };
}

/** True while the member check has paused this gym (only matters when the lockout switch is on, lib/tenant-lockout.ts). */
export function pausedForMemberCheck(billing: GymPlatformBilling | undefined): boolean {
  return billing?.memberCheck?.status === "locked";
}

export function memberCheckMessage(kind: "warned" | "locked", args: { declared: number; count: number; paidMax: number | null; requiredLabel: string; lockAt?: string; source?: "first-week" | "yearly" }): { title: string; body: string } {
  const plan = args.paidMax ? `your plan covers up to ${args.paidMax}` : "your plan covers fewer";
  const contact = `If you think this is a mistake, contact ${MEMBER_CHECK_CONTACT}.`;
  const yearly = args.source === "yearly";
  if (kind === "warned") {
    const by = args.lockAt ? new Date(args.lockAt).toLocaleDateString("en-IE", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Dublin" }) : "7 days from now";
    return {
      title: "Your gym needs a bigger plan",
      body: yearly
        ? `Your gym has had ${args.count} members on two days in a row this year, and ${plan}. Please move up to the ${args.requiredLabel.toLowerCase()} plan by ${by}. You only pay the difference for the rest of your year, and your renewal date does not change. If it is not done by then, access to your gym is paused until it is. ${contact}`
        : `Your gym has ${args.count} members. When you subscribed you told us about ${args.declared}, and ${plan}. Please move up to the ${args.requiredLabel.toLowerCase()} plan by ${by}. You only pay the difference for the rest of this billing month, and your renewal date does not change. If it is not done by then, access to your gym is paused until it is. ${contact}`,
    };
  }
  return {
    title: "Your gym is paused until you move up a plan",
    body: `Your gym has ${args.count} members, more than ${plan}, and the plan was not updated in time, so access is paused. Nothing has been deleted. Move up to the ${args.requiredLabel.toLowerCase()} plan on the Gym setup page and everything comes back straight away. You only pay the difference for the rest of this ${yearly ? "year" : "billing month"}. ${contact}`,
  };
}
