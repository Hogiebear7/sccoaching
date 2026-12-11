import { resolveSubscriptionEntitlement } from "@/lib/membership-entitlement";

import { coachLabel } from "@/lib/coach-label";
import {
  findBookingsByClassId,
  findClassCategories,
  findClasses,
  findDeletedCategoryLabels,
  findProfileByUserId,
  findSubscriptionByUserId,
  findUserById,
  findWaitlistEntriesByClassId,
  type ClassCategoryRecord,
} from "./db";
import { placeForViewer } from "@/lib/class-details";
import { classStartMs } from "@/lib/class-time";
import { resolveBookingsForUser } from "./bookings";
import { sameGym } from "./gym-scope";
import { hasActiveMembership, membershipIsRequired } from "./membership";
import { bookingBlockLabel, bookingCover, isOpenEvent } from "./booking-cover";
import { purchasedPassBalance } from "./payments";
import { getCancellationCutoffHours } from "./scheduling";
import { remainingSessions } from "./scheduling-status";
import { memberTreatmentsView } from "./treatments";

export interface ScheduleClass {
  id: string;
  title: string;
  category: string;
  date: string;
  startTime: string;
  durationMins: number;
  capacity: number;
  coachEmail: string;
  imageUrl: string | null;
  imageAlt: string | null;
  description: string | null;
  /** The room, or (only once booked) the online link. */
  location: string | null;
  isOnline: boolean;
  colour: string | null;
  /** An event anyone registered with this workplace gym can book without a membership. */
  openToAll?: boolean;
  bookedCount: number;
  isBookedByMe: boolean;
  isWaitlistedByMe: boolean;
  waitlistPosition: number | null;
  waitlistOfferState: "queued" | "offered" | null;
  waitlistEntryId: string | null;
  offerExpiresAt: string | null;
  isFull: boolean;
  blockReason: string | null;
}

export interface ScheduleUpcomingBooking {
  bookingId: string;
  classId: string;
  title: string;
  category: string;
  date: string;
  startTime: string;
  durationMins: number;
  attended: boolean;
  description: string | null;
  /** The room or the online link: these are the member's own bookings. */
  location: string | null;
  colour: string | null;
}

// Past bookings carry the same shape as upcoming ones — `attended` only
// becomes meaningful once the class has happened, but keeping one shape
// means the mobile client can render both with one row component.
export type SchedulePastBooking = ScheduleUpcomingBooking;

export interface ScheduleData {
  classes: ScheduleClass[];
  categories: ClassCategoryRecord[];
  deletedLabels: Record<string, string>;
  remainingSessions: number | null;
  noActiveMembership: boolean;
  upcomingBookings: ScheduleUpcomingBooking[];
  pastBookings: SchedulePastBooking[];
  cancellationCutoffHours: number;
  /** There is something about treatments to show this person (their gym offers them, or they have an appointment). */
  offersTreatments: boolean;
}

