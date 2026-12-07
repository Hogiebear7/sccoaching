import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  createBooking,
  findClassById,
  findSubscriptionByUserId,
  findUserById,
  findWaitlistEntryById,
  saveSubscription,
  saveWaitlistEntry,
  type BookingRecord,
} from "@/lib/db";
import { classStartDate } from "@/lib/class-time";
import { sameGym, sameGymAsStaff } from "@/lib/gym-scope";
import { bookingCover, bookingRefusal, isOpenEvent } from "@/lib/booking-cover";
import { sendBookingConfirmationEmail } from "@/lib/booking-emails";
import { resolvePendingCancellationCreditsForClass } from "@/lib/cancellation-credits";
import { syncClassWorkoutToMember } from "@/lib/class-workout-sync";
import { issueWaitlistOffer } from "@/lib/scheduling";
import { syncBookingToWeeklyTraining } from "@/lib/weekly-training-sync";
import { consumePurchasedPass } from "@/lib/payments";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { requireTenantAccess } from "@/lib/tenant-request";
import { startMembershipClock } from "@/lib/membership-start";

export async function POST(request: NextRequest) {
  const userId = verifyRequestSession(request)?.userId ?? null;

  if (!userId) {
    return NextResponse.json(
      { success: false, message: "You must be signed in." },
      { status: 401 }
    );
  }

  const user = findUserById(userId);
  if (!user) {
    return NextResponse.json(
      { success: false, message: "You must be signed in." },
      { status: 401 }
    );
  }

  const tenantLock = requireTenantAccess(user);
  if (tenantLock) return tenantLock;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, message: "Invalid JSON body." },
      { status: 400 }
    );
  }

  const { entryId, action } = (body ?? {}) as Record<string, unknown>;

  if (typeof entryId !== "string" || !entryId.trim()) {
    return NextResponse.json(
      { success: false, message: "entryId is required." },
      { status: 400 }
    );
  }
  if (action !== "accept" && action !== "reject") {
    return NextResponse.json(
      { success: false, message: "action must be 'accept' or 'reject'." },
      { status: 400 }
    );
  }

  // All synchronous from here — no await between check and write, so Node.js's
  // single-threaded event loop prevents two concurrent requests from both
  // passing the state check and double-booking.
  const entry = findWaitlistEntryById(entryId);

  if (!entry) {
    return NextResponse.json(
      { success: false, message: "Waitlist offer not found." },
      { status: 404 }
    );
  }

  // Ownership: entry -> (entry member, class -> coach) -> gym, all compared with
  // the authenticated member's gym. The entry's member and class come from the
  // stored entry, never from the request. Runs before any state change, and a
  // cross-gym or unresolvable entry gets the same not-found response as a
  // missing one, so it isn't revealed to exist (this also precedes the
  // other-member check below for that reason).
  const entryMember = findUserById(entry.userId);
  const entryClass = findClassById(entry.classId);
  if (
    !entryMember ||
    !entryClass?.coachUserId ||
    !sameGym(user, entryMember) ||
    !sameGymAsStaff(user, entryClass.coachUserId)
  ) {
    return NextResponse.json(
      { success: false, message: "Waitlist offer not found." },
      { status: 404 }
    );
  }

  if (entry.userId !== user.id) {
    return NextResponse.json(
      { success: false, message: "This offer is not for your account." },
      { status: 403 }
    );
  }

  if (entry.offerState !== "offered") {
    const stateMessages: Record<string, string> = {
      queued:   "You don't have a pending offer for this class yet.",
      accepted: "This offer has already been accepted.",
      rejected: "This offer has already been declined.",
      expired:  "This offer has expired.",
      removed:  "This waitlist entry has been removed.",
    };
    return NextResponse.json(
      {
        success: false,
        message: stateMessages[entry.offerState] ?? "This offer is no longer active.",
      },
      { status: 409 }
    );
  }

  const now = new Date().toISOString();

  if (entry.offerExpiresAt && entry.offerExpiresAt <= now) {
    saveWaitlistEntry({ ...entry, offerState: "expired", resolvedAt: now });
    try {
      issueWaitlistOffer(entry.classId);
    } catch {
      // Cascade failure is non-fatal.
    }
    return NextResponse.json(
      {
        success: false,
        message: "Your offer expired before you responded. The spot has been offered to the next person.",
      },
      { status: 409 }
    );
  }

  if (action === "reject") {
    saveWaitlistEntry({ ...entry, offerState: "rejected", resolvedAt: now });
    try {
      issueWaitlistOffer(entry.classId);
    } catch {
      // Cascade failure must not prevent the rejection completing.
    }
    return NextResponse.json({
      success: true,
      message: "Offer declined. You've been removed from the waitlist.",
    });
  }

  // --- Accept ---

  const classRecord = findClassById(entry.classId);
  if (!classRecord) {
    return NextResponse.json(
      { success: false, message: "Class not found." },
      { status: 404 }
    );
  }

  const classDateTime = classStartDate(classRecord.date, classRecord.startTime);
  if (classDateTime.getTime() < Date.now()) {
    saveWaitlistEntry({ ...entry, offerState: "expired", resolvedAt: now });
    return NextResponse.json(
      { success: false, message: "This class has already started." },
      { status: 409 }
    );
  }

  // Re-check in case membership or passes changed since the offer was issued (lib/booking-cover.ts).
  const openEvent = user.role === "member" && isOpenEvent(user, classRecord);
  const cover = user.role === "member" ? bookingCover(user, classRecord.category, { openEvent }) : null;
  if (cover && !cover.ok) {
    return NextResponse.json({ success: false, message: bookingRefusal(cover) }, { status: 403 });
  }
  const subscription = user.role === "member" ? findSubscriptionByUserId(user.id) : undefined;

  const booking: BookingRecord = {
    id: randomUUID(),
    classId: entry.classId,
    userId: user.id,
    attendedAt: null,
    noShowProcessedAt: null,
    ...(openEvent ? { noCharge: true } : {}),
    createdAt: now,
  };

  createBooking(booking);
  // This offer being accepted may itself be the refill for a late
  // cancellation (the common case: someone cancels late, this offer goes
  // out as a direct result, they accept) — or an earlier still-pending one
  // if there's more than one outstanding for this class. Either way,
  // restore whichever is oldest now that a spot has genuinely been filled.
  try {
    resolvePendingCancellationCreditsForClass(entry.classId);
  } catch {
    // Must never block this member's own booking from completing.
  }

  // If staff already prepared a workout for this class, it shows up in the
  // member's Workouts tab immediately — no need to wait for check-in.
  syncClassWorkoutToMember(entry.classId, user.id);

  // Reflect this booking in the member's Weekly Training plan — see
  // lib/weekly-training-sync.ts. Best-effort: must never block the booking.
  try {
    syncBookingToWeeklyTraining(user.id, classRecord, booking.id);
  } catch {
    // Non-critical — the booking itself has already succeeded.
  }

  if (cover?.ok && cover.source === "pass") {
    consumePurchasedPass({ userId: user.id, bookingId: booking.id, classType: classRecord.category });
  } else if (subscription && !openEvent) {
    saveSubscription({
      ...subscription,
      sessionsUsedThisPeriod: subscription.sessionsUsedThisPeriod + 1,
      updatedAt: now,
    });
  }

  // A membership's first month starts at the first class booked (lib/membership-start.ts); after the usage write above. Never blocks the booking.
  if (user.role === "member") void startMembershipClock(user.id).catch(() => {});

  saveWaitlistEntry({ ...entry, offerState: "accepted", resolvedAt: now });

  // Accepting the offer created a confirmed booking → same confirmation email
  // as a direct booking (fire-and-forget, gated inside the helper).
  sendBookingConfirmationEmail(user.id, classRecord);

  return NextResponse.json({
    success: true,
    message: "Booking confirmed! You're booked in.",
  });
}
