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

/** True when this gym's first week is over and it has not been checked yet. */
export function checkIsDue(billing: GymPlatformBilling | undefined, now: Date): boolean {
  if (!billing?.firstPaidAt || !billing.band || typeof billing.declaredMembers !== "number") return false;
  if (billing.memberCheck) return false;
  const first = new Date(billing.firstPaidAt).getTime();
  return Number.isFinite(first) && now.getTime() >= first + MEMBER_CHECK_AFTER_DAYS * DAY_MS;
}

/**
 * The band the gym should be on given what it said and how many members it has had. Returns null when nothing is wrong: the gym is within 25% of what it said, or its real count is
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

/**
 * What to do for one gym today. `count` is the bigger of its members now and the most it has had this billing period, so taking members off does not clear a warning (the same rule as
 * the renewal band, lib/tenant-pricing.ts).
 *  - First check (7 days after the first payment): fine -> recorded "ok" and never checked again; over -> "warned", with 7 days to fix.
 *  - Warned: fixed (the paid band now covers the count) -> "resolved"; deadline passed -> "locked" (the gym's access is paused until it moves up).
 *  - Locked: fixed -> "resolved".
 */
export function memberCheckOutcome(billing: GymPlatformBilling | undefined, count: number, now: Date): MemberCheckOutcome {
  if (!billing?.band || typeof billing.declaredMembers !== "number") return { kind: "none" };
  const nowIso = now.toISOString();
  const current = billing.memberCheck;

  if (!current) {
    if (!checkIsDue(billing, now)) return { kind: "none" };
    const required = requiredBandFor(billing.declaredMembers, billing.band, count);
    if (!required) return { kind: "set", check: { status: "ok", checkedAt: nowIso }, notify: null };
    return {
      kind: "set",
      check: { status: "warned", checkedAt: nowIso, count, requiredBand: required, warnedAt: nowIso, lockAt: new Date(now.getTime() + MEMBER_CHECK_WARNING_DAYS * DAY_MS).toISOString() },
      notify: "warned",
    };
  }

  if (current.status === "warned" || current.status === "locked") {
    // Fixed once the plan the gym pays for covers the members it has had (it moved up).
    if (bandRank(billing.band) >= bandRank(bandForCount(count))) return { kind: "set", check: { ...current, status: "resolved", checkedAt: nowIso }, notify: null };
    const required = bandForCount(count);
    const check: GymMemberCheck = { ...current, count, requiredBand: required, checkedAt: nowIso };
    if (current.status === "warned" && current.lockAt && now.getTime() >= new Date(current.lockAt).getTime()) {
      return { kind: "set", check: { ...check, status: "locked" }, notify: "locked" };
    }
    return { kind: "set", check, notify: null };
  }
  return { kind: "none" };
}

/** True while the member check has paused this gym (only matters when the lockout switch is on, lib/tenant-lockout.ts). */
export function pausedForMemberCheck(billing: GymPlatformBilling | undefined): boolean {
  return billing?.memberCheck?.status === "locked";
}

export function memberCheckMessage(kind: "warned" | "locked", args: { declared: number; count: number; paidMax: number | null; requiredLabel: string; lockAt?: string }): { title: string; body: string } {
  const plan = args.paidMax ? `your plan covers up to ${args.paidMax}` : "your plan covers fewer";
  const contact = `If you think this is a mistake, contact ${MEMBER_CHECK_CONTACT}.`;
  if (kind === "warned") {
    const by = args.lockAt ? new Date(args.lockAt).toLocaleDateString("en-IE", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Dublin" }) : "7 days from now";
    return {
      title: "Your gym needs a bigger plan",
      body: `Your gym has ${args.count} members. When you subscribed you told us about ${args.declared}, and ${plan}. Please move up to the ${args.requiredLabel.toLowerCase()} plan by ${by}. You only pay the difference for the rest of this billing month, and your renewal date does not change. If it is not done by then, access to your gym is paused until it is. ${contact}`,
    };
  }
  return {
    title: "Your gym is paused until you move up a plan",
    body: `Your gym has ${args.count} members, more than ${plan}, and the plan was not updated in time, so access is paused. Nothing has been deleted. Move up to the ${args.requiredLabel.toLowerCase()} plan on the Gym setup page and everything comes back straight away. You only pay the difference for the rest of this billing month. ${contact}`,
  };
}
