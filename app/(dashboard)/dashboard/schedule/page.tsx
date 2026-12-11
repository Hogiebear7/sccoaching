import { resolveSubscriptionEntitlement } from "@/lib/membership-entitlement";
import { coachLabel } from "@/lib/coach-label";
import { placeForViewer } from "@/lib/class-details";
import { cookies } from "next/headers";

import {
  findBookingsByClassId,
  findClassCategories,
  findClasses,
  findDeletedCategoryLabels,
  findProfileByUserId,
  findSubscriptionByUserId,
  findUserById,
  findWaitlistEntriesByClassId,
} from "@/lib/db";
import { resolveBookingsForUser } from "@/lib/bookings";
import { sameGym } from "@/lib/gym-scope";
import { hasActiveMembership, membershipIsRequired } from "@/lib/membership";
import { bookingBlockLabel, bookingCover, isOpenEvent } from "@/lib/booking-cover";
import { purchasedPassBalance } from "@/lib/payments";
import { getCancellationCutoffHours } from "@/lib/scheduling";
import { remainingSessions } from "@/lib/scheduling-status";
import { verifySession } from "@/lib/session";
import { treatmentsOpen } from "@/lib/treatments";
import { ScheduleView } from "./ScheduleView";

export default async function DashboardSchedulePage() {
  const cookieStore = await cookies();
  const userId = verifySession(cookieStore.get("session")?.value)?.userId ?? null;
  const user = userId ? findUserById(userId) : undefined;
  const profile = user ? findProfileByUserId(user.id) : undefined;

  if (!user || !profile) {
    return (
      <div className="space-y-8">
        <div>
          <h1 className="text-headline text-[40px]">Schedule</h1>
        </div>
        <div className="surface-card p-5">
          <p className="text-sm text-muted-foreground">
            We couldn&apos;t load profile data for this account. Try logging out and back in.
          </p>
        </div>
      </div>
    );
  }

  const subscription = user.role === "member" ? findSubscriptionByUserId(user.id) : undefined;
  const plan = resolveSubscriptionEntitlement(subscription);
  const remaining = plan && subscription ? remainingSessions(plan, subscription) : null;
  const noActiveMembership =
    user.role === "member" && membershipIsRequired(user) && !hasActiveMembership(user.id) && purchasedPassBalance(user.id) <= 0;

  // Server component: rendered once per request, so reading the clock here is
  // intentional (bookings are resolved against "now" for this response).
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();

  const resolvedBookings = resolveBookingsForUser(user.id, now);
  const myBookedClassIds = new Set(resolvedBookings.map((b) => b.classId));

  const upcomingBookings = resolvedBookings
    .filter((b) => !b.isPast)
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));

  // Only classes in the member's own gym are listed. Ownership is class ->
  // coachUserId -> gym, compared with the session user's gym (gymId null is the
  // primary gym); a class whose coach can't be resolved is excluded (fail
  // closed). This runs before any per-class booking/waitlist lookup, so other
  // gyms' classes contribute no data to the page props. Mirrors
  // lib/schedule-data.ts (the mobile counterpart).
  const classes = findClasses()
    .filter(
      (classRecord) => new Date(`${classRecord.date}T${classRecord.startTime}`).getTime() >= now
    )
    .map((classRecord) => ({ classRecord, coach: findUserById(classRecord.coachUserId) }))
    .filter(({ coach }) => !!coach && sameGym(user, coach))
    .map(({ classRecord, coach }) => {
      const bookedCount = findBookingsByClassId(classRecord.id).length;
      const isBookedByMe = myBookedClassIds.has(classRecord.id);

      const waitlist = findWaitlistEntriesByClassId(classRecord.id); // active only
      const myEntry = waitlist.find((entry) => entry.userId === user.id);
      const isWaitlistedByMe = !!myEntry;
      // Position is only meaningful while queued; offered members have already
      // been "served" and their slot is held separately.
      const queuedEntries = waitlist.filter((e) => e.offerState === "queued");
      const waitlistPosition =
        myEntry?.offerState === "queued"
          ? queuedEntries.findIndex((e) => e.userId === user.id) + 1
          : null;
      const waitlistOfferState =
        myEntry?.offerState === "offered" || myEntry?.offerState === "queued"
          ? myEntry.offerState
          : null;
      const waitlistEntryId = myEntry?.id ?? null;
      const offerExpiresAt = myEntry?.offerExpiresAt ?? null;

      // Open offers hold slots — count them against capacity for direct-booking
      // and join-waitlist checks.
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
        ...classRecord,
        openToAll: openEvent,
        // Never send an online link to the browser of someone who is not booked in.
        ...placeForViewer(classRecord.location, isBookedByMe),
        coachEmail: coachLabel(classRecord.coachUserId),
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

  return (
    <ScheduleView
      offersTreatments={user.role === "member" && treatmentsOpen(user.gymId)}
      classes={classes}
      categories={findClassCategories()}
      deletedLabels={findDeletedCategoryLabels()}
      remainingSessions={remaining}
      noActiveMembership={noActiveMembership}
      upcomingBookings={upcomingBookings}
      cancellationCutoffHours={getCancellationCutoffHours()}
    />
  );
}
