// What a gym pays S&C depends on how big it is (owner decision 2026-11-25): up to 50 members, 51 to 100, 101 to 150, 151 to 300, 301 to 500, and more than 500, billed monthly or yearly. A "member" is
// a member account that has not been archived. (A gym of exactly 150 is in 101 to 150; exactly 500 is in 301 to 500.)
//
// The band a gym pays for in a period is set by the HIGHEST member count seen in the previous period (a daily snapshot, see lib/jobs/tenant-member-high-water.ts), not by the
// count on renewal day. So taking members off before the month ends and adding them back afterwards does not lower the band. The band can still go down, but only when the whole
// period stayed lower.
//
// This file is only the rules (pure). The Stripe price for each band and interval is configured in TENANT_PRICES (JSON, below); money is only ever set in Stripe.
import type { GymPlatformBilling } from "./gyms-schema";

export type TenantInterval = "month" | "year";
export type TenantBand = "b50" | "b100" | "b150" | "b300" | "b500" | "b501";

export const TENANT_BANDS: { key: TenantBand; label: string; maxMembers: number }[] = [
  { key: "b50", label: "Up to 50 members", maxMembers: 50 },
  { key: "b100", label: "51 to 100 members", maxMembers: 100 },
  { key: "b150", label: "101 to 150 members", maxMembers: 150 },
  { key: "b300", label: "151 to 300 members", maxMembers: 300 },
  { key: "b500", label: "301 to 500 members", maxMembers: 500 },
  { key: "b501", label: "More than 500 members", maxMembers: Number.POSITIVE_INFINITY },
];

export function bandForCount(count: number): TenantBand {
  const n = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  return (TENANT_BANDS.find((b) => n <= b.maxMembers) ?? TENANT_BANDS[TENANT_BANDS.length - 1]).key;
}

export function bandLabel(band: TenantBand): string {
  return TENANT_BANDS.find((b) => b.key === band)?.label ?? band;
}

export type TenantPriceMap = Record<TenantInterval, Record<TenantBand, string>>;

/**
 * TENANT_PRICES is JSON: {"month":{"b50":"price_...","b100":"price_...","b150":"price_...","b300":"price_...","b500":"price_...","b501":"price_..."},"year":{...same six...}}.
 * Returns null unless every one of the eight Stripe price ids is there and looks like a price id, so a half-filled setting never charges the wrong band.
 */
export function parseTenantPrices(raw: string | undefined | null): TenantPriceMap | null {
  if (!raw || !raw.trim()) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const out: Partial<TenantPriceMap> = {};
  for (const interval of ["month", "year"] as const) {
    const group = (value as Record<string, unknown> | null)?.[interval];
    if (!group || typeof group !== "object") return null;
    const bands: Partial<Record<TenantBand, string>> = {};
    for (const { key } of TENANT_BANDS) {
      const id = (group as Record<string, unknown>)[key];
      if (typeof id !== "string" || !/^price_[A-Za-z0-9]+$/.test(id)) return null;
      bands[key] = id;
    }
    out[interval] = bands as Record<TenantBand, string>;
  }
  return out as TenantPriceMap;
}

export function tenantPriceMap(): TenantPriceMap | null {
  return parseTenantPrices(process.env.TENANT_PRICES);
}

type HighWater = NonNullable<GymPlatformBilling["memberHighWater"]>;

/**
 * Records today's member count. The period's peak is the highest count that HELD ON TWO DAYS IN A ROW (the smaller of today's and yesterday's count), so a one-day spike does not
 * move a gym up a price band, but a number that stays does. `last` and `lastOn` remember the previous daily count; a second record on the same day is ignored so running the job twice
 * cannot count one day as two. Returns the same object when nothing changed.
 */
export function recordMemberCount(current: HighWater | undefined, count: number, today: string): HighWater {
  const n = Math.max(0, Math.floor(count));
  if (!current) return { peak: n, since: today, last: n, lastOn: today };
  if (current.lastOn === today) return current;
  const sustained = Math.min(n, current.last ?? n); // a row from before this rule has no `last`: treat yesterday as today, once
  const peak = Math.max(current.peak, sustained);
  return { ...current, peak, last: n, lastOn: today };
}

/** The band for the NEXT period: the highest sustained count this period, or the live count if that held since the last daily count and is higher. */
export function bandForNextPeriod(highWater: HighWater | undefined, liveCount: number): TenantBand {
  return bandForCount(Math.max(highWater?.peak ?? 0, Math.min(liveCount, highWater?.last ?? liveCount)));
}

export type BandNotice = "approach" | "crossed" | null;

/** Share of a band's limit at which a gym is told it is getting close. */
export const APPROACH_SHARE = 0.9;

function bandIndex(band: TenantBand): number {
  return TENANT_BANDS.findIndex((b) => b.key === band);
}

/**
 * Whether a gym on `currentBand` should be told something about its member count: "crossed" once the count is above the band's limit, "approach" once it is within the
 * last tenth of it (45 of 50, 90 of 100, 135 of 150, 270 of 300, 450 of 500). The top band has no limit, so it never gets either.
 */
export function bandNotice(currentBand: TenantBand, count: number): BandNotice {
  const band = TENANT_BANDS[bandIndex(currentBand)];
  if (!band || !Number.isFinite(band.maxMembers)) return null;
  if (count > band.maxMembers) return "crossed";
  return count >= Math.ceil(band.maxMembers * APPROACH_SHARE) ? "approach" : null;
}

/** The band after `band`, or null for the top one. */
export function nextBandAfter(band: TenantBand): TenantBand | null {
  return TENANT_BANDS[bandIndex(band) + 1]?.key ?? null;
}

/** The plain-English rule, used in every notice, email and on the subscription page so a gym owner is never surprised by it. */
export const BAND_RULE_TEXT =
  "Your plan follows the most members you had on two days in a row during your billing period, not the number on the day you pay. A single busy day does not move you up, but removing members before the end of the period does not lower it either. It only comes down when a whole period stayed lower.";

/** A new period starts from the members the gym has right now (not from zero, and not from the old peak). */
export function startNewPeriod(count: number, today: string): HighWater {
  const n = Math.max(0, Math.floor(count));
  return { peak: n, since: today, last: n, lastOn: today };
}
