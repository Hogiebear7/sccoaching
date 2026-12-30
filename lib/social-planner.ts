import { randomUUID } from "node:crypto";

import { findStoredPlanner, updatePlanner } from "@/lib/db";
import { DATE_CATEGORIES, isRealDate, isRealTime, POST_FORMATS, POST_STATUSES, sortItems, type PlannerItem } from "@/lib/planner-shared";

// The social planner in Staff > Planner: posts (idea to posted) and key dates for S&C's own accounts. Platform operator only. It is a planning
// notebook: it never posts anything and never talks to Instagram or Facebook. Until staff first save a change, the built-in list below applies,
// so the page is useful on day one; the first edit writes the whole list into the datastore.

const MAX_ITEMS = 600;
const SEEDED_AT = "2026-12-31T00:00:00.000Z";

type Seed = Pick<PlannerItem, "title" | "date"> & Partial<Pick<PlannerItem, "time" | "format" | "status" | "category" | "notes">>;

function seedDate(i: number, d: Seed): PlannerItem {
  return { id: `seed-date-${i}`, kind: "date", title: d.title, date: d.date, time: "", format: "single", status: "idea", category: d.category ?? "holiday", caption: "", notes: d.notes ?? "", createdAt: SEEDED_AT, updatedAt: SEEDED_AT };
}

function seedPost(i: number, p: Seed): PlannerItem {
  return { id: `seed-post-${i}`, kind: "post", title: p.title, date: p.date, time: p.time ?? "", format: p.format ?? "single", status: p.status ?? "idea", category: "gym", caption: "", notes: p.notes ?? "", createdAt: SEEDED_AT, updatedAt: SEEDED_AT };
}

const KEY_DATES: Seed[] = [
  { date: "2027-01-01", title: "New Year's Day (bank holiday)", notes: "Check the holiday hours." },
  { date: "2027-02-01", title: "St Brigid's Day (bank holiday)", notes: "Check the holiday hours." },
  { date: "2027-02-01", title: "Google Play trader details due", category: "business", notes: "Trader status declaration in Play Console." },
  { date: "2027-02-28", title: "First-month EUR 60 launch offer ends", category: "offer", notes: "Reminder posts in the last week. Use the keyword FIRST while it is on." },
  { date: "2027-03-07", title: "Mother's Day (Ireland)", category: "awareness", notes: "Parent & Baby." },
  { date: "2027-03-08", title: "International Women's Day", category: "awareness" },
  { date: "2027-03-17", title: "St Patrick's Day (bank holiday)", notes: "Check the holiday hours." },
  { date: "2027-03-28", title: "Easter Sunday. Clocks go forward", notes: "Easter holiday hours 28 Mar to 5 Apr." },
  { date: "2027-03-29", title: "Easter Monday (bank holiday)", notes: "Check the holiday hours." },
  { date: "2027-05-03", title: "May bank holiday", notes: "Check the holiday hours." },
  { date: "2027-06-07", title: "June bank holiday", notes: "Check the holiday hours." },
  { date: "2027-06-20", title: "Father's Day", category: "awareness" },
  { date: "2027-08-02", title: "August bank holiday", notes: "Check the holiday hours." },
  { date: "2027-10-25", title: "October bank holiday", notes: "Check the holiday hours." },
  { date: "2027-10-31", title: "Clocks go back", category: "awareness" },
  { date: "2027-12-25", title: "Christmas Day (Saturday)", notes: "Post the Christmas hours notice in November." },
  { date: "2027-12-26", title: "St Stephen's Day (Sunday)", notes: "Check the holiday hours." },
  { date: "2027-01-18", title: "Blue Monday (popular hashtag day)", category: "awareness", notes: "Keep it light. Not a medical topic." },
  { date: "2027-02-09", title: "Pancake Tuesday", category: "awareness" },
  { date: "2027-02-14", title: "Valentine's Day (Sunday)", category: "awareness", notes: "Train with a partner or friend." },
  { date: "2027-03-26", title: "Good Friday", notes: "Easter holiday hours 28 Mar to 5 Apr. Check them." },
  { date: "2027-04-07", title: "World Health Day", category: "awareness", notes: "Health posts carry the general guidance line." },
  { date: "2027-04-30", title: "Last day of April: plan May", category: "business" },
  { date: "2027-06-02", title: "Global Running Day", category: "awareness", notes: "Athletes and 100m to 800m angle." },
  { date: "2027-06-21", title: "First day of summer", category: "awareness", notes: "Summer routine: two to three sessions a week." },
  { date: "2027-06-30", title: "Schools break for summer (approx.)", category: "awareness", notes: "Check the summer class times and hours. Confirm the dates nearer the time." },
  { date: "2027-07-01", title: "Mid-year check: plan the autumn", category: "business", notes: "Look at what worked, plan September." },
  { date: "2027-08-25", title: "Schools go back (approx.)", category: "awareness", notes: "Back-to-routine build-up. Confirm the dates nearer the time." },
  { date: "2027-09-01", title: "Second new year: fresh offer decision", category: "offer", notes: "Decide whether to run a first-month style offer." },
  { date: "2027-10-10", title: "World Mental Health Day", category: "awareness", notes: "General guidance line. No medical claims." },
  { date: "2027-10-18", title: "World Menopause Day", category: "awareness", notes: "Health post: needs the general guidance line." },
  { date: "2027-10-31", title: "Halloween", category: "awareness" },
  { date: "2027-11-01", title: "Post the Christmas hours notice", category: "business" },
  { date: "2027-11-26", title: "Black Friday", category: "offer", notes: "Only if an offer is agreed. Never reuse old offers." },
  { date: "2027-12-24", title: "Christmas Eve", notes: "Last-day-before-Christmas hours." },
  { date: "2027-12-31", title: "New Year's Eve: plan January 2028", category: "business" },
];

