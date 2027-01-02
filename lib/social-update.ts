import { findSocialUpdate, type SocialUpdateRecord } from "@/lib/db";

// A gym's own social media figures for one month, typed in by its managers (Staff > Briefings, monthly) and shown as a short section in the monthly report email.
// Numbers come from Instagram and Facebook's own insights pages: this never connects to either. An empty month simply leaves the section out of the email.

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_COUNT = 100_000_000;
const MAX_HIGHLIGHT = 160;

export type SocialUpdateCheck =
  | { ok: true; month: string; posts: number | null; reach: number | null; newFollowers: number | null; highlight: string }
  | { ok: false; message: string };

function count(value: unknown, label: string): { ok: true; value: number | null } | { ok: false; message: string } {
  if (value === null || value === undefined || value === "") return { ok: true, value: null };
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > MAX_COUNT) return { ok: false, message: `${label} must be a whole number, or empty.` };
  return { ok: true, value };
}

export function checkSocialUpdateInput(body: unknown): SocialUpdateCheck {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.month !== "string" || !MONTH.test(b.month)) return { ok: false, message: "month must look like 2026-10." };
  const posts = count(b.posts, "Posts published");
  if (!posts.ok) return posts;
  const reach = count(b.reach, "People reached");
  if (!reach.ok) return reach;
  const newFollowers = count(b.newFollowers, "New followers");
  if (!newFollowers.ok) return newFollowers;
  const highlightRaw = b.highlight === undefined || b.highlight === null ? "" : b.highlight;
  if (typeof highlightRaw !== "string") return { ok: false, message: "The highlight must be text." };
  const highlight = highlightRaw.replace(/\s+/g, " ").trim();
  if (highlight.length > MAX_HIGHLIGHT) return { ok: false, message: `Keep the highlight to ${MAX_HIGHLIGHT} characters.` };
  return { ok: true, month: b.month, posts: posts.value, reach: reach.value, newFollowers: newFollowers.value, highlight };
}

export const isEmptySocialUpdate = (u: Pick<SocialUpdateRecord, "posts" | "reach" | "newFollowers" | "highlight">) =>
  u.posts === null && u.reach === null && u.newFollowers === null && u.highlight === "";

/** The lines for the email, or null when the gym entered nothing for the month. */
export function socialUpdateLines(gymId: string | null, month: string): { measure: string; value: string }[] | null {
  const u = findSocialUpdate(gymId, month);
  if (!u || isEmptySocialUpdate(u)) return null;
  const lines: { measure: string; value: string }[] = [];
  if (u.posts !== null) lines.push({ measure: "Posts published", value: u.posts.toLocaleString("en-IE") });
  if (u.reach !== null) lines.push({ measure: "People reached", value: u.reach.toLocaleString("en-IE") });
  if (u.newFollowers !== null) lines.push({ measure: "New followers", value: u.newFollowers.toLocaleString("en-IE") });
  if (u.highlight) lines.push({ measure: "Highlight", value: u.highlight });
  return lines;
}
