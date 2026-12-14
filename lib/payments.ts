// Commerce service layer: purchase lifecycle + entitlement application.
//
// Sits between API routes and lib/billing.ts (which stays the only module
// that talks to lib/providers/*). Everything here is deliberately boring:
// explicit state machines, append-only ledgers, and idempotent appliers so
// duplicate submits and webhook retries can never double-charge access.
//
// Source-of-truth rules (see docs/payments-architecture.md):
//  - A redirect/success page NEVER grants anything.
//  - Webhook events flip PurchaseRecord.status; entitlements are derived
//    from our own records (subscriptions, pass ledger), not provider state.

import { randomUUID } from "crypto";

import {
  findMembershipPackageById,
  findPurchaseById,
  appendPassLedgerEntry,
  findPassLedgerByBookingId,
  findPassLedgerByPurchaseId,
  findPassLedgerByUserId,
  findUserById,
  savePurchase,
  type MoneyRecordOwnerGym,
  type PassLedgerEntryRecord,
  type PurchaseRecord,
  type PurchaseStatus,
} from "./db";
import { isPendingCheckoutStale } from "./billing";
import { ownerGymForUser } from "./gym-scope";

// A purchase written before ownerGym existed (or in a future edge case where
// it's somehow absent) never silently inherits "platform" or a guessed gym —
// it reads as explicitly unresolved, same as an unmatched webhook event.
function ownerGymOf(purchase: Pick<PurchaseRecord, "ownerGym">): MoneyRecordOwnerGym {
  return purchase.ownerGym ?? { scope: "unresolved" };
}

// ── Purchase state machine ─────────────────────────────────────────────
// pending → paid | failed | cancelled ; paid → refunded ; others terminal.
const ALLOWED_TRANSITIONS: Record<PurchaseStatus, PurchaseStatus[]> = {
  pending: ["paid", "failed", "cancelled"],
  paid: ["refunded"],
  failed: [],
  cancelled: [],
  refunded: [],
};

