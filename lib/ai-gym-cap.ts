// A cap on how much AI a whole tenant gym can use (owner request 2026-11-25: a very large gym must never cost S&C money on AI).
//
// The shared pools in lib/ai-allowance.ts stop total spending, but they are shared by everyone, so one huge gym could use up what everyone else (S&C's own members
// included) was meant to have. This gives each tenant gym its own ceiling over any rolling 30 days, set by the size band it pays for (lib/tenant-pricing.ts), so a bigger
// gym gets a bigger share and the price it pays is meant to cover it.
//
// The numbers are the owner's, in euros, in the environment, one per band:
//   AI_TENANT_GYM_CAPS_EUR = {"b50":20,"b100":40,"b150":60,"b300":120,"b500":200,"b501":300}
// Unset (or not all six bands given as plain numbers): no per-gym cap, exactly as before. S&C's own gym (gymId null) is never capped by this. A tenant gym that has no band
// yet (not billed, or size-based pricing not switched on) is held to the SMALLEST band's cap, so an unpaid gym can never be the expensive one.
import { gymNotLive, paymentGateEnabled } from "@/lib/tenant-live";
import { AI_ALLOWANCE_WINDOW_MS, aiUsdPerEur } from "./ai-allowance";
import { creditState, aiTopUpEnabled } from "./ai-topup";
import { findAiTopUpDrawsByGymId, findAiTopUpsByGymId, findAllAiUsageLogs, findGymById, findUserById, findUsersInGym } from "./db";
import type { GymRecord } from "./gyms-schema";
import { TENANT_BANDS, type TenantBand } from "./tenant-pricing";

export type GymAiCaps = Record<TenantBand, number>;

export function parseGymAiCaps(raw: string | undefined | null): GymAiCaps | null {
  if (!raw || !raw.trim()) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const out: Partial<GymAiCaps> = {};
  for (const { key } of TENANT_BANDS) {
    const n = (value as Record<string, unknown>)[key];
    if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return null;
    out[key] = n;
  }
  return out as GymAiCaps;
}

/** The ceiling for one gym in USD (its size band's cap, or the smallest band's when it has no band yet), or null when no caps are set. */
export function gymAiCapUsd(gym: Pick<GymRecord, "platformBilling" | "aiCapEur">): number | null {
  if (typeof gym.aiCapEur === "number" && Number.isFinite(gym.aiCapEur) && gym.aiCapEur >= 0) return gym.aiCapEur * aiUsdPerEur();
  const caps = parseGymAiCaps(process.env.AI_TENANT_GYM_CAPS_EUR);
  if (!caps) return null;
  const band = gym.platformBilling?.band ?? TENANT_BANDS[0].key;
  return caps[band] * aiUsdPerEur();
}

/**
 * What everyone in a gym (members and staff) has spent on AI in the last 30 days, against the gym's ceiling. share is 0 to 1 and can pass 1 a little (calls in flight).
 * When top-ups are switched on and the gym has credit, the ceiling is the base allowance plus the credit still available plus the credit already used in the window
 * (lib/ai-topup.ts), so the bar refills when a gym tops up; credit says what percentage of it is left and when each top-up expires (never a euro amount).
 */
export function gymAiUsage(
  gymId: string,
  nowMs: number = Date.now()
): { spentUsd: number; capUsd: number; share: number; credit: { percentLeft: number; active: { percentLeft: number; expiresAt: string }[] } | null } | null {
  const gym = findGymById(gymId);
  if (!gym) return null;
  const baseUsd = gymAiCapUsd(gym);
  if (baseUsd === null) return null;
  const ids = new Set(findUsersInGym(gymId).map((u) => u.id));
  const since = nowMs - AI_ALLOWANCE_WINDOW_MS;
  const spentUsd = findAllAiUsageLogs().reduce((s, l) => (l.userId && ids.has(l.userId) && new Date(l.createdAt).getTime() >= since ? s + l.costUsd : s), 0);
  let capUsd = baseUsd;
  let credit: { percentLeft: number; active: { percentLeft: number; expiresAt: string }[] } | null = null;
  if (aiTopUpEnabled()) {
    const state = creditState(findAiTopUpsByGymId(gymId), findAiTopUpDrawsByGymId(gymId), nowMs, aiUsdPerEur(), AI_ALLOWANCE_WINDOW_MS);
    capUsd = baseUsd + state.availableUsd + state.usedInWindowUsd;
    if (state.active.length > 0) {
      // Only percentages leave this function: a gym that tops up EUR 100 sees "100% left", never the euro value of its credit.
      const pct = (left: number, bought: number) => (bought > 0 ? Math.max(0, Math.min(100, Math.round((left / bought) * 100))) : 0);
      credit = {
        percentLeft: pct(state.active.reduce((x, a) => x + a.remainingEur, 0), state.active.reduce((x, a) => x + a.creditEur, 0)),
        active: state.active.map((a) => ({ percentLeft: pct(a.remainingEur, a.creditEur), expiresAt: a.expiresAt })),
      };
    }
  }
  return { spentUsd, capUsd, share: capUsd > 0 ? spentUsd / capUsd : spentUsd > 0 ? 1 : 0, credit };
}

/** The gym ceiling that applies to a call made by this user, in USD (converted once, at the same cautious rate as the other AI budgets), or null when none applies. */
export function tenantGymAiCap(userId: string | null | undefined): { gymId: string; usd: number } | null {
  if (!userId) return null;
  const user = findUserById(userId);
  if (!user?.gymId) return null; // S&C's own gym, and platform accounts, are not capped here
  const gym = findGymById(user.gymId);
  // A gym that has not gone live (paid) yet has no AI at all (lib/tenant-live.ts, off by default).
  if (paymentGateEnabled() && gymNotLive(gym)) return { gymId: user.gymId, usd: 0 };
  const usd = gymAiCapUsd(gym ?? {});
  return usd === null ? null : { gymId: user.gymId, usd };
}