// Single source of truth for the Schedule tab, shared by the web page
// (app/(dashboard)/dashboard/schedule/page.tsx) and the mobile JSON API
// (app/api/mobile/schedule/route.ts).
export function getScheduleData(userId: string | undefined): ScheduleData | null {
  const user = userId ? findUserById(userId) : undefined;
  const profile = user ? findProfileByUserId(user.id) : undefined;
  if (!user || !profile) return null;

  const subscription = user.role === "member" ? findSubscriptionByUserId(user.id) : undefined;
  const plan = resolveSubscriptionEntitlement(subscription);
  const remaining = plan && subscription ? remainingSessions(plan, subscription) : null;
  const noActiveMembership = user.role === "member" && membershipIsRequired(user) && !hasActiveMembership(user.id) && purchasedPassBalance(user.id) <= 0;

  const now = Date.now();

  const resolvedBookings = resolveBookingsForUser(user.id, now);
  const myBookedClassIds = new Set(resolvedBookings.map((b) => b.classId));

  const upcomingBookings: ScheduleUpcomingBooking[] = resolvedBookings
    .filter((b) => !b.isPast)
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime))
    .map((b) => ({
      bookingId: b.bookingId,
      classId: b.classId,
      title: b.title,
      category: b.category,
      date: b.date,
      startTime: b.startTime,
      durationMins: b.durationMins,
      attended: b.attended,
      description: b.description,
      location: b.location,
      colour: b.colour,
    }));

  const pastBookings: SchedulePastBooking[] = resolvedBookings
    .filter((b) => b.isPast)
    .sort((a, b) => b.date.localeCompare(a.date) || b.startTime.localeCompare(a.startTime))
    .map((b) => ({
      bookingId: b.bookingId,
      classId: b.classId,
      title: b.title,
      category: b.category,
      date: b.date,
      startTime: b.startTime,
      durationMins: b.durationMins,
      attended: b.attended,
      description: b.description,
      location: b.location,
      colour: b.colour,
    }));

  // Only classes in the viewer's own gym are listed. Ownership is class ->
  // coachUserId -> gym, compared with the session user's gym (gymId null is
  // the primary gym); a class whose coach can't be resolved is excluded (fail
  // closed). Filtering happens before any per-class booking/waitlist lookup,
  // so other gyms' classes contribute no data at all.
  const classes: ScheduleClass[] = findClasses()
    .filter((classRecord) => classStartMs(classRecord.date, classRecord.startTime) >= now)
    .map((classRecord) => ({ classRecord, coach: findUserById(classRecord.coachUserId) }))
    .filter(({ coach }) => !!coach && sameGym(user, coach))
    .map(({ classRecord, coach }) => {
      const bookedCount = findBookingsByClassId(classRecord.id).length;
      const isBookedByMe = myBookedClassIds.has(classRecord.id);
      const waitlist = findWaitlistEntriesByClassId(classRecord.id);
      const myEntry = waitlist.find((entry) => entry.userId === user.id);
      const isWaitlistedByMe = !!myEntry;
      const queuedEntries = waitlist.filter((e) => e.offerState === "queued");
      const waitlistPosition =
        myEntry?.offerState === "queued" ? queuedEntries.findIndex((e) => e.userId === user.id) + 1 : null;
      const waitlistOfferState =
        myEntry?.offerState === "offered" || myEntry?.offerState === "queued" ? myEntry.offerState : null;
      const waitlistEntryId = myEntry?.id ?? null;
      const offerExpiresAt = myEntry?.offerExpiresAt ?? null;

      const offeredCount = waitlist.filter((e) => e.offerState === "offered").length;
      const effectiveFull = bookedCount + offeredCount >= classRecord.capacity;

      const openEvent = isOpenEvent(user, classRecord);
      let blockReason: string | null = null;
      if (!openEvent && !isBookedByMe && !isWaitlistedByMe && user.role === "member") {
        // The same answer booking itself will give (lib/booking-cover.ts).
        const cover = noActiveMembership ? ({ ok: false, reason: "no_membership" } as const) : bookingCover(user, classRecord.category);
        if (!cover.ok) blockReason = bookingBlockLabel(cover);
      }

      return {
        id: classRecord.id,
        title: classRecord.title,
        category: classRecord.category,
        date: classRecord.date,
        startTime: classRecord.startTime,
        durationMins: classRecord.durationMins,
        capacity: classRecord.capacity,
        coachEmail: coachLabel(classRecord.coachUserId),
        imageUrl: classRecord.imageUrl ?? null,
        imageAlt: classRecord.imageAlt ?? null,
        description: classRecord.description ?? null,
        ...placeForViewer(classRecord.location, isBookedByMe),
        colour: classRecord.colour ?? null,
        openToAll: openEvent,
        bookedCount,
        isBookedByMe,
        isWaitlistedByMe,
        waitlistPosition,
        waitlistOfferState,
        waitlistEntryId,
        offerExpiresAt,
        isFull: effectiveFull,
        blockReason,
      };
    });

  return {
    classes,
    categories: findClassCategories(),
    deletedLabels: findDeletedCategoryLabels(),
    remainingSessions: remaining,
    noActiveMembership,
    upcomingBookings,
    pastBookings,
    cancellationCutoffHours: getCancellationCutoffHours(),
    offersTreatments: memberTreatmentsView(user) !== null,
  };
}
