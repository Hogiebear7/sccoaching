// Treatments at a workplace gym (physio, massage, barber and so on): types, form checks and the working out of free times. Safe to import
// from the browser. The rules that read or write the datastore are in lib/treatments.ts.
// Part of Workplace sign-ups: a gym has treatments only when that is unlocked and switched on, and it has added a treatment.

import { resolveColourInput, resolveDescriptionInput, resolvePlaceInput } from "./class-details";

export type FreeLimitPeriod = "week" | "month" | "year";

export interface TreatmentPrice {
  /** The workplace dropdown answer this price is for, or null when the gym asks no such question. */
  audience: string | null;
  /** 0 = free. An answer with no price here can't book. */
  cents: number;
}

export interface TimeWindow {
  from: string;
  to: string;
}

export interface TreatmentRecord {
  id: string;
  gymId: string;
  name: string;
  providerName: string;
  /** Emailed about bookings and cancellations. Providers don't sign in. */
  providerEmail: string;
  description: string | null;
  /** A room, or a link for an online session (lib/class-details.ts). */
  location: string | null;
  colour: string | null;
  durationMins: number;
  prices: TreatmentPrice[];
  freeLimit: { count: number; period: FreeLimitPeriod } | null;
  /** Hours that repeat every week; 0 = Sunday. */
  weekly: ({ day: number } & TimeWindow)[];
  /** One-off days, on top of the weekly hours. */
  dates: ({ date: string } & TimeWindow)[];
  /** Holidays and other days with nothing, first and last day included. */
  blocked: { from: string; to: string }[];
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TreatmentBookingRecord {
  id: string;
  gymId: string;
  treatmentId: string;
  userId: string;
  /** Copied at booking, so a later edit doesn't rewrite what was booked. */
  treatmentName: string;
  providerName: string;
  providerEmail: string;
  date: string;
  startTime: string;
  durationMins: number;
  location: string | null;
  priceCents: number;
  /** "held": the time is kept while the person is on the payment page. */
  status: "held" | "booked" | "cancelled";
  /** The notice needed for a refund, as it was when they booked. */
  noticeHours: number;
  holdExpiresAt: string | null;
  /** The gym's own Stripe account the money was paid into. Never the platform's. */
  account: string | null;
  paymentIntent: string | null;
  paidAt: string | null;
  cancelledAt: string | null;
  cancelledBy: "member" | "gym" | "system" | null;
  /** "due": we owe a refund and will keep trying until Stripe takes it. */
  refund: "none" | "due" | "refunded";
  refundedAt: string | null;
  createdAt: string;
}

export interface TreatmentSettings {
  /** Cancel at least this long before for an automatic refund. */
  noticeHours: number;
  /** The gym's own wording about cancelling, shown before booking. */
  policyNote: string;
}

export const DEFAULT_TREATMENT_SETTINGS: TreatmentSettings = { noticeHours: 24, policyNote: "" };
/** How far ahead a time can be booked. */
export const BOOKING_WINDOW_DAYS = 42;
const MAX_PRICE_CENTS = 100_000;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
export const timeOf = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const realDate = (value: unknown): value is string => typeof value === "string" && DATE.test(value) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

export const euro = (cents: number) => (cents === 0 ? "Free" : `€${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`);

/** What this person pays, or null when this treatment isn't offered to them. */
export function priceFor(treatment: Pick<TreatmentRecord, "prices">, answer: string | null): number | null {
  const match = treatment.prices.find((p) => p.audience === answer) ?? (answer === null ? undefined : treatment.prices.find((p) => p.audience === null));
  return match ? match.cents : null;
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The week (by its Monday), month or year a date falls in, for the free limit. */
export function periodKey(date: string, period: FreeLimitPeriod): string {
  if (period === "year") return date.slice(0, 4);
  if (period === "month") return date.slice(0, 7);
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((day + 6) % 7));
}

export interface BusyTime {
  date: string;
  startTime: string;
  durationMins: number;
}

export const overlaps = (a: BusyTime, b: BusyTime) =>
  a.date === b.date && minutesOf(a.startTime) < minutesOf(b.startTime) + b.durationMins && minutesOf(b.startTime) < minutesOf(a.startTime) + a.durationMins;

/** The free start times on one day: the weekly hours plus any one-off hours, less blocked days and times already taken. */
export function daySlots(treatment: Pick<TreatmentRecord, "weekly" | "dates" | "blocked" | "durationMins">, date: string, busy: BusyTime[]): string[] {
  if (treatment.blocked.some((b) => date >= b.from && date <= b.to)) return [];
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const windows: TimeWindow[] = [...treatment.weekly.filter((w) => w.day === weekday), ...treatment.dates.filter((d) => d.date === date)];
  const found = new Set<string>();
  for (const window of windows) {
    for (let m = minutesOf(window.from); m + treatment.durationMins <= minutesOf(window.to); m += treatment.durationMins) {
      const slot = { date, startTime: timeOf(m), durationMins: treatment.durationMins };
      if (!busy.some((b) => overlaps(slot, b))) found.add(slot.startTime);
    }
  }
  // Two sets of hours that don't line up mustn't offer two times that run into each other.
  const out: string[] = [];
  let free = 0;
  for (const time of [...found].sort()) {
    if (minutesOf(time) < free) continue;
    out.push(time);
    free = minutesOf(time) + treatment.durationMins;
  }
  return out;
}

type Checked<T> = { ok: true; value: T } | { ok: false; message: string };

function windowOf(row: Record<string, unknown>, durationMins: number): TimeWindow | null {
  const { from, to } = row;
  if (typeof from !== "string" || typeof to !== "string" || !TIME.test(from) || !TIME.test(to)) return null;
  return minutesOf(from) + durationMins <= minutesOf(to) ? { from, to } : null;
}

const rows = (input: unknown, max: number): Record<string, unknown>[] | null =>
  Array.isArray(input) && input.length <= max && input.every((r) => r && typeof r === "object") ? (input as Record<string, unknown>[]) : null;

export type TreatmentInput = Omit<TreatmentRecord, "id" | "gymId" | "createdAt" | "updatedAt">;

/** Checks the whole treatment form. `audiences` are the answers of the gym's price question, or empty when it has none. */
export function checkTreatment(input: unknown, audiences: string[]): Checked<TreatmentInput> {
  const bad = (message: string) => ({ ok: false as const, message });
  const body = (input ?? {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

  const name = text(body.name);
  if (!name || name.length > 80) return bad("Give the treatment a name (up to 80 characters).");
  const providerName = text(body.providerName);
  if (!providerName || providerName.length > 80) return bad("Say who gives the treatment (up to 80 characters).");
  const providerEmail = text(body.providerEmail).toLowerCase();
  if (providerEmail && (!EMAIL.test(providerEmail) || providerEmail.length > 200)) return bad("That provider email address isn't valid.");
  const durationMins = body.durationMins;
  if (typeof durationMins !== "number" || !Number.isInteger(durationMins) || durationMins < 5 || durationMins > 240) return bad("An appointment must be between 5 and 240 minutes.");

  const description = resolveDescriptionInput(body.description ?? null);
  if (!description.ok) return description;
  const location = resolvePlaceInput(body.location ?? null);
  if (!location.ok) return location;
  const colour = resolveColourInput(body.colour ?? null);
  if (!colour.ok) return colour;

  const priceRows = rows(body.prices, 40);
  if (!priceRows) return bad("Set a price.");
  const prices: TreatmentPrice[] = [];
  for (const row of priceRows) {
    const audience = row.audience === null || row.audience === "" ? null : String(row.audience);
    if (audiences.length > 0 ? !audience || !audiences.includes(audience) : audience !== null) return bad("A price is for an answer your gym no longer offers.");
    const cents = row.cents;
    if (typeof cents !== "number" || !Number.isInteger(cents) || cents < 0 || cents > MAX_PRICE_CENTS) return bad("A price must be between €0 and €1,000.");
    if (cents > 0 && cents < 50) return bad("A paid treatment must cost at least €0.50.");
    if (prices.some((p) => p.audience === audience)) return bad("Give each answer one price.");
    prices.push({ audience, cents });
  }
  if (prices.length === 0) return bad("Set at least one price (0 for free).");

  let freeLimit: TreatmentInput["freeLimit"] = null;
  if (body.freeLimit) {
    const { count, period } = body.freeLimit as Record<string, unknown>;
    if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 100 || !["week", "month", "year"].includes(String(period))) return bad("Set the free limit as a number from 1 to 100, per week, month or year.");
    freeLimit = { count, period: period as FreeLimitPeriod };
  }

  const weeklyRows = rows(body.weekly ?? [], 40);
  const dateRows = rows(body.dates ?? [], 200);
  const blockedRows = rows(body.blocked ?? [], 100);
  if (!weeklyRows || !dateRows || !blockedRows) return bad("Too many rows of hours or dates.");
  const weekly: TreatmentInput["weekly"] = [];
  for (const row of weeklyRows) {
    const window = windowOf(row, durationMins);
    if (!window || typeof row.day !== "number" || !Number.isInteger(row.day) || row.day < 0 || row.day > 6) return bad("Each weekly row needs a day, and a start and end time long enough for one appointment.");
    weekly.push({ day: row.day, ...window });
  }
  const dates: TreatmentInput["dates"] = [];
  for (const row of dateRows) {
    const window = windowOf(row, durationMins);
    if (!window || !realDate(row.date)) return bad("Each one-off day needs a date, and a start and end time long enough for one appointment.");
    dates.push({ date: row.date, ...window });
  }
  const blocked: TreatmentInput["blocked"] = [];
  for (const row of blockedRows) {
    const from = row.from;
    const to = row.to || row.from;
    if (!realDate(from) || !realDate(to) || to < from) return bad("Each blocked row needs a first day, and a last day that isn't before it.");
    blocked.push({ from, to });
  }

  return {
    ok: true,
    value: { name, providerName, providerEmail, description: description.value ?? null, location: location.value ?? null, colour: colour.value ?? null, durationMins, prices, freeLimit, weekly, dates, blocked, active: body.active !== false },
  };
}

export function checkTreatmentSettings(input: unknown): Checked<TreatmentSettings> {
  const body = (input ?? {}) as Record<string, unknown>;
  const noticeHours = body.noticeHours;
  if (typeof noticeHours !== "number" || !Number.isInteger(noticeHours) || noticeHours < 0 || noticeHours > 336) return { ok: false, message: "The notice must be a whole number of hours from 0 to 336." };
  const policyNote = typeof body.policyNote === "string" ? body.policyNote.replace(/\r\n?/g, "\n").trim() : "";
  if (policyNote.length > 600) return { ok: false, message: "Keep your cancellation wording under 600 characters." };
  return { ok: true, value: { noticeHours, policyNote } };
}

export function cancellationRule(noticeHours: number): string {
  return noticeHours === 0
    ? "Cancel any time before it starts for a full refund."
    : `Cancel at least ${noticeHours} hour${noticeHours === 1 ? "" : "s"} before for a full refund. Later cancellations and missed appointments aren't refunded.`;
}
