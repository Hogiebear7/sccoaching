// The rules for workplace gyms (lib/workplace-shared.ts), in one place so the Membership page, checkout, booking, the Stripe webhooks and the
// starter spreadsheet can never disagree. SERVER-ONLY.
//
//   1. A member gives their details once and confirms them. Only the gym's coaches and admins can change them afterwards.
//   2. A price limited to one dropdown answer is shown to, and sold to, only people who gave that answer.
//   3. A new member books an induction before paying. A membership's first payment is taken on the induction date; a one-off price is paid straight away.
//   4. Until a coach ticks them as attending, they can't book anything else.
//   5. They are on the gym's starter list once they have attended AND paid; when their membership ends they are on its leavers list.
import { randomUUID } from "crypto";

import {
  createBooking,
  createNotification,
  deleteBooking,
  findBookingById,
  findBookingsByClassId,
  findBookingsByUserId,
  findClassById,
  findClasses,
  findGymById,
  findProfileByUserId,
  findPurchasesByUserId,
  findSubscriptionByUserId,
  findUserById,
  findWaitlistEntriesByClassId,
  findWorkplaceMember,
  findWorkplaceMembersByGym,
  saveWorkplaceMember,
  updateSubscription,
  updateWorkplaceMember,
  type BookingRecord,
  type ClassRecord,
  type MembershipBillingOptionRecord,
  type StoredUser,
} from "./db";
import { cancelProviderSubscription } from "./billing";
import { sendBookingConfirmationEmail } from "./booking-emails";
import { classStartDate, gymLocalDateString } from "./class-time";
import { isPlatformGym } from "./gym-payments";
import { sameGymAsStaff } from "./gym-scope";
import type { GymRecord } from "./gyms-schema";
import { parqIsCurrent, parqRequired } from "./parq";
import { purchasedPassBalance } from "./payments";
import { updateStripeTrialEnd } from "./providers/stripe";
import { audienceAllows, checkWorkplaceAnswers, type WorkplaceMemberRecord, type WorkplaceSettings } from "./workplace-shared";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Stripe needs a first payment at least 48 hours ahead to put it off. Closer than this, the payment is taken straight away. */
export const MIN_DELAY_BEFORE_FIRST_PAYMENT_MS = 49 * HOUR;
/** An induction booked without getting as far as paying is released after this long. */
export const UNPAID_HOLD_MS = DAY;
/** A renewal can arrive a little late; this long after the paid period ends before someone is called a leaver. */
const LAPSE_GRACE_MS = 3 * DAY;
const INDUCTION_WINDOW_DAYS = 90;

type Member = { id: string; gymId?: string | null; role?: string };

export function memberName(userId: string): string {
  return findProfileByUserId(userId)?.fullName || findUserById(userId)?.email || "Member";
}

/** Whether the platform operator has unlocked workplace sign-ups for this gym. Never S&C's own gym. */
export function workplaceUnlocked(gymId: string | null | undefined): boolean {
  return !!gymId && !isPlatformGym(gymId) && findGymById(gymId)?.workplaceAllowed === true;
}

/** The gym, when it has workplace sign-ups switched on. Never S&C's own gym. */
export function workplaceGym(gymId: string | null | undefined): (GymRecord & { workplace: WorkplaceSettings }) | null {
  if (!gymId || isPlatformGym(gymId)) return null;
  const gym = findGymById(gymId);
  return gym?.workplaceAllowed && gym.workplace?.enabled ? (gym as GymRecord & { workplace: WorkplaceSettings }) : null;
}

function recordFor(userId: string, gymId: string): WorkplaceMemberRecord | undefined {
  const record = findWorkplaceMember(userId);
  return record?.gymId === gymId ? record : undefined;
}

interface InductionBooking {
  booking: BookingRecord;
  classRecord: ClassRecord;
  startsAt: Date;
}

function inductionBookings(userId: string, settings: WorkplaceSettings): InductionBooking[] {
  if (!settings.inductionClassType) return [];
  const out: InductionBooking[] = [];
  for (const booking of findBookingsByUserId(userId)) {
    const classRecord = findClassById(booking.classId);
    if (!classRecord || classRecord.category !== settings.inductionClassType) continue;
    out.push({ booking, classRecord, startsAt: classStartDate(classRecord.date, classRecord.startTime) });
  }
  return out.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}

