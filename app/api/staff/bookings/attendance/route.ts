import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findBookingById, findClassById, findUserById, updateBookingAttendance } from "@/lib/db";
import { sameGymAsStaff } from "@/lib/gym-scope";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { can } from "@/lib/permissions";
import { requireTenantAccess } from "@/lib/tenant-request";
import { classData, memberData } from "@/lib/gym-webhook-data";
import { emitUserEvent } from "@/lib/gym-webhooks";
import { refreshStarters, workplaceGym } from "@/lib/workplace";

export async function POST(request: NextRequest) {
  const sessionUserId = verifyRequestSession(request)?.userId ?? null;

  if (!sessionUserId) {
    return NextResponse.json(
      { success: false, message: "You must be signed in to manage attendance." },
      { status: 401 }
    );
  }

  const staffUser = findUserById(sessionUserId);

  if (!staffUser) {
    return NextResponse.json(
      { success: false, message: "You must be signed in to manage attendance." },
      { status: 401 }
    );
  }

  const tenantLock = requireTenantAccess(staffUser);
  if (tenantLock) return tenantLock;

  if (!can(staffUser.role, "classes.manage")) {
    return NextResponse.json(
      { success: false, message: "Only staff can manage attendance." },
      { status: 403 }
    );
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, message: "Invalid JSON body." },
      { status: 400 }
    );
  }

  const { bookingId, attended } = (body ?? {}) as Record<string, unknown>;

  if (typeof bookingId !== "string" || !bookingId.trim()) {
    return NextResponse.json(
      { success: false, message: "A booking is required." },
      { status: 400 }
    );
  }

  if (typeof attended !== "boolean") {
    return NextResponse.json(
      { success: false, message: "Attendance state is required." },
      { status: 400 }
    );
  }

  const booking = findBookingById(bookingId);

  // Ownership: booking -> class -> coach -> gym. A booking whose class or
  // coach can't be resolved fails closed, and a cross-gym booking gets the
  // same not-found response as a missing one, before any attendance write.
  const bookingClass = booking ? findClassById(booking.classId) : undefined;
  if (!booking || !bookingClass?.coachUserId || !sameGymAsStaff(staffUser, bookingClass.coachUserId)) {
    return NextResponse.json(
      { success: false, message: "This booking no longer exists." },
      { status: 404 }
    );
  }

  updateBookingAttendance(bookingId, attended);
  // A ticked induction may put someone on a workplace gym's starter list.
  const workplace = workplaceGym(findUserById(booking.userId)?.gymId);
  if (workplace && bookingClass.category === workplace.workplace.inductionClassType) refreshStarters(workplace);
  if (attended) emitUserEvent(staffUser, "class.checked_in", () => ({ bookingId, member: memberData(booking.userId), class: classData(booking.classId) }));

  return NextResponse.json(
    { success: true, message: attended ? "Marked attended." : "Marked not attended." },
    { status: 200 }
  );
}
