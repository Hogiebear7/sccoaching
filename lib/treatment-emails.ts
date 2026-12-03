// Emails about treatment appointments (lib/treatments.ts): to the person who booked, and to the provider, who doesn't sign in. SERVER-ONLY.
import { onlineLink } from "@/lib/class-details";
import { findGymById, findProfileByUserId, findUserById } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { appointmentEmail } from "@/lib/email-templates";
import { buildClassIcsEvent, googleCalendarUrl, outlookCalendarUrl } from "@/lib/ics";
import { cancellationRule, euro, type TreatmentBookingRecord } from "@/lib/treatments-shared";

type Kind = "booked" | "cancelled" | "gone";

export function sendTreatmentEmails(kind: Kind, booking: TreatmentBookingRecord, cancelled?: { by: "member" | "gym"; refunding: boolean }): void {
  const gym = findGymById(booking.gymId);
  const gymName = gym?.name ?? "your gym";
  const profile = findProfileByUserId(booking.userId);
  const address = profile?.email || findUserById(booking.userId)?.email || null;
  const person = profile?.fullName || address || "A member";
  const date = new Date(`${booking.date}T00:00:00Z`).toLocaleDateString("en-IE", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const link = onlineLink(booking.location);
  const room = link ? null : booking.location;
  const price = booking.priceCents === 0 ? "Free" : `${euro(booking.priceCents)}${booking.paidAt ? ", paid" : ""}`;
  const details = [
    `${booking.treatmentName} with ${booking.providerName}`,
    `${date} at ${booking.startTime} (${booking.durationMins} min)`,
    ...(room ? [`Where: ${room}`] : []),
    price,
  ];
  const event = {
    title: `${booking.treatmentName} with ${booking.providerName}`,
    date: booking.date,
    startTime: booking.startTime,
    durationMins: booking.durationMins,
    location: link ?? (room ? `${room}, ${gymName}` : gymName),
    ...(link ? { description: `Join online: ${link}` } : {}),
  };
  const calendar = () => [{ filename: "appointment.ics", content: Buffer.from(buildClassIcsEvent({ uid: `treatment-${booking.id}@sandccoaching.com`, ...event }), "utf8").toString("base64") }];

  if (address && profile?.emailNotificationsEnabled !== false) {
    const words =
      kind === "booked"
        ? { subject: `Appointment booked: ${booking.treatmentName}`, heading: "You're booked in", lines: [...details], note: cancellationRule(booking.noticeHours) }
        : kind === "gone"
          ? { subject: `Not booked: ${booking.treatmentName}`, heading: "That time had gone", lines: [...details], note: "The time was no longer free when your payment arrived, so you are being refunded in full. Please pick another time." }
          : {
              subject: `Appointment cancelled: ${booking.treatmentName}`,
              heading: cancelled?.by === "gym" ? `${gymName} cancelled your appointment` : "Your appointment is cancelled",
              lines: [...details],
              note: cancelled?.refunding ? `Your ${euro(booking.priceCents)} is being refunded. It takes a few days to arrive.` : booking.paidAt ? `No refund is due. Questions? Ask ${gymName}.` : "",
            };
    void sendEmail({
      to: address,
      ...appointmentEmail({ ...words, name: person, link: kind === "booked" ? link : null, calendarLinks: kind === "booked" ? { google: googleCalendarUrl(event), outlook: outlookCalendarUrl(event) } : undefined }),
      ...(kind === "booked" ? { attachments: calendar() } : {}),
    });
  }

  if (booking.providerEmail && kind !== "gone") {
    const booked = kind === "booked";
    void sendEmail({
      to: booking.providerEmail,
      ...appointmentEmail({
        subject: `${booked ? "New booking" : "Booking cancelled"}: ${booking.treatmentName}, ${booking.date} ${booking.startTime}`,
        heading: booked ? "New booking" : "Booking cancelled",
        name: booking.providerName,
        lines: [`For: ${person}${address && address !== person ? ` (${address})` : ""}`, ...details],
        note: `Sent by ${gymName}.`,
        link: booked ? link : null,
        forProvider: true,
      }),
      ...(booked ? { attachments: calendar() } : {}),
    });
  }
}