const attendedInduction = (userId: string, settings: WorkplaceSettings) => inductionBookings(userId, settings).find((b) => b.booking.attendedAt) ?? null;
export const upcomingInduction = (userId: string, settings: WorkplaceSettings, now = Date.now()) => inductionBookings(userId, settings).find((b) => !b.booking.attendedAt && b.startsAt.getTime() > now) ?? null;

/** Had already paid before the gym switched this on: they are asked for their details, but not to do an induction. */
function paidBefore(userId: string, iso: string | null): boolean {
  if (!iso) return false;
  const sub = findSubscriptionByUserId(userId);
  if (sub && sub.status !== "inactive" && sub.status !== "pending" && sub.createdAt < iso) return true;
  return findPurchasesByUserId(userId).some((p) => p.status === "paid" && p.createdAt < iso);
}

/** A new member who has not yet attended an induction. */
function needsInduction(member: Member, settings: WorkplaceSettings): boolean {
  if (member.role && member.role !== "member") return false;
  const record = member.gymId ? recordFor(member.id, member.gymId) : undefined;
  if (record?.startDate) return false;
  if (record ? record.inductionExempt : paidBefore(member.id, settings.enabledAt)) return false;
  return !attendedInduction(member.id, settings);
}

/** Why an induction stands in the way of booking this class, or null. */
export function inductionBlock(member: Member, classType: string): "induction_needed" | "induction_booking" | null {
  const gym = workplaceGym(member.gymId);
  if (!gym || !needsInduction(member, gym.workplace)) return null;
  return classType === gym.workplace.inductionClassType ? "induction_booking" : "induction_needed";
}

/** Whether this price may be shown to this person at all. */
export function priceOfferedTo(option: Pick<MembershipBillingOptionRecord, "audience">, member: Member): boolean {
  if (!option.audience) return true;
  const gym = workplaceGym(member.gymId);
  return audienceAllows(option.audience, gym?.workplace ?? null, gym ? recordFor(member.id, gym.id)?.answers ?? null : null);
}

export type PurchaseRule = { ok: true; firstPaymentAt: Date | null; needsInduction: boolean } | { ok: false; status: number; code: string; message: string };

/** What a workplace gym requires of a purchase, checked at checkout (hiding a price on the page is not what enforces it). */
export function workplacePurchaseRule(member: Member, option: MembershipBillingOptionRecord, now = Date.now()): PurchaseRule {
  const unavailable = { ok: false as const, status: 404, code: "not_available", message: "This option is not available." };
  const gym = workplaceGym(member.gymId);
  if (!gym || (member.role && member.role !== "member")) {
    return priceOfferedTo(option, member) ? { ok: true, firstPaymentAt: null, needsInduction: false } : unavailable;
  }
  const record = recordFor(member.id, gym.id);
  if (!record) return { ok: false, status: 409, code: "workplace_details", message: "Add and confirm your details on the Membership page first." };
  if (!priceOfferedTo(option, member)) return unavailable;
  if (!needsInduction(member, gym.workplace)) return { ok: true, firstPaymentAt: null, needsInduction: false };

  const induction = upcomingInduction(member.id, gym.workplace, now);
  if (!induction) return { ok: false, status: 409, code: "workplace_induction", message: "Pick your induction date first." };
  const sub = findSubscriptionByUserId(member.id);
  if (option.billingType === "recurring" && sub?.status === "active" && sub.billingOptionId && sub.billingOptionId !== option.id) {
    return { ok: false, status: 409, code: "workplace_switch", message: "You can change your membership after your induction." };
  }
  const delayed = option.billingType === "recurring" && induction.startsAt.getTime() - now >= MIN_DELAY_BEFORE_FIRST_PAYMENT_MS;
  return { ok: true, firstPaymentAt: delayed ? induction.startsAt : null, needsInduction: true };
}

/** Remembers the date Stripe was asked to take the first payment (or that it was taken straight away). */
export function noteFirstPaymentDate(userId: string, firstPaymentAt: Date | null) {
  updateWorkplaceMember(userId, () => ({ chargeOn: firstPaymentAt ? firstPaymentAt.toISOString() : null }));
}