export function canTransitionPurchase(from: PurchaseStatus, to: PurchaseStatus): boolean {
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

// Applies a status transition and persists, or returns null when the
// transition is illegal (e.g. a replayed COMPLETED after a refund).
export function transitionPurchase(
  purchase: PurchaseRecord,
  to: PurchaseStatus
): PurchaseRecord | null {
  if (!canTransitionPurchase(purchase.status, to)) return null;
  const updated: PurchaseRecord = {
    ...purchase,
    status: to,
    updatedAt: new Date().toISOString(),
  };
  savePurchase(updated);
  return updated;
}

// A pending purchase counts as reusable while its checkout is still fresh —
// the same staleness window the membership flow uses, so an abandoned
// checkout can't lock a member out of buying.
export function isPurchaseCheckoutReusable(purchase: PurchaseRecord): boolean {
  return purchase.status === "pending" && !isPendingCheckoutStale(purchase.updatedAt);
}

// ── Pass entitlement ledger ────────────────────────────────────────────

/**
 * Current purchased-pass balance for a member.
 *
 * Replays the ledger chronologically into per-purchase pools so expiry can
 * apply per purchase: consumption spends the oldest usable pool first
 * (FIFO), a consume_reversal returns the pass to the pool it came from
 * (booking id provenance), and a pool past its expiresAt forfeits whatever
 * positive remainder it has. Negative remainders (refund taken after use)
 * survive expiry — a refund debt is not forgiven by time. For ledgers with
 * no expiring credits this reduces exactly to the old sum-of-deltas.
 */
export function purchasedPassBalance(userId: string, now: Date = new Date(), classType?: string): number {
  const pools = purchasedPassPools(userId);
  const nowIso = now.toISOString();

  const available = pools.reduce((sum, pool) => {
    if (pool.expiresAt !== null && pool.expiresAt <= nowIso) {
      return sum + Math.min(pool.remaining, 0);
    }
    return sum + pool.remaining;
  }, 0);
  if (classType === undefined) return available;

  // For one class type: only passes whose package covers it, and never more than the account as a whole holds (a refund taken after use still counts against it).
  const forType = pools.reduce(
    (sum, pool) => (pool.remaining > 0 && (pool.expiresAt === null || pool.expiresAt > nowIso) && passPoolCovers(pool, classType) ? sum + pool.remaining : sum),
    0
  );
  return Math.max(0, Math.min(available, forType));
}

export type PurchasedPassPool = { remaining: number; expiresAt: string | null; purchaseId: string | null; endsDaysAfterFirstUse?: number | null; startedAt?: string | null; startsBy?: string | null };

// Which class types a pass can book: the ones ticked on the package it was bought on (none ticked = every class). The package's settings as they are now.
// A pass with no purchase or no surviving package (staff adjustments, long-removed products) is not restricted: it was already given or paid for.
function passPoolCovers(pool: PurchasedPassPool, classType: string): boolean {
  if (!pool.purchaseId) return true;
  const purchase = findPurchaseById(pool.purchaseId);
  const allowed = purchase ? findMembershipPackageById(purchase.productId)?.eligibleClassTypes : undefined;
  return !allowed || allowed.length === 0 || allowed.includes(classType);
}

/** A pass that starts at the first class starts by itself this many days after paying, if nothing is booked before then. */
export const PASS_START_WITHIN_DAYS = 10;

/**
 * The per-purchase pools behind purchasedPassBalance, replayed from the
 * ledger. Exposed so expiry can be SHOWN (member "expires soon" notices,
 * staff detail), not just enforced. A running deficit (consumption that no
 * pool could cover) is folded in as a final negative never-expiring pool so
 * summing pool remainders always reproduces the balance.
 */
export function purchasedPassPools(userId: string, now: Date = new Date()): PurchasedPassPool[] {
  const entries = [...findPassLedgerByUserId(userId)].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt)
  );

  type Pool = PurchasedPassPool;
  const pools: Pool[] = [];
  const poolByPurchase = new Map<string, Pool>();
  const poolByBooking = new Map<string, Pool>();
  let deficit = 0;

  // A pass whose days start at the first class: it starts at the first booking still held, or by itself on the latest start date, whichever comes first (owner rule
  // 2026-12-14). Cancelling in time removes the booking, so the clock goes back with it.
  const startBy = new Map<Pool, string>();
  const held = new Map<Pool, Map<string, string>>();
  const clock = (pool: Pool) => {
    const latest = startBy.get(pool);
    if (!latest || !pool.endsDaysAfterFirstUse) return;
    const first = [...(held.get(pool)?.values() ?? [])].sort()[0];
    const booked = first !== undefined && first < latest ? first : null;
    pool.expiresAt = new Date(new Date(booked ?? latest).getTime() + pool.endsDaysAfterFirstUse * 86_400_000).toISOString();
    pool.startedAt = booked ?? (latest <= now.toISOString() ? latest : null);
    pool.startsBy = latest;
  };

  const usableAt = (pool: Pool, at: string) =>
    pool.remaining > 0 && (pool.expiresAt === null || pool.expiresAt > at);

  for (const e of entries) {
    switch (e.reason) {
      case "purchase": {
        const pool: Pool = { remaining: e.delta, expiresAt: e.expiresAt ?? null, purchaseId: e.purchaseId ?? null, endsDaysAfterFirstUse: e.endsDaysAfterFirstUse ?? null, startedAt: null };
        pools.push(pool);
        if (e.purchaseId) poolByPurchase.set(e.purchaseId, pool);
        if (pool.endsDaysAfterFirstUse && pool.expiresAt) startBy.set(pool, pool.expiresAt);
        clock(pool);
        break;
      }
      case "refund_reversal": {
        const pool = e.purchaseId ? poolByPurchase.get(e.purchaseId) : undefined;
        if (pool) pool.remaining += e.delta;
        else deficit -= e.delta;
        break;
      }
      case "staff_adjust": {
        if (e.delta >= 0) {
          // Staff grants never expire.
          pools.push({ remaining: e.delta, expiresAt: null, purchaseId: null });
        } else {
          let toTake = -e.delta;
          for (const pool of pools) {
            if (toTake === 0) break;
            if (!usableAt(pool, e.createdAt)) continue;
            const take = Math.min(pool.remaining, toTake);
            pool.remaining -= take;
            toTake -= take;
          }
          deficit += toTake;
        }
        break;
      }
      case "consume": {
        // The entry names the pack it was taken from (so a pass for one class type is never swapped for another). Older entries name none: oldest pack first.
        const named = e.purchaseId ? poolByPurchase.get(e.purchaseId) : undefined;
        const pool = named && usableAt(named, e.createdAt) ? named : pools.find((p) => usableAt(p, e.createdAt));
        if (pool) {
          pool.remaining -= 1;
          if (e.bookingId) {
            poolByBooking.set(e.bookingId, pool);
            held.set(pool, (held.get(pool) ?? new Map()).set(e.bookingId, e.createdAt));
            clock(pool);
          }
        } else {
          deficit += 1;
        }
        break;
      }
      case "consume_reversal": {
        const pool = e.bookingId ? poolByBooking.get(e.bookingId) : undefined;
        if (pool) {
          pool.remaining += 1;
          held.get(pool)?.delete(e.bookingId!);
          clock(pool);
        }
        else if (deficit > 0) deficit -= 1;
        else pools.push({ remaining: 1, expiresAt: null, purchaseId: null });
        break;
      }
    }
  }

  if (deficit > 0) pools.push({ remaining: -deficit, expiresAt: null, purchaseId: null });

  return pools;
}

