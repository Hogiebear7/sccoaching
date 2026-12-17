// S&C's own training and nutrition guides, shown in the app's Resources area. They are fixed PDFs in private-guides (NOT in public, so they cannot be found or downloaded without signing in),
// so there is nothing to store and nothing a gym can edit. They carry the S&C name and logo, so only the primary gym's members are shown them.
// Owner decision 2026-12-17: no gym may put its own logo on them, so nobody can pass them off as their own.

import { createHmac, timingSafeEqual } from "crypto";
import path from "path";

import { getConfiguredSessionSecret } from "./app-config";

export interface Guide {
  id: string;
  title: string;
  topic: "Nutrition" | "Training" | "Recovery" | "Mindset";
  summary: string;
  /** The file in private-guides. */
  file: string;
}

export const GUIDES: readonly Guide[] = [
  { id: "energy-balance", title: "Energy balance, explained simply", topic: "Nutrition", summary: "Calories in and out, and how to check your targets against real life.", file: "01-energy-balance.pdf" },
  { id: "nutrient-timing", title: "Nutrient timing: what actually matters", topic: "Nutrition", summary: "Protein and carbs around training, without the myths.", file: "02-nutrient-timing.pdf" },
  { id: "periodisation", title: "Periodisation: planning your training year", topic: "Training", summary: "Linear, undulating and block plans, and when to back off.", file: "03-periodisation.pdf" },
  { id: "speed-training", title: "Speed training for everyone", topic: "Training", summary: "Acceleration, top speed and a simple starter session.", file: "04-speed-training.pdf" },
  { id: "velocity-based-training", title: "Velocity-based training: lifting by bar speed", topic: "Training", summary: "Using bar speed to pick loads and stop sets.", file: "05-velocity-based-training.pdf" },
  { id: "motivation", title: "Staying motivated, the practical way", topic: "Mindset", summary: "Choice, progress and belonging, and goals that help.", file: "06-motivation.pdf" },
  { id: "mobility-and-flexibility", title: "Mobility and flexibility", topic: "Recovery", summary: "Quick checks, what works, and how to warm up and cool down.", file: "07-mobility-and-flexibility.pdf" },
  { id: "eating-for-injury-recovery", title: "Eating well while you recover from injury", topic: "Nutrition", summary: "Protein, energy and nutrients that matter when you're injured.", file: "08-eating-for-injury-recovery.pdf" },
];

export function findGuide(id: string): Guide | undefined {
  return GUIDES.find((g) => g.id === id);
}

export function guideFilePath(guide: Guide): string {
  return path.join(process.cwd(), "private-guides", guide.file);
}

/** How long a link handed to the app stays valid. */
export const GUIDE_LINK_LIFETIME_MS = 15 * 60 * 1000;

function linkSignature(id: string, expires: number): string {
  const secret = getConfiguredSessionSecret();
  if (!secret) throw new Error("SESSION_SECRET environment variable is not set.");
  return createHmac("sha256", secret).update(`guide-link:${id}:${expires}`).digest("hex");
}

/** A short-lived link to one guide, for the app's in-app browser (which cannot send the member's sign-in). Made fresh each time the list is fetched. */
export function signedGuidePath(id: string, now = Date.now()): string {
  const expires = now + GUIDE_LINK_LIFETIME_MS;
  return `/api/guides/${encodeURIComponent(id)}?e=${expires}&s=${linkSignature(id, expires)}`;
}

export function verifyGuideLink(id: string, expires: string | null, signature: string | null, now = Date.now()): boolean {
  if (!expires || !signature || !/^\d{1,15}$/.test(expires) || !/^[0-9a-f]{64}$/.test(signature)) return false;
  const e = Number(expires);
  if (!Number.isFinite(e) || now >= e) return false;
  const expected = Buffer.from(linkSignature(id, e), "hex");
  const given = Buffer.from(signature, "hex");
  return expected.length === given.length && timingSafeEqual(expected, given);
}