/** A payment from this member went through. */
export function markWorkplacePaid(userId: string, now = new Date()) {
  updateWorkplaceMember(userId, (current) => ({ paidAt: current.paidAt ?? now.toISOString(), chargeOn: null }));
}

/** Whether this person's membership or passes are still alive, for the leavers list. */
export function hasGymAccess(userId: string, now = Date.now()): boolean {
  const user = findUserById(userId);
  if (!user || user.archivedAt) return false;
  const sub = findSubscriptionByUserId(userId);
  if (sub) {
    if (sub.status === "past_due" || sub.status === "paused") return true;
    if (sub.status === "active" && (!sub.currentPeriodEnd || new Date(sub.currentPeriodEnd).getTime() + LAPSE_GRACE_MS > now)) return true;
  }
  return purchasedPassBalance(userId, new Date(now)) > 0;
}

// ── Details ──────────────────────────────────────────────────────────────

export type Outcome<T = object> = ({ ok: true; message: string } & T) | { ok: false; status: number; message: string; code?: string };

function takenAnswer(gym: GymRecord & { workplace: WorkplaceSettings }, userId: string, answers: Record<string, string>): string | null {
  for (const q of gym.workplace.questions.filter((x) => x.onePerPerson)) {
    const mine = answers[q.id]?.toLowerCase();
    if (mine && findWorkplaceMembersByGym(gym.id).some((r) => r.userId !== userId && !r.removedName && r.answers[q.id]?.toLowerCase() === mine)) return q.label;
  }
  return null;
}

export function confirmDetails(member: Member, input: unknown, agreed: boolean, now = new Date()): Outcome {
  const gym = workplaceGym(member.gymId);
  if (!gym || (member.role && member.role !== "member")) return { ok: false, status: 404, message: "Your gym doesn't ask for these details." };
  if (recordFor(member.id, gym.id)) return { ok: false, status: 409, message: "Your details are already confirmed. Ask a coach if something is wrong." };
  const checked = checkWorkplaceAnswers(gym.workplace, input);
  if (!checked.ok) return { ok: false, status: 400, message: checked.message };
  if (!agreed) return { ok: false, status: 400, message: "Tick the box to confirm your details are correct." };
  const taken = takenAnswer(gym, member.id, checked.value);
  if (taken) return { ok: false, status: 409, message: `That ${taken.toLowerCase()} is already registered. Check it, or ask a coach.` };

  const exempt = paidBefore(member.id, gym.workplace.enabledAt);
  saveWorkplaceMember({
    userId: member.id,
    gymId: gym.id,
    answers: checked.value,
    confirmedAt: now.toISOString(),
    warningText: gym.workplace.warning,
    inductionExempt: exempt,
    changes: [],
    paidAt: exempt && hasGymAccess(member.id, now.getTime()) ? now.toISOString() : null,
  });
  return { ok: true, message: "Details confirmed." };
}

/** A coach or admin sets or corrects a member's details. Every change is recorded with who made it. The caller has checked both are in the same gym. */
export function staffSetDetails(staff: StoredUser, member: StoredUser, input: unknown, now = new Date()): Outcome {
  const gym = workplaceGym(member.gymId);
  if (!gym) return { ok: false, status: 404, message: "Workplace sign-ups are not switched on." };
  const checked = checkWorkplaceAnswers(gym.workplace, input);
  if (!checked.ok) return { ok: false, status: 400, message: checked.message };
  const taken = takenAnswer(gym, member.id, checked.value);
  if (taken) return { ok: false, status: 409, message: `Someone else already has that ${taken.toLowerCase()}.` };

  const existing = recordFor(member.id, gym.id);
  const changes = gym.workplace.questions
    .filter((q) => (existing?.answers[q.id] ?? "") !== checked.value[q.id])
    .map((q) => `${q.label}: ${existing?.answers[q.id] || "(empty)"} → ${checked.value[q.id]}`);
  if (changes.length === 0) return { ok: true, message: "Nothing changed." };

  const change = { at: now.toISOString(), byUserId: staff.id, byName: memberName(staff.id), changes };
  if (existing) {
    updateWorkplaceMember(member.id, (current) => ({ answers: { ...current.answers, ...checked.value }, changes: [...current.changes, change] }));
  } else {
    const exempt = paidBefore(member.id, gym.workplace.enabledAt);
    saveWorkplaceMember({
      userId: member.id,
      gymId: gym.id,
      answers: checked.value,
      confirmedAt: now.toISOString(),
      warningText: "",
      inductionExempt: exempt,
      changes: [change],
      paidAt: exempt && hasGymAccess(member.id, now.getTime()) ? now.toISOString() : null,
    });
  }
  const sub = findSubscriptionByUserId(member.id);
  const priceChanged = existing && gym.workplace.questions.some((q) => q.setsPrice && existing.answers[q.id] !== checked.value[q.id]);
  return {
    ok: true,
    message: priceChanged && sub && (sub.status === "active" || sub.status === "past_due")
      ? "Details saved. Their current membership price doesn't change by itself: change their membership if it is now wrong."
      : "Details saved.",
  };
}

