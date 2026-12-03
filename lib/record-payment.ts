// "Record a payment": a member has paid the gym directly (its own payment link, cash, bank transfer) and staff give them what they bought.
// A pass price adds the passes. A recurring price makes the membership active up to the end of the period paid for, so it stops by itself
// if the next payment is never recorded. No money moves here: this only writes down what already happened.
//
// SERVER-ONLY.
import { randomUUID } from "crypto";

import {
  findPurchaseByIdempotencyKey,
  findSubscriptionByUserId,
  saveFinanceLedgerEntry,
  savePurchase,
  saveSubscription,
  type MembershipBillingOptionRecord,
  type MembershipPackageRecord,
  type MoneyRecordOwnerGym,
  type StoredUser,
  type SubscriptionRecord,
} from "./db";
import { isPlatformGym } from "./gym-payments";
import { evaluateEntitlementConflict, packageScopeResolver, scopeOfPackage } from "./iap/entitlement-conflict";
import { INTRO_PASS_UNAVAILABLE_MESSAGE, introPassAvailableTo, isIntroPackage } from "./intro-pass";
import { applyPaidPassPurchase } from "./payments";
import { markWorkplacePaid } from "@/lib/workplace";

export type RecordPaymentResult =
  | { ok: true; message: string; kind: "passes" | "membership"; alreadyRecorded: boolean }
  | { ok: false; status: number; message: string };

/** The same day `months` later, or the last day of that month when there is no such day (31 January + 1 = 28 February). */
export function addMonths(from: Date, months: number): Date {
  const result = new Date(from.getTime());
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

const day = (d: Date) => d.toLocaleDateString("en-IE", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Dublin" });

export function recordPayment(input: {
  staff: Pick<StoredUser, "id">;
  member: Pick<StoredUser, "id" | "gymId">;
  pkg: MembershipPackageRecord;
  option: MembershipBillingOptionRecord;
  ownerGym: MoneyRecordOwnerGym;
  /** One per press of the button, so a double press records once. */
  requestId: string;
  /** Given free of charge: the passes or membership, with no money written down. */
  free: boolean;
  now?: Date;
}): RecordPaymentResult {
  const { staff, member, pkg, option, ownerGym, free } = input;
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const key = `staff-pay:${member.id}:${input.requestId}`;
  const amountCents = free ? 0 : option.amountCents;

  if (option.billingType === "one_time") {
    if (findPurchaseByIdempotencyKey(key)) return { ok: true, kind: "passes", alreadyRecorded: true, message: "That was already recorded." };
    if (isIntroPackage(pkg) && !introPassAvailableTo(member.id)) return { ok: false, status: 409, message: INTRO_PASS_UNAVAILABLE_MESSAGE };
    const passCount = pkg.sessionAllowanceCount ?? 1;
    const purchase = {
      id: randomUUID(),
      userId: member.id,
      kind: "pass_pack" as const,
      productId: pkg.id,
      description: `${pkg.name} — ${option.name} (recorded by staff)`,
      amountCents,
      status: "paid" as const,
      provider: "none" as const,
      providerOrderId: null,
      providerPaymentRef: null,
      checkoutUrl: null,
      idempotencyKey: key,
      ownerGym,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    savePurchase(purchase);
    applyPaidPassPurchase(purchase, { passCount, name: pkg.name });
    markWorkplacePaid(member.id, now);
    return { ok: true, kind: "passes", alreadyRecorded: false, message: `${passCount} pass${passCount === 1 ? "" : "es"} added (${pkg.name}).` };
  }

  const current = findSubscriptionByUserId(member.id);
  if (current?.providerSetupOrderId === key) return { ok: true, kind: "membership", alreadyRecorded: true, message: "That was already recorded." };
  const live = current?.status === "active" || current?.status === "past_due" || current?.status === "paused";
  if (live && (current.provider === "stripe" || current.provider === "revolut") && current.providerSubscriptionId) {
    return { ok: false, status: 409, message: "This member already pays automatically by card. End that membership first if they are changing how they pay." };
  }
  if (current?.status === "paused") return { ok: false, status: 409, message: "This membership is paused. Resume it first." };
  const conflict = evaluateEntitlementConflict(current, { kind: "staff_write", scope: scopeOfPackage(pkg), entitling: true }, packageScopeResolver);
  if (conflict) return { ok: false, status: 409, message: conflict.message };

  // Paid early for the same membership: the new period is added on to the end of the one running.
  const runningUntil = current?.status === "active" && current.packageId === pkg.id && current.currentPeriodEnd ? new Date(current.currentPeriodEnd) : null;
  const from = runningUntil && runningUntil.getTime() > now.getTime() ? runningUntil : now;
  const months = (option.intervalCount ?? 1) * (option.intervalUnit === "year" ? 12 : 1);
  const until = addMonths(from, months);

  const subscription: SubscriptionRecord = {
    userId: member.id,
    packageId: pkg.id,
    billingOptionId: option.id,
    status: "active",
    pausedUntil: null,
    statusBeforePause: null,
    provider: "none",
    providerCustomerId: current?.providerCustomerId ?? null,
    providerSubscriptionId: null,
    providerSetupOrderId: key,
    currentPeriodEnd: until.toISOString(),
    lastWebhookEventAt: current?.lastWebhookEventAt ?? null,
    // A payment starts a fresh period of classes.
    sessionsUsedThisPeriod: 0,
    extraSessionGrants: [],
    periodLapsedNotifiedAt: null,
    ownerGym: current ? current.ownerGym ?? { scope: "unresolved" } : ownerGym,
    createdAt: current?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };
  saveSubscription(subscription);
  markWorkplacePaid(member.id, now);

  // S&C's own books only (the Finances page is S&C's): another gym's money is never written into them.
  if (amountCents > 0 && isPlatformGym(member.gymId)) {
    saveFinanceLedgerEntry({
      id: randomUUID(),
      kind: "income",
      incomeSource: "other",
      incomeType: "tier1_membership",
      expenseType: null,
      feeType: null,
      status: "cleared",
      date: nowIso,
      currency: option.currency || "eur",
      grossAmountCents: amountCents,
      feeAmountCents: 0,
      netAmountCents: amountCents,
      memberId: member.id,
      packageId: pkg.id,
      relatedEntryId: null,
      reference: null,
      sourceExternalId: key,
      notes: `${pkg.name} — ${option.name} (recorded by staff)`,
      ownerGym,
      createdByUserId: staff.id,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  return { ok: true, kind: "membership", alreadyRecorded: false, message: `${pkg.name} is active until ${day(until)}. Record the next payment when it arrives.` };
}
