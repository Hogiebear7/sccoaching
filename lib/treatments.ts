// The rules for treatments at a workplace gym (lib/treatments-shared.ts). SERVER-ONLY.
//
//   1. Anyone registered with the gym can book, with or without a gym membership, once they have confirmed their workplace details.
//   2. They pay the price for their own answer. A paid time is held while they are on Stripe's page and is theirs once payment arrives.
//   3. Money goes to the gym's own Stripe account only. A time that can't be given after payment is refunded by itself.
//   4. Cancelled with enough notice: refunded automatically. Cancelled by the gym: refunded unless staff say otherwise.
//   5. A refund that fails stays "due" and is tried again until it goes through.
import { randomUUID } from "crypto";

import { placeForViewer } from "./class-details";
import { classStartMs, gymLocalDateString } from "./class-time";
import {
  createNotification,
  createTreatmentBooking,
  deleteTreatment,
  findGymById,
  findProfileByUserId,
  findTreatment,
  findTreatmentBooking,
  findTreatmentBookings,
  findTreatmentBookingsByGym,
  findTreatmentBookingsByUser,
  findTreatmentsByGym,
  findUserById,
  findWorkplaceMember,
  saveGym,
  saveTreatment,
  updateTreatmentBooking,
  type StoredUser,
} from "./db";
import { gymCheckoutAccount, stripeConnectEnabled } from "./gym-stripe";
import { createStripeTreatmentCheckout, refundStripePayment } from "./providers/stripe";
import { sendTreatmentEmails } from "./treatment-emails";
import {
  addDays,
  BOOKING_WINDOW_DAYS,
  checkTreatment,
  checkTreatmentSettings,
  daySlots,
  DEFAULT_TREATMENT_SETTINGS,
  euro,
  overlaps,
  periodKey,
  priceFor,
  type BusyTime,
  type TreatmentBookingRecord,
  type TreatmentRecord,
  type TreatmentSettings,
} from "./treatments-shared";
import { memberName, workplaceGym, workplaceUnlocked, type Outcome } from "./workplace";
import { paymentsNotReady } from "./workplace-settings";
import { priceQuestion } from "./workplace-shared";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Stripe's payment page closes after 31 minutes; the time is kept a little longer so a last-second payment still lands. */
const HOLD_MS = 35 * MINUTE;
/** An appointment can't be booked less than this long before it starts. */
const LATEST_BOOKING_MS = HOUR;