// ── Inductions ───────────────────────────────────────────────────────────

const when = (date: Date) => date.toLocaleString("en-IE", { timeZone: "Europe/Dublin", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function spacesLeft(classRecord: ClassRecord): number {
  const offered = findWaitlistEntriesByClassId(classRecord.id).filter((e) => e.offerState === "offered").length;
  return classRecord.capacity - findBookingsByClassId(classRecord.id).length - offered;
}

export interface InductionSlot {
  classId: string;
  title: string;
  startsAt: string;
  label: string;
}

export function inductionSlots(member: Member, now = Date.now()): InductionSlot[] {
  const gym = workplaceGym(member.gymId);
  if (!gym) return [];
  return findClasses()
    .filter((c) => c.category === gym.workplace.inductionClassType && !!c.coachUserId && sameGymAsStaff({ gymId: gym.id }, c.coachUserId))
    .map((c) => ({ c, start: classStartDate(c.date, c.startTime) }))
    .filter(({ c, start }) => start.getTime() > now && start.getTime() < now + INDUCTION_WINDOW_DAYS * DAY && spacesLeft(c) > 0)
    .map(({ c, start }) => ({ classId: c.id, title: c.title, startsAt: start.toISOString(), label: when(start) }));
}

function tell(userId: string, title: string, body: string, key: string, now = new Date()) {
  createNotification({ id: randomUUID(), userId, type: "booking_confirmed", title, body, readAt: null, linkHref: "/dashboard/membership", dedupeKey: key, createdAt: now.toISOString() });
}

/** Cancels a first payment that has not been taken yet. False when Stripe could not be told, so nothing should be treated as cancelled. */
async function cancelScheduledPayment(userId: string): Promise<boolean> {
  const record = findWorkplaceMember(userId);
  if (!record?.chargeOn || new Date(record.chargeOn).getTime() <= Date.now()) return true;
  const sub = findSubscriptionByUserId(userId);
  // Still on Stripe's payment page: nothing to cancel yet. The date is kept, so a payment page finished later is cancelled by the next check.
  if (!sub || sub.status === "pending") return true;
  if (sub.provider === "stripe" && sub.providerSubscriptionId && sub.status !== "canceled") {
    const id = sub.providerSubscriptionId;
    const result = await cancelProviderSubscription({ provider: "stripe", providerSubscriptionId: id, stripeAccount: sub.providerAccountId ?? null });
    if (!result.ok) return false;
    updateSubscription(userId, (current) => (current.providerSubscriptionId === id ? { status: "canceled", updatedAt: new Date().toISOString() } : null));
  }
  updateWorkplaceMember(userId, () => ({ chargeOn: null }));
  return true;
}

/**
 * Keeps a first payment that is still to come in step with the induction: moved with it when the induction moves, cancelled when the induction
 * is taken off them before its date. An induction whose date has passed leaves the payment alone (not turning up does not cancel it).
 */
export async function reconcileFirstPayment(userId: string, now = Date.now()): Promise<"unchanged" | "moved" | "cancelled" | "failed"> {
  const record = findWorkplaceMember(userId);
  if (!record?.chargeOn) return "unchanged";
  const chargeAt = new Date(record.chargeOn).getTime();
  if (chargeAt <= now) {
    updateWorkplaceMember(userId, () => ({ chargeOn: null }));
    return "unchanged";
  }
  const sub = findSubscriptionByUserId(userId);
  if (!sub || sub.provider !== "stripe" || sub.status === "pending") return "unchanged";
  if (sub.status === "canceled") {
    updateWorkplaceMember(userId, () => ({ chargeOn: null }));
    return "unchanged";
  }
  const induction = record.induction;
  const booking = induction ? findBookingById(induction.bookingId) : undefined;
  const classRecord = booking ? findClassById(booking.classId) : undefined;
  if (!classRecord) {
    if (induction && new Date(induction.startsAt).getTime() <= now) return "unchanged";
    if (!(await cancelScheduledPayment(userId))) return "failed";
    updateWorkplaceMember(userId, () => ({ induction: null }));
    tell(userId, "Your induction was removed", "Your card will not be charged. Pick a new induction date on the Membership page.", `workplace:removed:${userId}:${record.chargeOn}`);
    return "cancelled";
  }
  const start = classStartDate(classRecord.date, classRecord.startTime);
  if (Math.abs(start.getTime() - chargeAt) < 60_000 || start.getTime() <= now + 60_000) return "unchanged";
  const subscriptionId = sub.providerSubscriptionId;
  if (!subscriptionId || !(await updateStripeTrialEnd(subscriptionId, Math.floor(start.getTime() / 1000), sub.providerAccountId ?? null))) return "failed";
  updateSubscription(userId, (current) => (current.providerSubscriptionId === subscriptionId ? { currentPeriodEnd: new Date(start.getTime() + DAY).toISOString(), updatedAt: new Date().toISOString() } : null));
  updateWorkplaceMember(userId, (current) => ({ chargeOn: start.toISOString(), induction: current.induction ? { ...current.induction, startsAt: start.toISOString() } : current.induction }));
  return "moved";
}

/** Books the member's induction, or moves it to another date. */
export async function bookInduction(member: StoredUser, classId: string, now = new Date()): Promise<Outcome> {
  const gym = workplaceGym(member.gymId);
  if (!gym || member.role !== "member") return { ok: false, status: 404, message: "Your gym doesn't use inductions." };
  const record = recordFor(member.id, gym.id);
  if (!record) return { ok: false, status: 409, code: "workplace_details", message: "Confirm your details first." };
  if (!needsInduction(member, gym.workplace)) return { ok: false, status: 409, message: "You don't need an induction." };

  const profile = findProfileByUserId(member.id);
  if (!profile?.emergencyContactName || !profile?.emergencyContactPhone) {
    return { ok: false, status: 403, code: "emergency_contact", message: "Add an emergency contact before booking your induction." };
  }
  if (parqRequired() && !parqIsCurrent(profile.parq)) {
    return { ok: false, status: 403, code: "parq_required", message: "Please complete the quick health check before booking your induction." };
  }

  const classRecord = findClassById(classId);
  if (!classRecord?.coachUserId || !sameGymAsStaff(member, classRecord.coachUserId) || classRecord.category !== gym.workplace.inductionClassType) {
    return { ok: false, status: 404, message: "That induction date is no longer available." };
  }
  const start = classStartDate(classRecord.date, classRecord.startTime);
  if (start.getTime() <= now.getTime()) return { ok: false, status: 409, message: "That induction has already started." };
  const mine = inductionBookings(member.id, gym.workplace);
  if (mine.some((b) => b.classRecord.id === classId)) return { ok: false, status: 409, message: "You're already booked on that induction." };
  if (spacesLeft(classRecord) <= 0) return { ok: false, status: 409, message: "That induction is full. Pick another date." };

  const booking: BookingRecord = { id: randomUUID(), classId, userId: member.id, attendedAt: null, noShowProcessedAt: null, createdAt: now.toISOString() };
  createBooking(booking);
  const previous = mine.filter((b) => !b.booking.attendedAt && b.startsAt.getTime() > now.getTime());
  for (const old of previous) deleteBooking(old.booking.id);
  updateWorkplaceMember(member.id, () => ({ induction: { bookingId: booking.id, classId, startsAt: start.toISOString(), bookedAt: now.toISOString() } }));
  sendBookingConfirmationEmail(member.id, classRecord);
  tell(member.id, "Induction booked", `Your induction is on ${when(start)}.`, `booking:${booking.id}:confirmation`, now);

  if ((await reconcileFirstPayment(member.id, now.getTime())) === "failed") {
    return { ok: true, message: "Induction booked. We couldn't move your payment date just now; we'll try again shortly." };
  }
  return { ok: true, message: previous.length > 0 ? "Induction moved." : "Induction booked." };
}

/** A coach booked a new member onto an induction: any first payment still to come follows it. */
export async function noteStaffInduction(userId: string, bookingId: string, classRecord: ClassRecord, now = new Date()) {
  const startsAt = classStartDate(classRecord.date, classRecord.startTime).toISOString();
  updateWorkplaceMember(userId, () => ({ induction: { bookingId, classId: classRecord.id, startsAt, bookedAt: now.toISOString() } }));
  await reconcileFirstPayment(userId, now.getTime());
}

export async function cancelInduction(member: StoredUser): Promise<Outcome> {
  const gym = workplaceGym(member.gymId);
  const upcoming = gym ? upcomingInduction(member.id, gym.workplace) : null;
  if (!gym || !upcoming) return { ok: false, status: 404, message: "You have no induction to cancel." };
  const hadPaymentToCome = !!findWorkplaceMember(member.id)?.chargeOn;
  if (!(await cancelScheduledPayment(member.id))) {
    return { ok: false, status: 502, message: "We couldn't cancel your payment just now, so nothing has changed. Try again in a few minutes." };
  }
  deleteBooking(upcoming.booking.id);
  updateWorkplaceMember(member.id, () => ({ induction: null }));
  const paid = !!findWorkplaceMember(member.id)?.paidAt;
  return {
    ok: true,
    message: paid ? "Induction cancelled. You have already paid: pick a new date, or ask your gym about your payment." : hadPaymentToCome ? "Induction cancelled. Your card will not be charged." : "Induction cancelled.",
  };
}

// ── Upkeep (run by the workplace job and before any list is shown) ───────

/** Releases inductions held by people who never got as far as paying. */
export function releaseUnpaidHolds(gym: GymRecord & { workplace: WorkplaceSettings }, now = Date.now()): number {
  let released = 0;
  for (const record of findWorkplaceMembersByGym(gym.id)) {
    const induction = record.induction;
    if (!induction || record.paidAt || record.inductionExempt || record.removedName) continue;
    if (now - new Date(induction.bookedAt).getTime() < UNPAID_HOLD_MS || new Date(induction.startsAt).getTime() <= now) continue;
    if (hasGymAccess(record.userId, now)) continue;
    const booking = findBookingById(induction.bookingId);
    if (!booking || booking.attendedAt) continue;
    deleteBooking(booking.id);
    updateWorkplaceMember(record.userId, () => ({ induction: null }));
    tell(record.userId, "Your induction place was released", "We didn't receive your payment details. Pick a date again on the Membership page.", `workplace:released:${booking.id}`);
    released++;
  }
  return released;
}

/** Brings the starter and leaver dates up to date. */
export function refreshStarters(gym: GymRecord & { workplace: WorkplaceSettings }, now = new Date()) {
  const today = gymLocalDateString(now);
  for (const record of findWorkplaceMembersByGym(gym.id)) {
    if (record.removedName) continue;
    const attended = attendedInduction(record.userId, gym.workplace);
    const access = hasGymAccess(record.userId, now.getTime());
    if (record.startDate) {
      // A tick taken back before the gym has been told: they have not started after all.
      const unticked = !record.startReportedAt && !record.inductionExempt && !attended && !!record.induction && !!findBookingById(record.induction.bookingId);
      if (unticked) updateWorkplaceMember(record.userId, () => ({ startDate: null, leftDate: null, leftReportedAt: null }));
      else if (!record.leftDate && !access) updateWorkplaceMember(record.userId, () => ({ leftDate: today }));
      else if (record.leftDate && access && record.paidAt) updateWorkplaceMember(record.userId, () => ({ leftDate: null, leftReportedAt: null, startReportedAt: null }));
    } else if ((attended || record.inductionExempt) && record.paidAt && access) {
      updateWorkplaceMember(record.userId, () => ({ startDate: attended ? attended.classRecord.date.slice(0, 10) : gymLocalDateString(new Date(record.confirmedAt)) }));
    }
  }
}

export interface UntickedInduction {
  bookingId: string;
  classId: string;
  userId: string;
  name: string;
  when: string;
}

/** Inductions that have started and have nobody's tick yet (the last 30 days). */
export function untickedInductions(gym: GymRecord & { workplace: WorkplaceSettings }, now = Date.now()): UntickedInduction[] {
  const out: (UntickedInduction & { at: number })[] = [];
  for (const record of findWorkplaceMembersByGym(gym.id)) {
    if (record.removedName || record.startDate || record.inductionExempt) continue;
    if (attendedInduction(record.userId, gym.workplace)) continue;
    for (const b of inductionBookings(record.userId, gym.workplace)) {
      const at = b.startsAt.getTime();
      if (at > now || at < now - 30 * DAY) continue;
      out.push({ bookingId: b.booking.id, classId: b.classRecord.id, userId: record.userId, name: memberName(record.userId), when: when(b.startsAt), at });
    }
  }
  return out.sort((a, b) => a.at - b.at).map(({ bookingId, classId, userId, name, when: label }) => ({ bookingId, classId, userId, name, when: label }));
}

// ── What the member's Membership page needs ──────────────────────────────

export interface MemberWorkplaceView {
  gymName: string;
  questions: WorkplaceSettings["questions"];
  warning: string;
  /** Null until they confirm. */
  details: { label: string; value: string }[] | null;
  needsInduction: boolean;
  induction: { label: string } | null;
  awaitingTick: boolean;
  slots: InductionSlot[];
  firstPaymentOn: string | null;
  hasPaid: boolean;
  missingEmergencyContact: boolean;
  /** Prices are shown only once the details are confirmed and, for a new member, an induction is booked. */
  showPrices: boolean;
}

export function memberWorkplaceView(member: Member, now = Date.now()): MemberWorkplaceView | null {
  const gym = workplaceGym(member.gymId);
  if (!gym || (member.role && member.role !== "member")) return null;
  const settings = gym.workplace;
  const record = recordFor(member.id, gym.id);
  const pending = needsInduction(member, settings);
  const upcoming = pending ? upcomingInduction(member.id, settings, now) : null;
  const profile = findProfileByUserId(member.id);
  const chargeOn = record?.chargeOn && new Date(record.chargeOn).getTime() > now && findSubscriptionByUserId(member.id)?.status === "active" ? record.chargeOn : null;
  return {
    gymName: gym.name,
    questions: settings.questions,
    warning: settings.warning,
    details: record ? settings.questions.map((q) => ({ label: q.label, value: record.answers[q.id] ?? "" })) : null,
    needsInduction: pending,
    induction: upcoming ? { label: when(upcoming.startsAt) } : null,
    awaitingTick: pending && !upcoming && inductionBookings(member.id, settings).some((b) => b.startsAt.getTime() <= now),
    slots: record && pending ? inductionSlots(member, now).filter((s) => s.classId !== upcoming?.classRecord.id) : [],
    firstPaymentOn: chargeOn ? when(new Date(chargeOn)) : null,
    hasPaid: !!record?.paidAt,
    missingEmergencyContact: !profile?.emergencyContactName || !profile?.emergencyContactPhone,
    showPrices: !!record && (!pending || !!upcoming),
  };
}

// ── What a staff member's view of one member needs ───────────────────────

export function staffWorkplaceView(member: Member) {
  const gym = workplaceGym(member.gymId);
  if (!gym || (member.role && member.role !== "member")) return null;
  const record = recordFor(member.id, gym.id);
  const day = (iso: string) => new Date(iso).toLocaleDateString("en-IE", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Dublin" });
  const status: string[] = [];
  if (needsInduction(member, gym.workplace)) {
    const upcoming = upcomingInduction(member.id, gym.workplace);
    status.push(upcoming ? `Induction booked for ${when(upcoming.startsAt)}.` : "Induction not done. They can't book classes yet.");
  }
  if (record?.chargeOn && new Date(record.chargeOn).getTime() > Date.now()) status.push(`First payment due ${day(record.chargeOn)}.`);
  if (record?.startDate) status.push(`Start date ${day(record.startDate)}.`);
  if (record?.leftDate) status.push(`Left ${day(record.leftDate)}. Remove their access.`);
  return { questions: gym.workplace.questions, answers: record?.answers ?? null, status, history: record?.changes ?? [] };
}
