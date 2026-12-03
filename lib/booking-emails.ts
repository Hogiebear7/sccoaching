// Transactional booking confirmation email. A thin helper over the shared
// sendEmail pipeline: resolves the member's deliverable address, respects the
// emailNotificationsEnabled opt-out, formats the class details, and
// fire-and-forgets the send (sendEmail never throws, so a booking flow can
// never be broken by email). Triggered from the booking routes at confirmed
// events.
//
// Booking cancellation and gym-cancelled-class notices are push-only by
// policy — see sendPush calls in app/api/bookings/cancel/route.ts and
// app/api/staff/classes/delete/route.ts. Their email templates
// (bookingCancellationEmail, classCancelledEmail) still exist in
// lib/email-templates.ts in case that policy changes back.

import { onlineLink } from "@/lib/class-details";
import {
  findGymById,
  findProfileByUserId,
  findUserById,
  isTransactionalEmailEnabled,
  type ClassRecord,
} from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { bookingConfirmationEmail } from "@/lib/email-templates";
import { isPlatformGym } from "@/lib/gym-payments";
import { buildClassIcsEvent, googleCalendarUrl, outlookCalendarUrl } from "@/lib/ics";
import { getCancellationCutoffHours } from "@/lib/scheduling";

const GYM_LOCATION = "S&C Performance Coaching, Navan, Co. Meath";

// What goes in the calendar entry: the online link, or the room and the gym's own name.
function calendarPlace(classRecord: ClassRecord): { location: string; description?: string } {
  const link = onlineLink(classRecord.location);
  const gym = isPlatformGym(classRecord.gymId) ? GYM_LOCATION : findGymById(classRecord.gymId!)?.name ?? GYM_LOCATION;
  const room = link ? null : classRecord.location?.trim();
  const description = [classRecord.description?.trim(), link ? `Join online: ${link}` : null].filter(Boolean).join("\n\n");
  return { location: link ?? (room ? `${room}, ${gym}` : gym), ...(description ? { description } : {}) };
}

function formatClassDate(date: string): string {
  return new Date(date).toLocaleDateString("en-IE", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function resolveCoachName(coachUserId: string): string | null {
  const coachProfile = findProfileByUserId(coachUserId);
  if (coachProfile?.fullName) return coachProfile.fullName;
  return findUserById(coachUserId)?.email ?? null;
}

// The member's deliverable address + display name, or null when email is
// opted out or no address is on file — the single gate for all booking emails.
function memberRecipient(userId: string): { email: string; name: string } | null {
  const profile = findProfileByUserId(userId);
  if (!profile || profile.emailNotificationsEnabled === false || !profile.email) return null;
  return { email: profile.email, name: profile.fullName || profile.email };
}

export function sendBookingConfirmationEmail(userId: string, classRecord: ClassRecord): void {
  if (!isTransactionalEmailEnabled("bookingConfirmation")) return;
  const recipient = memberRecipient(userId);
  if (!recipient) return;

  const place = calendarPlace(classRecord);
  const calendarEvent = {
    title: classRecord.title,
    date: classRecord.date,
    startTime: classRecord.startTime,
    durationMins: classRecord.durationMins,
    ...place,
  };
  const template = bookingConfirmationEmail({
    memberName: recipient.name,
    className: classRecord.title,
    classDate: formatClassDate(classRecord.date),
    startTime: classRecord.startTime,
    durationLabel: `${classRecord.durationMins} min`,
    coachName: resolveCoachName(classRecord.coachUserId),
    cancellationCutoffHours: getCancellationCutoffHours(),
    description: classRecord.description,
    place: classRecord.location,
    calendarLinks: { google: googleCalendarUrl(calendarEvent), outlook: outlookCalendarUrl(calendarEvent) },
  });

  const ics = buildClassIcsEvent({ uid: `${classRecord.id}-${userId}@sandccoaching.com`, ...calendarEvent });

  void sendEmail({
    to: recipient.email,
    ...template,
    attachments: [
      { filename: "class.ics", content: Buffer.from(ics, "utf8").toString("base64") },
    ],
  });
}

