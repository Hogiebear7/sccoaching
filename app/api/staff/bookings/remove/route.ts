import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  deleteBooking,
  findBookingById,
  findClassById,
  findSubscriptionByUserId,
  findUserById,
  saveSubscription,
} from "@/lib/db";
import { sameGymAsStaff } from "@/lib/gym-scope";
import { reversePassConsumption } from "@/lib/payments";
import { issueWaitlistOffer } from "@/lib/scheduling";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { can } from "@/lib/permissions";
import { removeSyncedWeeklyTrainingSession } from "@/lib/weekly-training-sync";
import { requireTenantAccess } from "@/lib/tenant-request";
import { classData, memberData } from "@/lib/gym-webhook-data";
import { emitUserEvent } from "@/lib/gym-webhooks";

// Staff-initiated removal from a booked class — distinct from a member's own
// cancellation (app/api/bookings/cancel/route.ts). This is an administrative
// action, not the member's choice to forfeit a spot late, so it always fully
// restores the credit regardless of the cancellation-window timing rule.
export async function POST(request: NextRequest) {
  const sessionUserId = verifyRequestSession(request)?.userId ?? null;

  if (!sessionUserId) {
    return NextResponse.json(
      { success: false, message: "You must be signed in to manage bookings." },
      { status: 401 }
    );
  }

  const staffUser = findUserById(sessionUserId);

  if (!staffUser || !can(staffUser.role, "classes.manage")) {
    return NextResponse.json(
      { success: false, message: "Only staff can remove a member from a class." },
      { status: 403 }
    );
  }

  const tenantLock = requireTenantAccess(staffUser);
  if (tenantLock) return tenantLock;

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }

  const { bookingId } = (body ?? {}) as Record<string, unknown>;

  if (typeof bookingId !== "string" || !bookingId.trim()) {
    return NextResponse.json({ success: false, message: "A booking is required." }, { status: 400 });
  }

  const booking = findBookingById(bookingId);

  // Ownership: booking -> class -> coach -> gym. A booking whose class or coach
  // can't be resolved fails closed, and a cross-gym booking gets the same
  // not-found response as a missing one. This runs before the credit
  // restoration and the delete below, so nothing is touched on denial.
  const bookingClass = booking ? findClassById(booking.classId) : undefined;
  if (!booking || !bookingClass?.coachUserId || !sameGymAsStaff(staffUser, bookingClass.coachUserId)) {
    return NextResponse.json({ success: false, message: "This booking no longer exists." }, { status: 404 });
  }

  let creditRestored = false;

  if (booking.noCharge) {
    // An open event: nothing was taken.
  } else if (reversePassConsumption(bookingId, "Removed from class by staff — pass returned")) {
    creditRestored = true;
  } else {
    const subscription = findSubscriptionByUserId(booking.userId);
    if (subscription) {
      saveSubscription({
        ...subscription,
        sessionsUsedThisPeriod: Math.max(0, subscription.sessionsUsedThisPeriod - 1),
        updatedAt: new Date().toISOString(),
      });
      creditRestored = true;
    }
  }

  deleteBooking(bookingId);
  emitUserEvent(staffUser, "booking.cancelled", () => ({ bookingId, member: memberData(booking.userId), class: classData(booking.classId) }));

  try {
    removeSyncedWeeklyTrainingSession(booking.userId, bookingId);
  } catch {
    // Non-critical — the removal itself has already succeeded.
  }

  const classRecord = findClassById(booking.classId);
  if (classRecord) {
    try {
      issueWaitlistOffer(classRecord.id);
    } catch {
      // Offer failure must never block the removal response.
    }
  }

  return NextResponse.json(
    {
      success: true,
      message: creditRestored
        ? "Member removed from the class. Their credit was restored."
        : "Member removed from the class.",
    },
    { status: 200 }
  );
}