export const startsAt = (b: Pick<TreatmentBookingRecord, "date" | "startTime">) => classStartMs(b.date, b.startTime);
const providerKey = (t: { providerEmail: string; providerName: string }) => (t.providerEmail || t.providerName).toLowerCase();
const takesTime = (b: TreatmentBookingRecord, now: number) => b.status === "booked" || (b.status === "held" && !!b.holdExpiresAt && Date.parse(b.holdExpiresAt) > now);
const when = (b: Pick<TreatmentBookingRecord, "date" | "startTime">) =>
  new Date(startsAt(b)).toLocaleString("en-IE", { timeZone: "Europe/Dublin", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function treatmentSettings(gymId: string): TreatmentSettings {
  return findGymById(gymId)?.treatmentSettings ?? DEFAULT_TREATMENT_SETTINGS;
}

/** Whether this gym's people are shown treatments to book. */
export function treatmentsOpen(gymId: string | null | undefined): boolean {
  const gym = workplaceGym(gymId);
  return !!gym && findTreatmentsByGym(gym.id).some((t) => t.active);
}

/** The person's answer to the question that sets prices, or null when the gym asks none. */
function priceAnswer(userId: string, gymId: string): string | null {
  const gym = workplaceGym(gymId);
  const question = gym ? priceQuestion(gym.workplace) : null;
  return question ? findWorkplaceMember(userId)?.answers[question.id] ?? null : null;
}

/** Times the provider, or the person booking, is already taken. */
function busyTimes(gymId: string, treatment: TreatmentRecord, userId: string, now: number): BusyTime[] {
  const key = providerKey(treatment);
  // Their own unfinished payment doesn't count: it gives the time back as soon as they book again.
  return findTreatmentBookingsByGym(gymId).filter((b) => takesTime(b, now) && !(b.userId === userId && b.status === "held") && (providerKey(b) === key || b.userId === userId));
}

function freeDays(treatment: TreatmentRecord, userId: string, now: number): { date: string; times: string[] }[] {
  const busy = busyTimes(treatment.gymId, treatment, userId, now);
  const today = gymLocalDateString(new Date(now));
  const days: { date: string; times: string[] }[] = [];
  for (let i = 0; i <= BOOKING_WINDOW_DAYS; i++) {
    const date = addDays(today, i);
    const times = daySlots(treatment, date, busy).filter((time) => classStartMs(date, time) > now + LATEST_BOOKING_MS);
    if (times.length > 0) days.push({ date, times });
  }
  return days;
}

const cancelledLate = (b: TreatmentBookingRecord) => b.cancelledBy === "member" && !!b.cancelledAt && Date.parse(b.cancelledAt) > startsAt(b) - b.noticeHours * HOUR;

/** Whether another free booking of this treatment on this date would pass the gym's limit. A late cancellation still counts. */
function overFreeLimit(treatment: TreatmentRecord, userId: string, date: string, now: number): boolean {
  const limit = treatment.freeLimit;
  if (!limit) return false;
  const wanted = periodKey(date, limit.period);
  const used = findTreatmentBookingsByUser(userId).filter(
    (b) => b.treatmentId === treatment.id && b.priceCents === 0 && periodKey(b.date, limit.period) === wanted && (takesTime(b, now) || (b.status === "cancelled" && cancelledLate(b)))
  ).length;
  return used >= limit.count;
}

function tell(userId: string, title: string, body: string, key: string) {
  createNotification({ id: randomUUID(), userId, type: "booking_confirmed", title, body, readAt: null, linkHref: "/dashboard/treatments", dedupeKey: key, createdAt: new Date().toISOString() });
}

function announceBooked(booking: TreatmentBookingRecord) {
  tell(booking.userId, "Appointment booked", `${booking.treatmentName} with ${booking.providerName}, ${when(booking)}.`, `treatment:${booking.id}:booked`);
  sendTreatmentEmails("booked", booking);
}

export async function bookTreatment(member: StoredUser, input: unknown, now = new Date()): Promise<Outcome<{ checkoutUrl?: string }>> {
  const gym = workplaceGym(member.gymId);
  if (!gym || member.role !== "member") return { ok: false, status: 404, message: "Your gym doesn't offer treatments." };
  const record = findWorkplaceMember(member.id);
  if (record?.gymId !== gym.id) return { ok: false, status: 409, code: "workplace_details", message: "Confirm your details first." };

  const { treatmentId, date, startTime, priceCents } = (input ?? {}) as Record<string, unknown>;
  const treatment = typeof treatmentId === "string" ? findTreatment(treatmentId) : undefined;
  if (!treatment || treatment.gymId !== gym.id || !treatment.active) return { ok: false, status: 404, message: "That treatment is no longer available." };
  const price = priceFor(treatment, priceAnswer(member.id, gym.id));
  if (price === null) return { ok: false, status: 403, message: "That treatment isn't offered to you." };
  if (priceCents !== price) return { ok: false, status: 409, message: `The price is now ${euro(price)}. Check it and book again.` };

  const nowMs = now.getTime();
  // One payment page at a time: an unfinished one of theirs gives its time back.
  for (const held of findTreatmentBookingsByUser(member.id).filter((b) => b.status === "held")) {
    updateTreatmentBooking(held.id, (b) => (b.status === "held" ? { status: "cancelled", cancelledAt: now.toISOString(), cancelledBy: "system", holdExpiresAt: null } : null));
  }

  const day = freeDays(treatment, member.id, nowMs).find((d) => d.date === date);
  if (!day || typeof startTime !== "string" || !day.times.includes(startTime)) return { ok: false, status: 409, message: "That time has just gone. Pick another." };
  if (price === 0 && overFreeLimit(treatment, member.id, day.date, nowMs)) {
    return { ok: false, status: 409, message: `You can book this free ${treatment.freeLimit!.count === 1 ? "once" : `${treatment.freeLimit!.count} times`} a ${treatment.freeLimit!.period}.` };
  }

  const account = price > 0 && stripeConnectEnabled() ? gymCheckoutAccount(gym.id) : null;
  if (price > 0 && !account) return { ok: false, status: 409, message: `${gym.name} can't take card payments just now. Ask them to book you in.` };

  const booking: TreatmentBookingRecord = {
    id: randomUUID(),
    gymId: gym.id,
    treatmentId: treatment.id,
    userId: member.id,
    treatmentName: treatment.name,
    providerName: treatment.providerName,
    providerEmail: treatment.providerEmail,
    date: day.date,
    startTime,
    durationMins: treatment.durationMins,
    location: treatment.location,
    priceCents: price,
    status: price === 0 ? "booked" : "held",
    noticeHours: treatmentSettings(gym.id).noticeHours,
    holdExpiresAt: price === 0 ? null : new Date(nowMs + HOLD_MS).toISOString(),
    account,
    paymentIntent: null,
    paidAt: null,
    cancelledAt: null,
    cancelledBy: null,
    refund: "none",
    refundedAt: null,
    createdAt: now.toISOString(),
  };
  createTreatmentBooking(booking);

  if (price === 0) {
    announceBooked(booking);
    return { ok: true, message: "Booked. We've emailed you the details." };
  }

  const session = await createStripeTreatmentCheckout({
    amountCents: price,
    productName: `${treatment.name} with ${treatment.providerName}, ${when(booking)}`,
    bookingId: booking.id,
    customerEmail: member.email,
    account: account!,
    expiresAt: Math.floor(nowMs / 1000) + 31 * 60,
    fromApp: (input as { fromApp?: unknown } | null)?.fromApp === true,
  });
  if (!session.ok) {
    updateTreatmentBooking(booking.id, () => ({ status: "cancelled", cancelledAt: new Date().toISOString(), cancelledBy: "system", holdExpiresAt: null }));
    console.warn("[treatments] payment page failed:", session.message);
    return { ok: false, status: 502, message: "We couldn't open the payment page. Please try again." };
  }
  return { ok: true, message: "Taking you to payment.", checkoutUrl: session.checkoutUrl };
}

// ── Refunds and cancellations ────────────────────────────────────────────

/** Makes a refund that is owed. True once it has been made. */
export async function attemptRefund(bookingId: string, now = new Date()): Promise<boolean> {
  const booking = findTreatmentBooking(bookingId);
  if (!booking || booking.refund !== "due" || !booking.paymentIntent || !booking.account) return booking?.refund === "refunded";
  // A new key each day: Stripe repeats a failed answer for the same key for a day. It never refunds more than was paid.
  const ok = await refundStripePayment(booking.paymentIntent, booking.account, `trefund:${booking.id}:${now.toISOString().slice(0, 10)}`);
  if (ok) updateTreatmentBooking(booking.id, () => ({ refund: "refunded", refundedAt: new Date().toISOString() }));
  return ok;
}

async function cancel(booking: TreatmentBookingRecord, by: "member" | "gym", refund: boolean, now: Date) {
  const owed = refund && !!booking.paidAt;
  const cancelled = updateTreatmentBooking(booking.id, (b) =>
    b.status === "cancelled" ? null : { status: "cancelled", cancelledAt: now.toISOString(), cancelledBy: by, holdExpiresAt: null, refund: owed ? "due" : b.refund }
  )!;
  const refunded = owed ? await attemptRefund(booking.id, now) : false;
  if (booking.status === "booked") {
    tell(booking.userId, "Appointment cancelled", `${booking.treatmentName}, ${when(booking)}.${owed ? ` Your ${euro(booking.priceCents)} is being refunded.` : ""}`, `treatment:${booking.id}:cancelled`);
    sendTreatmentEmails("cancelled", cancelled, { by, refunding: owed });
  }
  return { owed, refunded };
}

const refundWords = (owed: boolean, refunded: boolean, cents: number) =>
  !owed ? "" : refunded ? ` ${euro(cents)} has been refunded; it takes a few days to arrive.` : ` ${euro(cents)} will be refunded; we'll keep trying until it goes through.`;

export async function cancelOwnTreatment(member: StoredUser, bookingId: unknown, now = new Date()): Promise<Outcome> {
  const booking = typeof bookingId === "string" ? findTreatmentBooking(bookingId) : undefined;
  if (!booking || booking.userId !== member.id || booking.status === "cancelled") return { ok: false, status: 404, message: "That appointment isn't there to cancel." };
  if (startsAt(booking) <= now.getTime()) return { ok: false, status: 409, message: "That appointment has already started." };
  const inTime = startsAt(booking) - now.getTime() >= booking.noticeHours * HOUR;
  const { owed, refunded } = await cancel(booking, "member", inTime, now);
  const late = !inTime && booking.paidAt ? " It was too close to the time for a refund." : "";
  return { ok: true, message: `Cancelled.${late}${refundWords(owed, refunded, booking.priceCents)}` };
}

/** Staff of the gym cancel an appointment (with or without a refund), or refund one already cancelled or past. */
export async function staffTreatmentAction(gymId: string | null | undefined, input: unknown, now = new Date()): Promise<Outcome> {
  const { bookingId, action } = (input ?? {}) as Record<string, unknown>;
  const booking = typeof bookingId === "string" ? findTreatmentBooking(bookingId) : undefined;
  if (!workplaceUnlocked(gymId) || !booking || booking.gymId !== gymId) return { ok: false, status: 404, message: "Appointment not found." };

  if (action === "cancel_refund" || action === "cancel_keep") {
    if (booking.status === "cancelled") return { ok: false, status: 409, message: "That appointment is already cancelled." };
    const { owed, refunded } = await cancel(booking, "gym", action === "cancel_refund", now);
    return { ok: true, message: `Cancelled and the person has been told.${refundWords(owed, refunded, booking.priceCents)}` };
  }
  if (action === "refund") {
    if (!booking.paidAt || booking.refund === "refunded") return { ok: false, status: 409, message: "There is nothing to refund." };
    if (booking.status === "booked" && startsAt(booking) > now.getTime()) return { ok: false, status: 409, message: "Cancel the appointment to refund it." };
    updateTreatmentBooking(booking.id, () => ({ refund: "due" }));
    const refunded = await attemptRefund(booking.id, now);
    return { ok: true, message: refundWords(true, refunded, booking.priceCents).trim() };
  }
  return { ok: false, status: 400, message: "Unknown action." };
}

// ── Payments arriving from the gym's own Stripe account ──────────────────

/** Handles an event about an appointment's payment. Null when the event is about something else. The signature has been verified. */
export async function applyTreatmentStripeEvent(
  event: { type: string; data: { object: Record<string, unknown> } },
  source: { account: string; gymId: string },
  now = new Date()
): Promise<{ message: string } | null> {
  const object = event.data.object;
  const metadata = (object.metadata ?? {}) as Record<string, unknown>;
  const intent = typeof object.payment_intent === "string" ? object.payment_intent : null;
  const id = typeof metadata.treatment_booking_id === "string" ? metadata.treatment_booking_id : null;
  const booking = id ? findTreatmentBooking(id) : event.type === "charge.refunded" && intent ? findTreatmentBookings().find((b) => b.paymentIntent === intent) : undefined;
  if (!booking) return id ? { message: "No matching appointment." } : null;
  // A gym controls its own account: nothing from it may reach another gym's appointments.
  if (booking.gymId !== source.gymId || booking.account !== source.account) return { message: "No matching appointment." };

  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    if (object.payment_status !== "paid" || booking.paidAt || !intent) return { message: "Nothing to do." };
    const stillFree =
      booking.status === "held" &&
      startsAt(booking) > now.getTime() &&
      object.amount_total !== undefined &&
      object.amount_total === booking.priceCents &&
      !findTreatmentBookingsByGym(booking.gymId).some((b) => b.id !== booking.id && takesTime(b, now.getTime()) && providerKey(b) === providerKey(booking) && overlaps(b, booking));
    const paid = updateTreatmentBooking(booking.id, () =>
      stillFree
        ? { status: "booked", paidAt: now.toISOString(), paymentIntent: intent, holdExpiresAt: null }
        : { status: "cancelled", paidAt: now.toISOString(), paymentIntent: intent, holdExpiresAt: null, cancelledAt: now.toISOString(), cancelledBy: "system", refund: "due" }
    )!;
    if (stillFree) {
      announceBooked(paid);
      return { message: "Appointment booked." };
    }
    await attemptRefund(paid.id, now);
    tell(paid.userId, "That time had gone", `${paid.treatmentName}, ${when(paid)}: your ${euro(paid.priceCents)} is being refunded. Please pick another time.`, `treatment:${paid.id}:gone`);
    sendTreatmentEmails("gone", paid);
    return { message: "Time no longer free; refunding." };
  }
  if (event.type === "checkout.session.expired" || event.type === "checkout.session.async_payment_failed") {
    updateTreatmentBooking(booking.id, (b) => (b.status === "held" ? { status: "cancelled", cancelledAt: now.toISOString(), cancelledBy: "system", holdExpiresAt: null } : null));
    return { message: "Held time released." };
  }
  if (event.type === "charge.refunded" && object.refunded === true) {
    updateTreatmentBooking(booking.id, (b) => (b.refund === "refunded" ? null : { refund: "refunded", refundedAt: now.toISOString() }));
    return { message: "Refund noted." };
  }
  return { message: "Nothing to do." };
}

/** Run by the scheduled job: gives back times held for unfinished payments, and tries owed refunds again. */
export async function sweepTreatments(now = new Date()): Promise<{ released: number; refunded: number; failed: number }> {
  let released = 0;
  let refunded = 0;
  let failed = 0;
  for (const b of [...findTreatmentBookings()]) {
    if (b.status === "held" && b.holdExpiresAt && Date.parse(b.holdExpiresAt) < now.getTime()) {
      updateTreatmentBooking(b.id, (c) => (c.status === "held" ? { status: "cancelled", cancelledAt: now.toISOString(), cancelledBy: "system", holdExpiresAt: null } : null));
      released++;
    } else if (b.refund === "due") {
      if (await attemptRefund(b.id, now)) refunded++;
      else failed++;
    }
  }
  return { released, refunded, failed };
}

// ── The gym's own set-up ─────────────────────────────────────────────────

export function saveGymTreatment(gymId: string | null | undefined, input: unknown, now = new Date()): Outcome<{ id: string }> {
  if (!workplaceUnlocked(gymId)) return { ok: false, status: 404, message: "Treatments aren't available for this gym." };
  const gym = findGymById(gymId!)!;
  if (!gym.workplace) return { ok: false, status: 409, message: "Set up Workplace sign-ups first." };
  const { id } = (input ?? {}) as Record<string, unknown>;
  const existing = typeof id === "string" && id ? findTreatment(id) : undefined;
  if (typeof id === "string" && id && existing?.gymId !== gym.id) return { ok: false, status: 404, message: "Treatment not found." };

  const checked = checkTreatment(input, priceQuestion(gym.workplace)?.options ?? []);
  if (!checked.ok) return { ok: false, status: 400, message: checked.message };
  if (checked.value.active && checked.value.prices.some((p) => p.cents > 0)) {
    const notReady = paymentsNotReady(gym.id);
    if (notReady) return { ok: false, status: 409, message: notReady };
  }
  const record: TreatmentRecord = { ...checked.value, id: existing?.id ?? randomUUID(), gymId: gym.id, createdAt: existing?.createdAt ?? now.toISOString(), updatedAt: now.toISOString() };
  saveTreatment(record);
  return { ok: true, id: record.id, message: existing ? "Saved. Appointments already booked are not changed or emailed." : "Treatment added." };
}

export function removeGymTreatment(gymId: string | null | undefined, id: unknown): Outcome {
  const existing = typeof id === "string" ? findTreatment(id) : undefined;
  if (!workplaceUnlocked(gymId) || existing?.gymId !== gymId) return { ok: false, status: 404, message: "Treatment not found." };
  if (findTreatmentBookingsByGym(existing!.gymId).some((b) => b.treatmentId === existing!.id)) return { ok: false, status: 409, message: "This treatment has appointments on record. Switch it off instead." };
  deleteTreatment(existing!.id);
  return { ok: true, message: "Treatment removed." };
}

export function saveGymTreatmentSettings(gymId: string | null | undefined, input: unknown, now = new Date()): Outcome {
  if (!workplaceUnlocked(gymId)) return { ok: false, status: 404, message: "Treatments aren't available for this gym." };
  const checked = checkTreatmentSettings(input);
  if (!checked.ok) return { ok: false, status: 400, message: checked.message };
  saveGym({ ...findGymById(gymId!)!, treatmentSettings: checked.value, updatedAt: now.toISOString() });
  return { ok: true, message: "Saved. It applies to bookings made from now on." };
}

// ── What the pages show ──────────────────────────────────────────────────

export interface MemberTreatment {
  id: string;
  name: string;
  providerName: string;
  description: string | null;
  location: string | null;
  isOnline: boolean;
  colour: string | null;
  durationMins: number;
  priceCents: number;
  freeLimit: TreatmentRecord["freeLimit"];
  days: { date: string; times: string[] }[];
}

export interface MemberAppointment {
  id: string;
  name: string;
  providerName: string;
  startsAt: string;
  label: string;
  durationMins: number;
  location: string | null;
  priceCents: number;
  status: "held" | "booked" | "cancelled";
  /** What cancelling now would do with the money. */
  refundIfCancelled: boolean;
  paid: boolean;
  refund: TreatmentBookingRecord["refund"];
  upcoming: boolean;
}

export interface MemberTreatmentsView {
  gymName: string;
  noticeHours: number;
  policyNote: string;
  hasDetails: boolean;
  treatments: MemberTreatment[];
  appointments: MemberAppointment[];
}

/** Null when there is nothing about treatments to show this person. */
export function memberTreatmentsView(member: StoredUser, now = Date.now()): MemberTreatmentsView | null {
  if (member.role !== "member" || !workplaceUnlocked(member.gymId)) return null;
  const gym = findGymById(member.gymId!)!;
  const mine = findTreatmentBookingsByUser(member.id).filter((b) => b.gymId === gym.id);
  const open = treatmentsOpen(gym.id);
  if (!open && mine.length === 0) return null;
  const settings = treatmentSettings(gym.id);
  const hasDetails = findWorkplaceMember(member.id)?.gymId === gym.id;
  const answer = priceAnswer(member.id, gym.id);

  const treatments = !open || !hasDetails ? [] : findTreatmentsByGym(gym.id)
    .filter((t) => t.active)
    .flatMap((t) => {
      const price = priceFor(t, answer);
      if (price === null) return [];
      const place = placeForViewer(t.location, false);
      return [{ id: t.id, name: t.name, providerName: t.providerName, description: t.description, location: place.location, isOnline: place.isOnline, colour: t.colour, durationMins: t.durationMins, priceCents: price, freeLimit: t.freeLimit, days: freeDays(t, member.id, now) }];
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const appointments = mine
    .filter((b) => (b.status === "booked" ? startsAt(b) > now - 30 * 24 * HOUR : b.status === "held" ? takesTime(b, now) : !!b.paidAt && startsAt(b) > now - 30 * 24 * HOUR))
    .sort((a, b) => startsAt(a) - startsAt(b))
    .map((b) => ({
      id: b.id,
      name: b.treatmentName,
      providerName: b.providerName,
      startsAt: new Date(startsAt(b)).toISOString(),
      label: when(b),
      durationMins: b.durationMins,
      location: placeForViewer(b.location, b.status === "booked").location,
      priceCents: b.priceCents,
      status: b.status,
      refundIfCancelled: !!b.paidAt && startsAt(b) - now >= b.noticeHours * HOUR,
      paid: !!b.paidAt,
      refund: b.refund,
      upcoming: b.status !== "cancelled" && startsAt(b) > now,
    }));

  return { gymName: gym.name, noticeHours: settings.noticeHours, policyNote: settings.policyNote, hasDetails, treatments, appointments };
}

export interface StaffAppointment {
  id: string;
  name: string;
  providerName: string;
  person: string;
  email: string;
  label: string;
  priceCents: number;
  status: "held" | "booked" | "cancelled";
  paid: boolean;
  refund: TreatmentBookingRecord["refund"];
  upcoming: boolean;
}

/** The gym's appointments for its own admin: those to come, soonest first, then the last 60 days, newest first. */
export function staffAppointments(gymId: string, now = Date.now()): StaffAppointment[] {
  const list = findTreatmentBookingsByGym(gymId).filter((b) => (takesTime(b, now) || !!b.paidAt || b.status === "booked") && startsAt(b) > now - 60 * 24 * HOUR);
  const upcoming = (b: TreatmentBookingRecord) => b.status !== "cancelled" && startsAt(b) > now;
  return list
    .sort((a, b) => (upcoming(a) !== upcoming(b) ? (upcoming(a) ? -1 : 1) : upcoming(a) ? startsAt(a) - startsAt(b) : startsAt(b) - startsAt(a)))
    .map((b) => {
      const known = findUserById(b.userId);
      return {
        id: b.id,
        name: b.treatmentName,
        providerName: b.providerName,
        person: known ? memberName(b.userId) : "Deleted account",
        email: known ? findProfileByUserId(b.userId)?.email || known.email : "",
        label: when(b),
        priceCents: b.priceCents,
        status: b.status,
        paid: !!b.paidAt,
        refund: b.refund,
        upcoming: upcoming(b),
      };
    });
}