/**
 * Usable passes that stop being usable within the window: pools that are
 * positive, not yet expired, and expiring on or before the horizon. Returns
 * the total at stake plus the soonest expiry, or null when nothing applies.
 */
export function expiringPassSummary(
  userId: string,
  withinDays: number,
  now: Date = new Date()
): { count: number; soonestExpiresAt: string } | null {
  const nowIso = now.toISOString();
  const horizonIso = new Date(now.getTime() + withinDays * 86_400_000).toISOString();

  const expiring = purchasedPassPools(userId).filter(
    (pool) =>
      pool.remaining > 0 &&
      pool.expiresAt !== null &&
      pool.expiresAt > nowIso &&
      pool.expiresAt <= horizonIso
  );

  if (expiring.length === 0) return null;

  return {
    count: expiring.reduce((sum, pool) => sum + pool.remaining, 0),
    soonestExpiresAt: expiring.reduce(
      (min, pool) => (pool.expiresAt! < min ? pool.expiresAt! : min),
      expiring[0].expiresAt!
    ),
  };
}

/**
 * For a pass whose days start at the first class: where it is now. "waiting" = not started yet (book the first class by `by`); "running" = started, the sessions can be
 * used until `by`. Null when the member has no such pass with sessions left.
 */
export function passClockStatus(userId: string, now: Date = new Date()): { state: "waiting" | "running"; by: string } | null {
  const nowIso = now.toISOString();
  const pool = purchasedPassPools(userId, now).find((p) => p.endsDaysAfterFirstUse && p.remaining > 0 && p.expiresAt !== null && p.expiresAt > nowIso);
  if (!pool || pool.expiresAt === null) return null;
  return pool.startedAt ? { state: "running", by: pool.expiresAt } : { state: "waiting", by: pool.startsBy ?? pool.expiresAt };
}

/** The expiry terms a package gives its passes (none on an ordinary package, so nothing changes for it). */
export function passTermsOf(pkg: { passValidityDays?: number | null; passStartsAtFirstSession?: boolean; passStartWithinDays?: number | null }): { validityDays: number | null; startsAtFirstSession: boolean; startWithinDays: number | null } {
  return { validityDays: pkg.passValidityDays ?? null, startsAtFirstSession: pkg.passStartsAtFirstSession === true, startWithinDays: pkg.passStartWithinDays ?? null };
}

// Credits the passes for a paid purchase exactly once. Safe to call on
// every webhook delivery: replays and retries find the existing credit and
// no-op. Returns whether a credit was written on THIS call.
export function applyPaidPassPurchase(
  purchase: PurchaseRecord,
  product: { passCount: number; name: string; validityDays?: number | null; startsAtFirstSession?: boolean; startWithinDays?: number | null }
): boolean {
  const existing = findPassLedgerByPurchaseId(purchase.id);
  if (existing.some((e) => e.reason === "purchase")) return false;

  // Expiry is stamped at credit time from the product's current rule, so a
  // later product edit never shortens (or extends) passes already bought.
  const creditedAt = new Date();
  const validityDays = product.validityDays ?? null;
  // Clock starts at the first session: the credit only carries the latest the first session can be booked, and the days of use that follow it.
  const startsLate = product.startsAtFirstSession === true && validityDays !== null;
  const expiresAt =
    validityDays === null
      ? null
      : new Date(creditedAt.getTime() + (startsLate ? Math.min(product.startWithinDays ?? PASS_START_WITHIN_DAYS, PASS_START_WITHIN_DAYS) : validityDays) * 86_400_000).toISOString();

  const entry: PassLedgerEntryRecord = {
    id: randomUUID(),
    userId: purchase.userId,
    delta: product.passCount,
    reason: "purchase",
    purchaseId: purchase.id,
    bookingId: null,
    expiresAt,
    ...(startsLate ? { endsDaysAfterFirstUse: validityDays } : {}),
    note: `${product.name} (${product.passCount} passes)`,
    ownerGym: ownerGymOf(purchase),
    createdAt: creditedAt.toISOString(),
  };
  appendPassLedgerEntry(entry);
  return true;
}

