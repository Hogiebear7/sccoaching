// AI allowance top-ups: a tenant gym can buy extra AI credit. Pure rules only (no datastore, no clock of its own), so they can be tested exhaustively.
// The datastore side is in lib/db.ts (records, the spending check and settle) and the payment side in lib/tenant-subscription.ts and the tenant-billing webhook.
//
// Owner decisions (2026-11-30, docs: ai-topup-plan-2026-11-30.md):
//   - Amounts: preset EUR 10, 20, 50, or a custom whole-euro amount from EUR 5 to EUR 500. Charged by card, no VAT for now, no refunds.
//   - 75% of what the gym pays becomes AI credit. The gym is not shown that share (it sees what it paid and the credit it has).
//   - A top-up is valid until the END OF THE FOLLOWING 30-day cycle for that gym (cycles counted in 30-day blocks from the gym's first paid day). Anything unused then is lost.
//   - OFF BY DEFAULT: nothing here has any effect unless TENANT_AI_TOPUP_ENABLED is exactly "true".
//
// How credit meets the 30-day allowance (lib/ai-gym-cap.ts): a gym's ceiling for a call is its base allowance + the credit still available + the credit already used within the last 30 days.
// That last term matters because use that was paid for with credit is still counted in the gym's 30-day total until it ages out; without it the gym would be blocked early.
// Credit is only touched once use goes beyond the base allowance, and it is used soonest-to-expire first.

export const TOPUP_PRESETS_EUR = [10, 20, 50] as const;
export const TOPUP_MIN_EUR = 5;
export const TOPUP_MAX_EUR = 500;
/** The share of what the gym pays that becomes AI credit. */
export const TOPUP_CREDIT_SHARE = 0.75;
export const TOPUP_CYCLE_DAYS = 30;

const DAY_MS = 86_400_000;

export function aiTopUpEnabled(): boolean {
  return process.env.TENANT_AI_TOPUP_ENABLED === "true";
}

/** The smallest top-up in whole euros: EUR 5, unless the server setting TENANT_AI_TOPUP_MIN_EUR lowers it (a whole number from 1 to 5, for testing with a small real payment). It can never go above 5 or below 1. */
export function topUpMinEur(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.TENANT_AI_TOPUP_MIN_EUR);
  return Number.isInteger(n) && n >= 1 && n <= TOPUP_MIN_EUR ? n : TOPUP_MIN_EUR;
}

/** A top-up amount the gym may choose: a whole number of euros from the minimum to the maximum. */
export function validTopUpEur(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= topUpMinEur() && value <= TOPUP_MAX_EUR;
}

/** The credit, in euro cents, that a payment (in euro cents, before any VAT) buys. Rounded down to the cent so S&C never gives a fraction of a cent more than 75%. */
export function creditCentsFor(paidCents: number): number {
  return Math.floor(paidCents * TOPUP_CREDIT_SHARE);
}

/**
 * When credit bought now stops being valid: the end of the following 30-day cycle. Cycles are 30-day blocks counted from the gym's first paid day, so credit bought part-way through a
 * cycle lasts the rest of it and the whole next one. Returns an ISO timestamp, or null when the gym has not paid yet (no cycles to count from).
 */
export function topUpExpiresAt(firstPaidAt: string | undefined | null, nowMs: number): string | null {
  const first = firstPaidAt ? new Date(firstPaidAt).getTime() : NaN;
  if (!Number.isFinite(first) || nowMs < first) return null;
  const cycleLength = TOPUP_CYCLE_DAYS * DAY_MS;
  const cycleIndex = Math.floor((nowMs - first) / cycleLength);
  return new Date(first + cycleLength * (cycleIndex + 2)).toISOString();
}

export interface AiTopUp {
  id: string;
  gymId: string;
  /** The Stripe Checkout Session id of the payment: each payment adds credit once. */
  paymentRef: string;
  /** What the gym paid, in euro cents, before any VAT. */
  paidCents: number;
  /** The credit it bought, in euro cents. */
  creditCents: number;
  createdAt: string;
  expiresAt: string;
}

export interface AiTopUpDraw {
  id: string;
  gymId: string;
  /** Credit used, in US dollars (AI spend is measured in dollars; credit is converted at the same cautious rate as the allowance). */
  usd: number;
  createdAt: string;
}

export interface TopUpCreditState {
  /** Credit still usable now, in US dollars. */
  availableUsd: number;
  /** The same in euros. */
  availableEur: number;
  /** Credit already used within the last 30 days, in US dollars (still part of the gym's 30-day total). */
  usedInWindowUsd: number;
  /** Top-ups with credit left that has not expired, soonest-to-expire first. */
  /** What each still has left, and how much it bought to start with (for showing a percentage; the gym is never shown euro amounts of credit). */
  active: { id: string; remainingEur: number; creditEur: number; expiresAt: string }[];
}

/**
 * What credit a gym has left. Draws are replayed in time order; each is taken from the top-ups valid at that moment, soonest-to-expire first. What remains of top-ups that have not
 * expired is available; what remained of an expired one is lost.
 */
export function creditState(topUps: readonly AiTopUp[], draws: readonly AiTopUpDraw[], nowMs: number, usdPerEur: number, windowMs: number): TopUpCreditState {
  const remainingUsd = new Map<string, number>();
  for (const t of topUps) remainingUsd.set(t.id, (t.creditCents / 100) * usdPerEur);

  for (const d of [...draws].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const at = new Date(d.createdAt).getTime();
    let left = d.usd;
    const eligible = topUps
      .filter((t) => new Date(t.createdAt).getTime() <= at && new Date(t.expiresAt).getTime() > at && (remainingUsd.get(t.id) ?? 0) > 0)
      .sort((a, b) => a.expiresAt.localeCompare(b.expiresAt));
    for (const t of eligible) {
      if (left <= 1e-12) break;
      const have = remainingUsd.get(t.id) ?? 0;
      const take = Math.min(have, left);
      remainingUsd.set(t.id, have - take);
      left -= take;
    }
  }

  const active = topUps
    .filter((t) => new Date(t.expiresAt).getTime() > nowMs && (remainingUsd.get(t.id) ?? 0) > 1e-9)
    .sort((a, b) => a.expiresAt.localeCompare(b.expiresAt))
    .map((t) => ({ id: t.id, remainingEur: (remainingUsd.get(t.id) ?? 0) / usdPerEur, creditEur: t.creditCents / 100, expiresAt: t.expiresAt }));
  const availableUsd = active.reduce((s, t) => s + t.remainingEur * usdPerEur, 0);
  const since = nowMs - windowMs;
  const usedInWindowUsd = draws.reduce((s, d) => (new Date(d.createdAt).getTime() >= since ? s + d.usd : s), 0);
  return { availableUsd, availableEur: availableUsd / usdPerEur, usedInWindowUsd, active };
}

/** How much of one call's cost goes beyond the gym's base allowance (and so is paid from credit): the overflow after the call minus the overflow before it. */
export function overflowDrawUsd(spentBeforeUsd: number, costUsd: number, baseCapUsd: number): number {
  return Math.max(0, spentBeforeUsd + costUsd - baseCapUsd) - Math.max(0, spentBeforeUsd - baseCapUsd);
}
