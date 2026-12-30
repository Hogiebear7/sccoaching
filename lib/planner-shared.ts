import type { PlannerItemRecord } from "@/lib/db";

// Pure helpers for the social planner (Staff > Planner). No database access here, so the page's client component can use them too.

export type PlannerItem = PlannerItemRecord;

export const POST_FORMATS: Array<{ value: PlannerItem["format"]; label: string }> = [
  { value: "reel", label: "Reel" },
  { value: "carousel", label: "Carousel" },
  { value: "single", label: "Single picture" },
  { value: "story", label: "Story" },
];

export const POST_STATUSES: Array<{ value: PlannerItem["status"]; label: string; hint: string }> = [
  { value: "idea", label: "Idea", hint: "Just a thought so far" },
  { value: "drafted", label: "Drafted", hint: "Written, waiting for your OK" },
  { value: "approved", label: "Approved", hint: "You said yes, not scheduled yet" },
  { value: "scheduled", label: "Scheduled", hint: "Set up in Meta Business Suite" },
  { value: "posted", label: "Posted", hint: "Went out" },
];

export const DATE_CATEGORIES: Array<{ value: PlannerItem["category"]; label: string }> = [
  { value: "holiday", label: "Holiday or bank holiday" },
  { value: "offer", label: "Offer" },
  { value: "awareness", label: "Awareness day" },
  { value: "gym", label: "Gym" },
  { value: "business", label: "Business" },
];

/** Tailwind classes for a status chip (kept here so the month grid and list agree). */
export const STATUS_CLASS: Record<PlannerItem["status"], string> = {
  idea: "border border-dashed border-amber-500 bg-transparent text-foreground",
  drafted: "bg-amber-500/30 text-foreground",
  approved: "bg-sky-500/30 text-foreground",
  scheduled: "bg-primary text-primary-foreground",
  posted: "bg-emerald-500/30 text-foreground",
};

export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The focus for each month of 2027, from the planner PDF. Suggestions to confirm, not promises. */
export const MONTH_THEMES_2027: string[] = [
  "New year. First month EUR 60. Start here post and reel. Launch offer on.",
  "Launch offer ends 28 Feb (reminder posts). Over 50s and strength. Train with a friend.",
  "Mother's Day 7 Mar: Parent & Baby. St Patrick's Day 17 Mar. Spring routine reset.",
  "Easter 28 Mar to 5 Apr: holiday hours. Athletes: track and field season starts.",
  "Athletes and sport: in-season training. Bank holiday hours. Summer is coming.",
  "Father's Day 20 Jun. Summer routine: keep two to three sessions a week.",
  "Holiday-proof training. Parent & Baby in the summer. App tips.",
  "Back-to-routine build-up late August. Athletes: pre-season.",
  "Second new year: back to routine. Fresh first-month style offer if you want one.",
  "Over 50s focus. Strength for the long term. Clocks change at the end of the month.",
  "Winter training. Athletes: off-season strength block. Christmas hours notice.",
  "Christmas hours. Look back at the year (only with real numbers and member yes). Plan January.",
];

export function monthKey(year: number, month0: number): string {
  return `${year}-${String(month0 + 1).padStart(2, "0")}`;
}

export function isRealDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isRealTime(v: unknown): v is string {
  return typeof v === "string" && (v === "" || /^([01]\d|2[0-3]):[0-5]\d$/.test(v));
}

export interface GridDay {
  /** YYYY-MM-DD */
  date: string;
  day: number;
  inMonth: boolean;
}

/** The weeks of a month, Monday first, padded with the neighbouring months' days so every row has seven. */
export function monthGrid(year: number, month0: number): GridDay[][] {
  const first = new Date(Date.UTC(year, month0, 1));
  const lead = (first.getUTCDay() + 6) % 7; // Monday = 0
  const daysInMonth = new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
  const cells: GridDay[] = [];
  for (let i = 0; i < lead; i++) {
    const d = new Date(Date.UTC(year, month0, 1 - (lead - i)));
    cells.push({ date: d.toISOString().slice(0, 10), day: d.getUTCDate(), inMonth: false });
  }
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push({ date: new Date(Date.UTC(year, month0, day)).toISOString().slice(0, 10), day, inMonth: true });
  }
  let extra = 1;
  while (cells.length % 7 !== 0) {
    const d = new Date(Date.UTC(year, month0 + 1, extra++));
    cells.push({ date: d.toISOString().slice(0, 10), day: d.getUTCDate(), inMonth: false });
  }
  const weeks: GridDay[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** Items sorted by date, then time (no time sorts first), then title. */
export function sortItems(items: PlannerItem[]): PlannerItem[] {
  return items.slice().sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.title.localeCompare(b.title));
}

export function itemsOnDate(items: PlannerItem[], date: string): PlannerItem[] {
  return sortItems(items.filter((i) => i.date === date));
}

export function itemsInMonth(items: PlannerItem[], year: number, month0: number): PlannerItem[] {
  const prefix = monthKey(year, month0);
  return sortItems(items.filter((i) => i.date.startsWith(prefix)));
}

/** "Fri 1 Jan" from 2027-01-01. */
export function shortDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

export function statusLabel(s: PlannerItem["status"]): string {
  return POST_STATUSES.find((x) => x.value === s)?.label ?? s;
}

export function formatLabel(f: PlannerItem["format"]): string {
  return POST_FORMATS.find((x) => x.value === f)?.label ?? f;
}

/**
 * Plain text of what is coming up, from `fromDate` for `days` days. Written so it can be pasted straight into a chat with Claude, which
 * then knows what is planned, what is waiting for approval and what is already scheduled.
 */
export function planSummaryText(items: PlannerItem[], fromDate: string, days = 60): string {
  const from = new Date(`${fromDate}T00:00:00Z`);
  const to = new Date(from.getTime() + days * 86400000).toISOString().slice(0, 10);
  const upcoming = sortItems(items.filter((i) => i.date >= fromDate && i.date <= to));
  const lines = [`S&C social planner: ${fromDate} to ${to}`];
  if (upcoming.length === 0) lines.push("Nothing planned in this window.");
  for (const i of upcoming) {
    const when = `${shortDate(i.date)}${i.time ? ` ${i.time}` : ""}`;
    if (i.kind === "post") lines.push(`- ${when}: POST (${formatLabel(i.format)}, ${statusLabel(i.status)}) ${i.title}${i.notes ? `. Notes: ${i.notes}` : ""}`);
    else lines.push(`- ${when}: KEY DATE (${DATE_CATEGORIES.find((c) => c.value === i.category)?.label ?? i.category}) ${i.title}${i.notes ? `. ${i.notes}` : ""}`);
  }
  const waiting = upcoming.filter((i) => i.kind === "post" && (i.status === "idea" || i.status === "drafted"));
  lines.push("", `Waiting for approval: ${waiting.length}. Scheduled: ${upcoming.filter((i) => i.kind === "post" && i.status === "scheduled").length}.`);
  return lines.join("\n");
}