// January 2027: the posts already scheduled in Meta Business Suite, and the proposals still waiting for a yes.
const POSTS: Seed[] = [
  { date: "2027-01-01", time: "10:00", title: "Day one. Not day one hundred.", status: "scheduled" },
  { date: "2027-01-04", time: "19:00", title: "New year, a class to suit you", status: "scheduled" },
  { date: "2027-01-06", time: "19:00", title: "Your first week back, sorted", format: "carousel", status: "scheduled" },
  { date: "2027-01-08", time: "12:00", title: "First month EUR 60", format: "carousel", status: "scheduled", notes: "Comment FIRST." },
  { date: "2027-01-10", time: "17:00", title: "Parent & Baby and Over 50s, first class on us", status: "scheduled" },
  { date: "2027-01-11", title: "Keeping track is half the battle (app)", status: "scheduled" },
  { date: "2027-01-25", time: "19:00", title: "Still thinking about it? (EUR 60)", status: "scheduled" },
  { date: "2027-01-13", title: "Start here carousel", format: "carousel", status: "drafted", notes: "Draft is in Instagram Studio, start-here." },
  { date: "2027-01-15", title: "Start here reel (you film)", format: "reel" },
  { date: "2027-01-17", title: "Over 50s: proper strength training", format: "carousel" },
  { date: "2027-01-20", title: "Athletes: play like an athlete", format: "reel" },
  { date: "2027-01-22", title: "Parent & Baby: safe and relaxing", format: "carousel", notes: "No baby or child faces." },
  { date: "2027-01-27", title: "App: book in 10 seconds", format: "reel" },
  { date: "2027-01-29", title: "Last week of the month: offer reminder" },
  { date: "2027-01-03", title: "Before Monday: pick your sessions for the week", notes: "Two to three sessions is plenty." },
  { date: "2027-01-18", title: "Blue Monday? Book the session, not the mood", notes: "Light tone. If it mentions mood, add the general guidance line." },
  { date: "2027-01-24", title: "Week three: what a good week looks like", format: "carousel", notes: "Two to three sessions, not every day." },
  { date: "2027-01-31", title: "Month one done: what next?", format: "carousel", notes: "Reminder that the first-month offer runs to 28 Feb. Real numbers only with member consent." },
];