// Compensating entry for a refunded purchase: reverses the credit exactly
// once, and only if the credit was actually written. The balance is allowed
// to go negative if passes were already consumed — that is a true statement
// of account, visible to staff, not an error.
export function applyRefundedPassPurchase(purchase: PurchaseRecord): boolean {
  const entries = findPassLedgerByPurchaseId(purchase.id);
  const credit = entries.find((e) => e.reason === "purchase");
  if (!credit) return false;
  if (entries.some((e) => e.reason === "refund_reversal")) return false;

  appendPassLedgerEntry({
    id: randomUUID(),
    userId: purchase.userId,
    delta: -credit.delta,
    reason: "refund_reversal",
    purchaseId: purchase.id,
    bookingId: null,
    note: "Refund — purchase credit reversed",
    // Copies the ORIGINAL credit's ownerGym (not re-derived from the
    // purchase again) so a reversal always nets to zero against the exact
    // row it corrects, even in a hypothetical future where a purchase's own
    // resolved gym could differ from what was stamped at credit time.
    ownerGym: credit.ownerGym ?? ownerGymOf(purchase),
    createdAt: new Date().toISOString(),
  });
  return true;
}

// ── Pass consumption (booking-driven) ──────────────────────────────────
//
// Purchased passes are spent when a booking exceeds the plan's monthly
// allowance. Provenance is the booking id, which is what makes retries and
// repeated actions inert: one consume and at most one reversal per booking.

/** True if this booking already spent a purchased pass. */
export function hasConsumedPassForBooking(bookingId: string): boolean {
  return findPassLedgerByBookingId(bookingId).some((e) => e.reason === "consume");
}

// Spends one purchased pass for a booking. Refuses (returns false) when the
// member has no positive balance or this booking already consumed — callers
// treat false as "not covered by pass packs".
//
// ownerGym is the CONSUMING member's own current gym (looked up server-side
// by userId, never client-supplied) — not the originating purchase's gym.
// Consumption represents present-day use of a specific gym's class
// allocation, which is the member's current context, not history.
export function consumePurchasedPass(input: { userId: string; bookingId: string; classType?: string }): boolean {
  if (hasConsumedPassForBooking(input.bookingId)) return false;
  if (purchasedPassBalance(input.userId, new Date(), input.classType) <= 0) return false;

  // The oldest usable pack that covers this class.
  const nowIso = new Date().toISOString();
  const from =
    input.classType === undefined
      ? undefined
      : purchasedPassPools(input.userId).find((pool) => pool.remaining > 0 && (pool.expiresAt === null || pool.expiresAt > nowIso) && passPoolCovers(pool, input.classType!));

  const user = findUserById(input.userId);

  appendPassLedgerEntry({
    id: randomUUID(),
    userId: input.userId,
    delta: -1,
    reason: "consume",
    purchaseId: from?.purchaseId ?? null,
    bookingId: input.bookingId,
    note: null,
    // A user that's vanished between the balance check above and this write
    // is not guessable at — explicit unresolved, never a silent platform/gym
    // default.
    ownerGym: user ? ownerGymForUser(user) : { scope: "unresolved" },
    createdAt: new Date().toISOString(),
  });
  return true;
}

// Compensating +1 for an early-enough cancellation (the caller applies the
// app's existing cancellation-window rule; this function only guarantees
// once-only reversal of an actual consumption).
export function reversePassConsumption(bookingId: string, note?: string): boolean {
  const entries = findPassLedgerByBookingId(bookingId);
  const consumed = entries.find((e) => e.reason === "consume");
  if (!consumed) return false;
  if (entries.some((e) => e.reason === "consume_reversal")) return false;

  appendPassLedgerEntry({
    id: randomUUID(),
    userId: consumed.userId,
    delta: 1,
    reason: "consume_reversal",
    purchaseId: null,
    bookingId,
    note: note ?? "Early cancellation — pass returned",
    // Copies the ORIGINAL consume entry's ownerGym (not re-derived from the
    // member's current gym) — same nets-to-zero reasoning as the refund
    // reversal above.
    ownerGym: consumed.ownerGym ?? { scope: "unresolved" },
    createdAt: new Date().toISOString(),
  });
  return true;
}

