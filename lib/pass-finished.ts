// Members whose New Year pass has finished (all 16 sessions used, even after 4 or 5 weeks, or the 6 weeks are up), and whether they have joined a membership yet.
// Shown to the gym's staff on the overview, so they can follow up; a membership held until the pass ends can then be started early from the member's profile.
// SERVER-ONLY.
import { findMembers, findProfileByUserId, findSubscriptionByUserId, type StoredUser } from "./db";
import { sameGym } from "./gym-scope";
import { firstMonthPurchasesOf } from "./first-month-emails";
import { newYearPurchasesOf } from "./new-year-emails";
import { purchasedPassPools } from "./payments";

export type FinishedPassMembership = "none" | "waiting" | "joined";

export interface FinishedPass {
  userId: string;
  name: string;
  /** none = no membership yet; waiting = joined, held until the pass ends (can be started now); joined = membership is running. */
  membership: FinishedPassMembership;
  finishedHow: "used up" | "6 weeks over" | "month over";
}

const RECENT_DAYS = 90;

export function finishedPassesFor(staff: { gymId?: string | null }, now: Date = new Date()): FinishedPass[] {
  const nowIso = now.toISOString();
  const out: FinishedPass[] = [];
  for (const user of findMembers() as StoredUser[]) {
    if (user.role !== "member" || user.archivedAt || !sameGym(staff, user)) continue;
    const monthIds = new Set(firstMonthPurchasesOf(user.id).map((p) => p.id));
    const purchases = [...newYearPurchasesOf(user.id), ...firstMonthPurchasesOf(user.id)];
    if (purchases.length === 0) continue;
    const pools = purchasedPassPools(user.id);
    for (const purchase of purchases) {
      const pool = pools.find((p) => p.purchaseId === purchase.id);
      if (!pool || !pool.startedAt) continue;
      if (new Date(pool.startedAt).getTime() < now.getTime() - (RECENT_DAYS + 42) * 86_400_000) continue;
      const usedUp = pool.remaining <= 0;
      const over = pool.expiresAt !== null && pool.expiresAt <= nowIso;
      if (!usedUp && !over) continue;
      const sub = findSubscriptionByUserId(user.id);
      const waiting = sub?.status === "paused" && !!sub.activatesAt;
      const joined = !waiting && (sub?.status === "active" || sub?.status === "past_due") && !!sub.packageId;
      out.push({ userId: user.id, name: findProfileByUserId(user.id)?.fullName || user.email, membership: waiting ? "waiting" : joined ? "joined" : "none", finishedHow: usedUp ? "used up" : monthIds.has(purchase.id) ? "month over" : "6 weeks over" });
    }
  }
  // Those who still need a follow-up first.
  const order: Record<FinishedPassMembership, number> = { waiting: 0, none: 1, joined: 2 };
  return out.sort((a, b) => order[a.membership] - order[b.membership] || a.name.localeCompare(b.name));
}