/** The built-in starting list: used while the planner has never been edited, and as the base for the first edit. */
export function defaultPlanner(): PlannerItem[] {
  return [...KEY_DATES.map((d, i) => seedDate(i, d)), ...POSTS.map((p, i) => seedPost(i, p))];
}

export function allPlannerItems(): PlannerItem[] {
  return sortItems(findStoredPlanner() ?? defaultPlanner());
}

export interface PlannerInput {
  id?: unknown;
  kind?: unknown;
  title?: unknown;
  date?: unknown;
  time?: unknown;
  format?: unknown;
  status?: unknown;
  category?: unknown;
  caption?: unknown;
  notes?: unknown;
}

type Checked = { ok: true; value: Omit<PlannerItem, "id" | "createdAt" | "updatedAt"> } | { ok: false; message: string };

function oneOf<T extends string>(v: unknown, allowed: Array<{ value: T }>, fallback: T): T {
  return allowed.some((a) => a.value === v) ? (v as T) : fallback;
}

export function checkPlannerInput(input: PlannerInput): Checked {
  const kind = input.kind === "date" ? "date" : "post";
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title) return { ok: false, message: "Give it a title." };
  if (title.length > 120) return { ok: false, message: "The title is too long (most 120 characters)." };
  if (!isRealDate(input.date)) return { ok: false, message: "Pick a real date." };
  const time = typeof input.time === "string" ? input.time.trim() : "";
  if (!isRealTime(time)) return { ok: false, message: "The time should look like 19:00." };
  const caption = typeof input.caption === "string" ? input.caption.trim() : "";
  if (caption.length > 2200) return { ok: false, message: "The caption is too long (most 2,200 characters)." };
  const notes = typeof input.notes === "string" ? input.notes.trim() : "";
  if (notes.length > 600) return { ok: false, message: "The notes are too long (most 600 characters)." };
  return {
    ok: true,
    value: {
      kind,
      title,
      date: input.date,
      time,
      format: oneOf(input.format, POST_FORMATS, "single"),
      status: oneOf(input.status, POST_STATUSES, "idea"),
      category: oneOf(input.category, DATE_CATEGORIES, "holiday"),
      caption,
      notes,
    },
  };
}

export type SaveResult = { ok: true; item: PlannerItem } | { ok: false; message: string; status: number };

/** Add an item, or change one when `id` is given. Validates, then writes the list as it is now. */
export function savePlannerItem(input: PlannerInput, now: Date = new Date()): SaveResult {
  const checked = checkPlannerInput(input);
  if (!checked.ok) return { ok: false, message: checked.message, status: 400 };
  const id = typeof input.id === "string" && input.id ? input.id : null;
  const stamp = now.toISOString();
  let result: SaveResult = { ok: false, message: "Could not save.", status: 500 };
  updatePlanner(defaultPlanner(), (current) => {
    const existing = id ? current.find((c) => c.id === id) : undefined;
    if (id && !existing) {
      result = { ok: false, message: "That item no longer exists.", status: 404 };
      return current;
    }
    if (!existing && current.length >= MAX_ITEMS) {
      result = { ok: false, message: "That's the most the planner holds. Delete some old items first.", status: 400 };
      return current;
    }
    const item: PlannerItem = existing ? { ...existing, ...checked.value, updatedAt: stamp } : { id: randomUUID(), ...checked.value, createdAt: stamp, updatedAt: stamp };
    result = { ok: true, item };
    return existing ? current.map((c) => (c.id === existing.id ? item : c)) : [...current, item];
  });
  return result;
}

export function deletePlannerItem(id: string): boolean {
  let found = false;
  updatePlanner(defaultPlanner(), (current) => {
    found = current.some((c) => c.id === id);
    return found ? current.filter((c) => c.id !== id) : current;
  });
  return found;
}
