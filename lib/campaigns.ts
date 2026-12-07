import { randomUUID } from "node:crypto";

import { findStoredCampaigns, updateCampaigns, type CampaignRecord } from "@/lib/db";
import { HOME_OFFERS } from "@/lib/homepage-content";
import { dublinDate, isValidOfferDate } from "@/lib/limited-offer";

// Homepage campaigns: the wording for a limited offer ("Christmas special", "Easter special", ...) shown between two Dublin dates, both included, and gone by itself after.
// The package that is sold stays the same one, with its own sale dates in Staff > Catalog; a campaign decides only what the homepage says. Until staff first save the
// list, the two built-in campaigns (HOME_OFFERS in lib/homepage-content.ts) apply, so nothing changes on the day this ships.

export const CAMPAIGN_CTA_HREF = "/signup";
const MAX_CAMPAIGNS = 60;

const SEEDED_AT = "2026-12-07T00:00:00.000Z";

/** The built-in campaigns: used while the list has never been edited, and as the starting point for the first edit. */
export function defaultCampaigns(): CampaignRecord[] {
  return HOME_OFFERS.map((o) => ({
    id: `builtin-${o.key}`,
    name: o.eyebrow,
    eyebrow: o.eyebrow,
    headline: o.headline,
    body: o.body,
    ctaLabel: o.cta.label,
    from: o.from,
    until: o.until,
    enabled: true,
    createdAt: SEEDED_AT,
    updatedAt: SEEDED_AT,
  }));
}

export function allCampaigns(): CampaignRecord[] {
  return (findStoredCampaigns() ?? defaultCampaigns()).slice().sort((a, b) => a.from.localeCompare(b.from));
}

/** "26 December" from 2026-12-26. */
export function longDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IE", { day: "numeric", month: "long", timeZone: "UTC" });
}

/** The campaign to show today (Dublin): enabled, and today is between its two dates. */
export function currentCampaign(list: CampaignRecord[], now: Date = new Date()): CampaignRecord | null {
  const today = dublinDate(now);
  return list.find((c) => c.enabled && today >= c.from && today <= c.until) ?? null;
}

export type CampaignStatus = "off" | "coming" | "live" | "finished";
export function campaignStatus(c: CampaignRecord, now: Date = new Date()): CampaignStatus {
  if (!c.enabled) return "off";
  const today = dublinDate(now);
  if (today < c.from) return "coming";
  if (today > c.until) return "finished";
  return "live";
}

export interface CampaignInput {
  id?: unknown;
  name?: unknown;
  eyebrow?: unknown;
  headline?: unknown;
  body?: unknown;
  ctaLabel?: unknown;
  from?: unknown;
  until?: unknown;
  enabled?: unknown;
}

type Checked = { ok: true; value: Omit<CampaignRecord, "id" | "createdAt" | "updatedAt"> } | { ok: false; message: string };

function text(v: unknown, label: string, max: number, required: boolean): { ok: true; value: string } | { ok: false; message: string } {
  const s = typeof v === "string" ? v.trim() : "";
  if (required && !s) return { ok: false, message: `${label} is needed.` };
  if (s.length > max) return { ok: false, message: `${label} is too long (most ${max} characters).` };
  return { ok: true, value: s };
}

export function checkCampaignInput(input: CampaignInput): Checked {
  const fields: Array<["name" | "eyebrow" | "headline" | "body" | "ctaLabel", string, number, boolean]> = [
    ["name", "The name", 60, true],
    ["eyebrow", "The small heading", 40, true],
    ["headline", "The headline", 120, true],
    ["body", "The text", 400, false],
    ["ctaLabel", "The button wording", 40, true],
  ];
  const out: Record<string, string> = {};
  for (const [key, label, max, required] of fields) {
    const r = text(input[key], label, max, required);
    if (!r.ok) return r;
    out[key] = r.value;
  }
  if (typeof input.from !== "string" || !isValidOfferDate(input.from)) return { ok: false, message: "Pick a real start date." };
  if (typeof input.until !== "string" || !isValidOfferDate(input.until)) return { ok: false, message: "Pick a real end date." };
  if (input.until < input.from) return { ok: false, message: "The end date can't be before the start date." };
  return {
    ok: true,
    value: { name: out.name, eyebrow: out.eyebrow, headline: out.headline, body: out.body, ctaLabel: out.ctaLabel, from: input.from, until: input.until, enabled: input.enabled !== false },
  };
}

/** The name of another switched-on campaign whose dates overlap, or null. Only one can show at a time, so overlaps are refused. */
export function overlapWith(list: CampaignRecord[], candidate: { id?: string; from: string; until: string; enabled: boolean }): string | null {
  if (!candidate.enabled) return null;
  const hit = list.find((c) => c.id !== candidate.id && c.enabled && c.from <= candidate.until && candidate.from <= c.until);
  return hit ? hit.name : null;
}

export type SaveResult = { ok: true; campaign: CampaignRecord } | { ok: false; message: string; status: number };

/** Add a campaign, or change one when `id` is given. Validates, refuses overlaps, then writes the list as it is now. */
export function saveCampaign(input: CampaignInput, now: Date = new Date()): SaveResult {
  const checked = checkCampaignInput(input);
  if (!checked.ok) return { ok: false, message: checked.message, status: 400 };
  const id = typeof input.id === "string" && input.id ? input.id : null;
  const stamp = now.toISOString();
  let result: SaveResult = { ok: false, message: "Could not save.", status: 500 };
  updateCampaigns(defaultCampaigns(), (current) => {
    const existing = id ? current.find((c) => c.id === id) : undefined;
    if (id && !existing) {
      result = { ok: false, message: "That campaign no longer exists.", status: 404 };
      return current;
    }
    if (!existing && current.length >= MAX_CAMPAIGNS) {
      result = { ok: false, message: "That's the most campaigns the list holds. Delete an old one first.", status: 400 };
      return current;
    }
    const clash = overlapWith(current, { id: existing?.id, from: checked.value.from, until: checked.value.until, enabled: checked.value.enabled });
    if (clash) {
      result = { ok: false, message: `These dates overlap "${clash}". Only one campaign can show at a time; change one of them or switch it off.`, status: 409 };
      return current;
    }
    const campaign: CampaignRecord = existing
      ? { ...existing, ...checked.value, updatedAt: stamp }
      : { id: randomUUID(), ...checked.value, createdAt: stamp, updatedAt: stamp };
    result = { ok: true, campaign };
    return existing ? current.map((c) => (c.id === existing.id ? campaign : c)) : [...current, campaign];
  });
  return result;
}

export function deleteCampaign(id: string): boolean {
  let found = false;
  updateCampaigns(defaultCampaigns(), (current) => {
    found = current.some((c) => c.id === id);
    return found ? current.filter((c) => c.id !== id) : current;
  });
  return found;
}
