import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  createWaitlistEntry,
  findBookingsByClassId,
  findBookingsByUserId,
  findClassById,
  findUserById,
  findWaitlistEntriesByClassId,
  findWaitlistEntryByClassAndUser,
  type WaitlistEntryRecord,
} from "@/lib/db";
import { classStartDate } from "@/lib/class-time";
import { sameGymAsStaff } from "@/lib/gym-scope";
import { bookingCover, bookingRefusal, isOpenEvent } from "@/lib/booking-cover";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { requireTenantAccess } from "@/lib/tenant-request";

const MAX_WAITLIST_SIZE = 2;

export async function POST(request: NextRequest) {
  const userId = verifyRequestSession(request)?.userId ?? null;

  if (!userId) {
    return NextResponse.json(
      { success: false, message: "You must be signed in to join a waitlist." },
      { status: 401 }
    );
  }

  const user = findUserById(userId);

  if (!user) {
    return NextResponse.json(
      { success: false, message: "You must be signed in to join a waitlist." },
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

  const { classId } = (body ?? {}) as Record<string, unknown>;

  if (typeof classId !== "string" || !classId.trim()) {
    return NextResponse.json(
      { success: false, message: "A class is required." },
      { status: 400 }
    );
  }

  const classRecord = findClassById(classId);

  // Same not-found response as an actually-missing class, not a distinct 403 —
  // a cross-gym class shouldn't be revealed to exist at all. Mirrors the
  // identical check in app/api/bookings/create/route.ts, and runs before every
  // other check and before the waitlist entry is created.
  if (!classRecord || !classRecord.coachUserId || !sameGymAsStaff(user, classRecord.coachUserId)) {
    return NextResponse.json(
      { success: false, message: "This class no longer exists." },
      { status: 404 }
    );
  }

  const classDateTime = classStartDate(classRecord.date, classRecord.startTime);

  if (classDateTime.getTime() < Date.now()) {
    return NextResponse.json(
      { success: false, message: "This class has already started." },
      { status: 409 }
    );
  }

  if (user.role === "member") {
    // Joining the queue doesn't spend anything, so a used-up allowance doesn't stop it (lib/booking-cover.ts).
    const cover = bookingCover(user, classRecord.category, { countSessions: false, openEvent: isOpenEvent(user, classRecord) });
    if (!cover.ok) {
      return NextResponse.json({ success: false, message: bookingRefusal(cover, "join a waitlist") }, { status: 403 });
    }
  }

  if (findBookingsByUserId(user.id).some((b) => b.classId === classId)) {
    return NextResponse.json(
      { success: false, message: "You're already booked into this class." },
      { status: 409 }
    );
  }

  if (findWaitlistEntryByClassAndUser(classId, user.id)) {
    return NextResponse.json(
      { success: false, message: "You're already on the waitlist for this class." },
      { status: 409 }
    );
  }

  const currentBookings = findBookingsByClassId(classId).length;
  // Slots held by open offers count as occupied — don't let members bypass the
  // offer queue by joining the waitlist when the effective space is already zero.
  const activeWaitlist = findWaitlistEntriesByClassId(classId);
  const offeredCount = activeWaitlist.filter((e) => e.offerState === "offered").length;

  if (currentBookings + offeredCount < classRecord.capacity) {
    return NextResponse.json(
      { success: false, message: "This class still has space — book it directly instead." },
      { status: 409 }
    );
  }

  // A live offer means one of the waitlist's members isn't really "waiting"
  // anymore — they're about to either take the freed class spot for good or
  // bounce back to queued if they don't respond in time. Either way, a full
  // waitlist gets one bonus slot per open offer, so someone can queue up now
  // instead of being blocked until that offer resolves.
  const maxWaitlistSize = MAX_WAITLIST_SIZE + offeredCount;

  if (activeWaitlist.length >= maxWaitlistSize) {
    return NextResponse.json(
      { success: false, message: "This class's waitlist is full." },
      { status: 409 }
    );
  }

  const entry: WaitlistEntryRecord = {
    id: randomUUID(),
    classId,
    userId: user.id,
    offerState: "queued",
    offerExpiresAt: null,
    warningNotifiedAt: null,
    resolvedAt: null,
    createdAt: new Date().toISOString(),
  };

  createWaitlistEntry(entry);

  return NextResponse.json(
    {
      success: true,
      message: "You're on the waitlist. If a spot opens up you'll receive an in-app offer to accept.",
    },
    { status: 201 }
  );
}
