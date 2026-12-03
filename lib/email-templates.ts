import { getConfiguredAppUrl } from "@/lib/app-config";
import { onlineLink } from "@/lib/class-details";
import { appStoreListingUrl, playStoreListingUrl } from "@/lib/app-links";

// APP_URL is used to build action links in emails. Must be set in production.
// Falls back to localhost for development.
const APP_URL = getConfiguredAppUrl() || "http://localhost:3000";

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Shared wrapper — minimal inline-styled HTML that renders cleanly in all
// major email clients without a template engine or external CSS.
function emailWrapper(title: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:#09090b;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" border="0">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;">
          <tr>
            <td style="padding-bottom:20px;">
              <span style="font-size:15px;font-weight:700;color:#e4c55a;letter-spacing:0.04em;">S&C Performance Coaching</span>
            </td>
          </tr>
          <tr>
            <td style="background:#18181b;border:1px solid #27272a;border-radius:16px;padding:28px 24px;">
              ${body}
            </td>
          </tr>
          <tr>
            <td style="padding-top:16px;font-size:11px;color:#52525b;text-align:center;">
              You are receiving this as a member of S&C Performance Coaching.
              Manage notification preferences in your
              <a href="${APP_URL}/dashboard/profile" style="color:#52525b;">profile settings</a>.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

// The no-show policy sentence, shared by the email and the in-app
// notification so they never disagree. The 2nd miss warns about a 3rd; the
// 3rd and later say the threshold has been reached (it used to say "if you
// miss a third" on a 14th miss).
export function noShowPolicyLine(missNumber: number): string {
  if (missNumber <= 1) {
    return "Please note: missing 3 classes within a calendar month may put your membership at risk, so if plans change, cancelling ahead of time really helps.";
  }
  if (missNumber === 2) {
    return "This is your 2nd missed class this month — if you miss a third, your membership may be at risk of suspension.";
  }
  return `This is your ${ordinal(missNumber)} missed class this month, which puts your membership at risk of suspension. Please talk to your coach if something is getting in the way.`;
}

export function ordinal(n: number): string {
  const suffixes: Record<number, string> = { 1: "st", 2: "nd", 3: "rd" };
  const mod100 = n % 100;
  const suffix = mod100 >= 11 && mod100 <= 13 ? "th" : (suffixes[n % 10] ?? "th");
  return `${n}${suffix}`;
}

function ctaButton(label: string, href: string): string {
  return `<a href="${href}" style="display:inline-block;margin-top:20px;padding:10px 22px;background:#3b82f6;color:#fff;font-size:13px;font-weight:600;border-radius:10px;text-decoration:none;">${label}</a>`;
}

// ─── Waitlist offer ────────────────────────────────────────────────────────────

export interface WaitlistOfferEmailOpts {
  memberName: string;
  className: string;
  classDate: string;
  expiryTime: string;
  expiryDate: string;
}

export function waitlistOfferEmail(opts: WaitlistOfferEmailOpts): {
  subject: string;
  html: string;
  text: string;
} {
  const { memberName, className, classDate, expiryTime, expiryDate } = opts;
  const eName = escapeHtml(memberName);
  const eClass = escapeHtml(className);
  const actionUrl = `${APP_URL}/dashboard/schedule`;
  const subject = `Spot available: ${className}`;

  const html = emailWrapper(`Spot available: ${eClass}`, `
    <p style="margin:0 0 4px;font-size:12px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:#e4c55a;">Waitlist offer</p>
    <h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#fafafa;">A spot opened for you</h1>
    <p style="margin:0 0 12px;font-size:14px;color:#a1a1aa;">Hi ${eName},</p>
    <p style="margin:0 0 16px;font-size:14px;color:#a1a1aa;">
      A confirmed spot is available in <strong style="color:#fafafa;">${eClass}</strong> on <strong style="color:#fafafa;">${classDate}</strong>.
    </p>
    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#09090b;border:1px solid #27272a;border-radius:10px;padding:14px 16px;margin-bottom:4px;">
      <tr>
        <td style="font-size:12px;color:#71717a;">Offer expires</td>
      </tr>
      <tr>
        <td style="font-size:15px;font-weight:600;color:#fafafa;padding-top:2px;">${expiryTime} on ${expiryDate}</td>
      </tr>
    </table>
    <p style="margin:8px 0 0;font-size:12px;color:#52525b;">If you do not respond before then, the spot passes to the next person on the waitlist.</p>
    ${ctaButton("Accept or decline →", actionUrl)}
  `);

  const text = [
    `Hi ${memberName},`,
    ``,
    `A spot has opened in ${className} on ${classDate}.`,
    ``,
    `Accept your offer before ${expiryTime} on ${expiryDate} or it passes to the next person on the waitlist.`,
    ``,
    `Accept or decline: ${actionUrl}`,
    ``,
    `— S&C Performance Coaching`,
  ].join("\n");

  return { subject, html, text };
}

// ─── Waitlist timeout warning ──────────────────────────────────────────────────

export interface WaitlistTimeoutEmailOpts {
  memberName: string;
  className: string;
  classDate: string;
  expiryTime: string;
}

export function waitlistTimeoutEmail(opts: WaitlistTimeoutEmailOpts): {
  subject: string;
  html: string;
  text: string;
} {
  const { memberName, className, classDate, expiryTime } = opts;
  const eName = escapeHtml(memberName);
  const eClass = escapeHtml(className);
  const actionUrl = `${APP_URL}/dashboard/schedule`;
  const subject = `Offer expiring soon: ${className}`;

  const html = emailWrapper(`Offer expiring soon: ${eClass}`, `
    <p style="margin:0 0 4px;font-size:12px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:#e4c55a;">Time-sensitive</p>
    <h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#fafafa;">Your offer is expiring</h1>
    <p style="margin:0 0 12px;font-size:14px;color:#a1a1aa;">Hi ${eName},</p>
    <p style="margin:0 0 16px;font-size:14px;color:#a1a1aa;">
      Your spot offer for <strong style="color:#fafafa;">${eClass}</strong> on <strong style="color:#fafafa;">${classDate}</strong> is about to expire.
    </p>
    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#09090b;border:1px solid #f59e0b40;border-radius:10px;padding:14px 16px;margin-bottom:4px;">
      <tr>
        <td style="font-size:12px;color:#71717a;">Accept by</td>
      </tr>
      <tr>
        <td style="font-size:15px;font-weight:600;color:#fafafa;padding-top:2px;">${expiryTime}</td>
      </tr>
    </table>
    <p style="margin:8px 0 0;font-size:12px;color:#52525b;">After this time the spot passes automatically to the next person.</p>
    ${ctaButton("Accept now →", actionUrl)}
  `);

  const text = [
    `Hi ${memberName},`,
    ``,
    `Your spot offer for ${className} on ${classDate} is about to expire.`,
    ``,
    `Accept before ${expiryTime} or it passes to the next person.`,
    ``,
    `Accept now: ${actionUrl}`,
    ``,
    `— S&C Performance Coaching`,
  ].join("\n");

  return { subject, html, text };
}

// ─── Class reminder ────────────────────────────────────────────────────────────

export interface ClassReminderEmailOpts {
  memberName: string;
  className: string;
  classDate: string;
  startTime: string;
  leadLabel: string;
}

export function classReminderEmail(opts: ClassReminderEmailOpts): {
  subject: string;
  html: string;
  text: string;
} {
  const { memberName, className, classDate, startTime, leadLabel } = opts;
  const eName = escapeHtml(memberName);
  const eClass = escapeHtml(className);
  const eDate = escapeHtml(classDate);
  const eTime = escapeHtml(startTime);
  const eLead = escapeHtml(leadLabel);
  const actionUrl = `${APP_URL}/dashboard/bookings`;
  const subject = `Reminder: ${className} starts in ${leadLabel}`;

  const html = emailWrapper(`Reminder: ${eClass} starts in ${eLead}`, `
    <p style="margin:0 0 4px;font-size:12px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:#e4c55a;">Class reminder</p>
    <h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#fafafa;">Your class is coming up</h1>
    <p style="margin:0 0 12px;font-size:14px;color:#a1a1aa;">Hi ${eName},</p>
    <p style="margin:0 0 16px;font-size:14px;color:#a1a1aa;">
      <strong style="color:#fafafa;">${eClass}</strong> starts in <strong style="color:#fafafa;">${eLead}</strong>.
    </p>
    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#09090b;border:1px solid #27272a;border-radius:10px;padding:14px 16px;margin-bottom:4px;">
      <tr>
        <td style="font-size:12px;color:#71717a;padding-bottom:8px;">When</td>
      </tr>
      <tr>
        <td style="font-size:15px;font-weight:600;color:#fafafa;">${eDate}</td>
      </tr>
      <tr>
        <td style="font-size:14px;color:#a1a1aa;padding-top:2px;">${eTime}</td>
      </tr>
    </table>
    ${ctaButton("View booking →", actionUrl)}
  `);

  const text = [
    `Hi ${memberName},`,
    ``,
    `${className} starts in ${leadLabel} — ${classDate} at ${startTime}.`,
    ``,
    `View your booking: ${actionUrl}`,
    ``,
    `— S&C Performance Coaching`,
  ].join("\n");

  return { subject, html, text };
}

// ─── Booking confirmation ──────────────────────────────────────────────────────

export interface BookingConfirmationEmailOpts {
  memberName: string;
  className: string;
  classDate: string;
  startTime: string;
  durationLabel: string;
  coachName?: string | null;
  /** Hours before class a member can cancel and keep their session credit. */
  cancellationCutoffHours: number;
  /** The class's own description, if it has one. */
  description?: string | null;
  /** Its room, or the link of an online class. */
  place?: string | null;
  /** One-click add-to-calendar links (Google and Outlook). Apple Calendar and others use the attached .ics file. */
  calendarLinks?: { google: string; outlook: string };
}

export function bookingConfirmationEmail(opts: BookingConfirmationEmailOpts): {
  subject: string;
  html: string;
  text: string;
} {
  const { memberName, className, classDate, startTime, durationLabel, coachName, cancellationCutoffHours, calendarLinks, description, place } = opts;
  const joinLink = onlineLink(place);
  const room = joinLink ? null : place?.trim() || null;
  const eName = escapeHtml(memberName);
  const eClass = escapeHtml(className);
  const eDate = escapeHtml(classDate);
  const eTime = escapeHtml(startTime);
  const eDur = escapeHtml(durationLabel);
  const eCoach = coachName ? escapeHtml(coachName) : null;
  const actionUrl = `${APP_URL}/dashboard/bookings`;
  const subject = `Booking confirmed: ${className}`;
  const cancellationPolicy = `Cancel at least ${cancellationCutoffHours} hour${cancellationCutoffHours === 1 ? "" : "s"} before the class starts and your session credit is returned automatically. Cancelling later than that may forfeit the credit.`;

  const html = emailWrapper(`Booking confirmed: ${eClass}`, `
    <p style="margin:0 0 4px;font-size:12px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:#e4c55a;">Booking confirmed</p>
    <h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#fafafa;">You&#39;re booked in</h1>
    <p style="margin:0 0 12px;font-size:14px;color:#a1a1aa;">Hi ${eName},</p>
    <p style="margin:0 0 16px;font-size:14px;color:#a1a1aa;">
      You&#39;re confirmed for <strong style="color:#fafafa;">${eClass}</strong>.
    </p>
    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#09090b;border:1px solid #27272a;border-radius:10px;padding:14px 16px;margin-bottom:4px;">
      <tr>
        <td style="font-size:12px;color:#71717a;padding-bottom:8px;">When</td>
      </tr>
      <tr>
        <td style="font-size:15px;font-weight:600;color:#fafafa;">${eDate}</td>
      </tr>
      <tr>
        <td style="font-size:14px;color:#a1a1aa;padding-top:2px;">${eTime} · ${eDur}</td>
      </tr>
      ${eCoach ? `<tr><td style="font-size:13px;color:#71717a;padding-top:10px;">Coach: ${eCoach}</td></tr>` : ""}
      ${room ? `<tr><td style="font-size:13px;color:#a1a1aa;padding-top:10px;">Where: ${escapeHtml(room)}</td></tr>` : ""}
      ${joinLink ? `<tr><td style="font-size:13px;color:#a1a1aa;padding-top:10px;word-break:break-all;">Online: <a href="${escapeHtml(joinLink)}" style="color:#e4c55a;font-weight:600;">Join online</a><br><span style="font-size:12px;color:#71717a;">${escapeHtml(joinLink)}</span></td></tr>` : ""}
    </table>
    ${description?.trim() ? `<p style="margin:12px 0 0;font-size:13px;color:#a1a1aa;white-space:pre-line;">${escapeHtml(description.trim())}</p>` : ""}
    <p style="margin:16px 0 0;font-size:12px;color:#71717a;">${escapeHtml(cancellationPolicy)}</p>
    ${
      calendarLinks
        ? `<p style="margin:16px 0 0;font-size:13px;color:#a1a1aa;">Add it to your calendar: <a href="${escapeHtml(calendarLinks.google)}" style="color:#e4c55a;font-weight:600;">Google Calendar</a> &nbsp;·&nbsp; <a href="${escapeHtml(calendarLinks.outlook)}" style="color:#e4c55a;font-weight:600;">Outlook</a></p>
    <p style="margin:6px 0 0;font-size:12px;color:#71717a;">Apple Calendar or another app? Open the attached class.ics file.</p>`
        : `<p style="margin:8px 0 0;font-size:12px;color:#71717a;">A calendar invite for this class is attached to this email.</p>`
    }
    ${ctaButton("View booking →", actionUrl)}
  `);

  const text = [
    `Hi ${memberName},`,
    ``,
    `You're booked in for ${className}.`,
    ``,
    `When: ${classDate} at ${startTime} (${durationLabel})`,
    ...(coachName ? [`Coach: ${coachName}`] : []),
    ...(room ? [`Where: ${room}`] : []),
    ...(joinLink ? [`Join online: ${joinLink}`] : []),
    ...(description?.trim() ? [``, description.trim()] : []),
    ``,
    cancellationPolicy,
    ``,
    ...(calendarLinks
      ? [`Add to Google Calendar: ${calendarLinks.google}`, `Add to Outlook: ${calendarLinks.outlook}`, `Apple Calendar or another app: open the attached class.ics file.`]
      : [`A calendar invite for this class is attached to this email.`]),
    ``,
    `View your booking: ${actionUrl}`,
    ``,
    `— S&C Performance Coaching`,
  ].join("\n");

  return { subject, html, text };
}

// ─── Treatment appointments ────────────────────────────────────────────────────

export function appointmentEmail(opts: {
  subject: string;
  heading: string;
  name: string;
  lines: string[];
  note: string;
  link?: string | null;
  calendarLinks?: { google: string; outlook: string };
  /** The provider has no account, so is given no button into the site. */
  forProvider?: boolean;
}): { subject: string; html: string; text: string } {
  const { subject, heading, name, lines, note, link, calendarLinks, forProvider } = opts;
  const actionUrl = `${APP_URL}/dashboard/treatments`;
  const html = emailWrapper(escapeHtml(heading), `
    <h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#fafafa;">${escapeHtml(heading)}</h1>
    <p style="margin:0 0 12px;font-size:14px;color:#a1a1aa;">Hi ${escapeHtml(name)},</p>
    <div style="background:#09090b;border:1px solid #27272a;border-radius:10px;padding:14px 16px;">
      ${lines.map((line, i) => `<p style="margin:${i ? "6px" : "0"} 0 0;font-size:${i ? "14px" : "15px"};color:${i ? "#a1a1aa" : "#fafafa"};">${escapeHtml(line)}</p>`).join("")}
      ${link ? `<p style="margin:10px 0 0;font-size:13px;color:#a1a1aa;word-break:break-all;">Online: <a href="${escapeHtml(link)}" style="color:#e4c55a;font-weight:600;">Join online</a><br><span style="font-size:12px;color:#71717a;">${escapeHtml(link)}</span></p>` : ""}
    </div>
    ${note ? `<p style="margin:16px 0 0;font-size:13px;color:#a1a1aa;">${escapeHtml(note)}</p>` : ""}
    ${calendarLinks ? `<p style="margin:16px 0 0;font-size:13px;color:#a1a1aa;">Add it to your calendar: <a href="${escapeHtml(calendarLinks.google)}" style="color:#e4c55a;font-weight:600;">Google Calendar</a> &nbsp;·&nbsp; <a href="${escapeHtml(calendarLinks.outlook)}" style="color:#e4c55a;font-weight:600;">Outlook</a>, or open the attached file.</p>` : ""}
    ${forProvider ? "" : ctaButton("View your appointments →", actionUrl)}
  `);
  const text = [
    `Hi ${name},`,
    ``,
    heading,
    ``,
    ...lines,
    ...(link ? [`Join online: ${link}`] : []),
    ...(note ? [``, note] : []),
    ...(calendarLinks ? [``, `Add to Google Calendar: ${calendarLinks.google}`, `Add to Outlook: ${calendarLinks.outlook}`] : []),
    ...(forProvider ? [] : [``, `Your appointments: ${actionUrl}`]),
  ].join("\n");
  return { subject, html, text };
}

// ─── Booking cancellation ──────────────────────────────────────────────────────

export interface BookingCancellationEmailOpts {
  memberName: string;
  className: string;
  classDate: string;
  startTime: string;
  // Only true when a session credit was actually returned — the email mentions
  // restored credit ONLY in that case, and stays neutral otherwise.
  creditRestored: boolean;
}

export function bookingCancellationEmail(opts: BookingCancellationEmailOpts): {
  subject: string;
  html: string;
  text: string;
} {
  const { memberName, className, classDate, startTime, creditRestored } = opts;
  const eName = escapeHtml(memberName);
  const eClass = escapeHtml(className);
  const eDate = escapeHtml(classDate);
  const eTime = escapeHtml(startTime);
  const actionUrl = `${APP_URL}/dashboard/schedule`;
  const subject = `Booking cancelled: ${className}`;

  const creditLineHtml = creditRestored
    ? `<p style="margin:0 0 16px;font-size:14px;color:#a1a1aa;">Your session credit has been restored.</p>`
    : "";

  const html = emailWrapper(`Booking cancelled: ${eClass}`, `
    <p style="margin:0 0 4px;font-size:12px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:#e4c55a;">Booking cancelled</p>
    <h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#fafafa;">Your booking is cancelled</h1>
    <p style="margin:0 0 12px;font-size:14px;color:#a1a1aa;">Hi ${eName},</p>
    <p style="margin:0 0 16px;font-size:14px;color:#a1a1aa;">
      Your booking for <strong style="color:#fafafa;">${eClass}</strong> on <strong style="color:#fafafa;">${eDate}</strong> at <strong style="color:#fafafa;">${eTime}</strong> has been cancelled.
    </p>
    ${creditLineHtml}
    ${ctaButton("Browse schedule →", actionUrl)}
  `);

  const text = [
    `Hi ${memberName},`,
    ``,
    `Your booking for ${className} on ${classDate} at ${startTime} has been cancelled.`,
    ...(creditRestored ? [``, `Your session credit has been restored.`] : []),
    ``,
    `Browse the schedule: ${actionUrl}`,
    ``,
    `— S&C Performance Coaching`,
  ].join("\n");

  return { subject, html, text };
}

// ─── Class cancelled by the club (staff/gym-initiated) ─────────────────────────

export interface ClassCancelledEmailOpts {
  memberName: string;
  className: string;
  classDate: string;
  startTime: string;
  // Only true when the member's session credit was actually returned.
  creditRestored: boolean;
}

export function classCancelledEmail(opts: ClassCancelledEmailOpts): {
  subject: string;
  html: string;
  text: string;
} {
  const { memberName, className, classDate, startTime, creditRestored } = opts;
  const eName = escapeHtml(memberName);
  const eClass = escapeHtml(className);
  const eDate = escapeHtml(classDate);
  const eTime = escapeHtml(startTime);
  const actionUrl = `${APP_URL}/dashboard/schedule`;
  const subject = `Class cancelled: ${className}`;

  const creditLineHtml = creditRestored
    ? `<p style="margin:0 0 16px;font-size:14px;color:#a1a1aa;">Your session credit has been returned to your account.</p>`
    : "";

  const html = emailWrapper(`Class cancelled: ${eClass}`, `
    <p style="margin:0 0 4px;font-size:12px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:#e4c55a;">Class cancelled</p>
    <h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#fafafa;">A class you booked was cancelled</h1>
    <p style="margin:0 0 12px;font-size:14px;color:#a1a1aa;">Hi ${eName},</p>
    <p style="margin:0 0 16px;font-size:14px;color:#a1a1aa;">
      <strong style="color:#fafafa;">${eClass}</strong> on <strong style="color:#fafafa;">${eDate}</strong> at <strong style="color:#fafafa;">${eTime}</strong> has been cancelled by S&amp;C Performance Coaching. Apologies for the disruption.
    </p>
    ${creditLineHtml}
    <p style="margin:0 0 4px;font-size:14px;color:#a1a1aa;">You can book another session any time.</p>
    ${ctaButton("Browse schedule →", actionUrl)}
  `);

  const text = [
    `Hi ${memberName},`,
    ``,
    `${className} on ${classDate} at ${startTime} has been cancelled by S&C Performance Coaching. Apologies for the disruption.`,
    ...(creditRestored ? [``, `Your session credit has been returned to your account.`] : []),
    ``,
    `Browse the schedule to book another session: ${actionUrl}`,
    ``,
    `— S&C Performance Coaching`,
  ].join("\n");

  return { subject, html, text };
}

// ─── Missed class (no-show) ─────────────────────────────────────────────────────

export interface NoShowEmailOpts {
  memberName: string;
  className: string;
  // Miss number within the calendar month, including this one (1st, 2nd, ...).
  missNumber: number;
}

export function noShowEmail(opts: NoShowEmailOpts): {
  subject: string;
  html: string;
  text: string;
} {
  const { memberName, className, missNumber } = opts;
  const eName = escapeHtml(memberName);
  const eClass = escapeHtml(className);
  const actionUrl = `${APP_URL}/dashboard/schedule`;
  const subject = `We missed you for ${className}`;

  const policyLine = noShowPolicyLine(missNumber);
  const ePolicy = escapeHtml(policyLine);

  const html = emailWrapper(`We missed you: ${eClass}`, `
    <p style="margin:0 0 4px;font-size:12px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:#e4c55a;">Missed class</p>
    <h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#fafafa;">Sorry we missed you today</h1>
    <p style="margin:0 0 12px;font-size:14px;color:#a1a1aa;">Hi ${eName},</p>
    <p style="margin:0 0 16px;font-size:14px;color:#a1a1aa;">
      Sorry we missed you for today's <strong style="color:#fafafa;">${eClass}</strong> class! We understand things can happen last minute, but if you could cancel your booking in future, that would be greatly appreciated.
    </p>
    <p style="margin:0 0 16px;font-size:14px;color:#a1a1aa;">${ePolicy}</p>
    ${ctaButton("Browse schedule →", actionUrl)}
  `);

  const text = [
    `Hi ${memberName},`,
    ``,
    `Sorry we missed you for today's ${className} class! We understand things can happen last minute, but if you could cancel your booking in future, that would be greatly appreciated.`,
    ``,
    policyLine,
    ``,
    `Browse the schedule: ${actionUrl}`,
    ``,
    `— S&C Performance Coaching`,
  ].join("\n");

  return { subject, html, text };
}

// ─── Lapsed membership ─────────────────────────────────────────────────────────

export interface LapsedMembershipEmailOpts {
  memberName: string;
  planName: string | null;
  periodEndDate: string | null;
}

export function lapsedMembershipEmail(opts: LapsedMembershipEmailOpts): {
  subject: string;
  html: string;
  text: string;
} {
  const { memberName, planName, periodEndDate } = opts;
  const eName = escapeHtml(memberName);
  const ePlan = planName ? escapeHtml(planName) : null;
  const eDate = periodEndDate ? escapeHtml(periodEndDate) : null;
  const actionUrl = `${APP_URL}/dashboard/membership`;
  const subject = "Your membership period has ended";

  const whenClause = ePlan
    ? `Your <strong style="color:#fafafa;">${ePlan}</strong> billing period${eDate ? ` ended on <strong style="color:#fafafa;">${eDate}</strong>` : " has ended"}.`
    : `Your billing period${eDate ? ` ended on <strong style="color:#fafafa;">${eDate}</strong>` : " has ended"}.`;

  const html = emailWrapper(subject, `
    <p style="margin:0 0 4px;font-size:12px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:#e4c55a;">Membership</p>
    <h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#fafafa;">Your billing period has ended</h1>
    <p style="margin:0 0 12px;font-size:14px;color:#a1a1aa;">Hi ${eName},</p>
    <p style="margin:0 0 16px;font-size:14px;color:#a1a1aa;">
      ${whenClause} Select your plan again to keep booking classes.
    </p>
    ${ctaButton("Renew membership →", actionUrl)}
  `);

  const textWhenClause = planName
    ? `Your ${planName} billing period${periodEndDate ? ` ended on ${periodEndDate}` : " has ended"}.`
    : `Your billing period${periodEndDate ? ` ended on ${periodEndDate}` : " has ended"}.`;

  const text = [
    `Hi ${memberName},`,
    ``,
    textWhenClause,
    ``,
    `Select your plan again to keep booking classes: ${actionUrl}`,
    ``,
    `— S&C Performance Coaching`,
  ].join("\n");

  return { subject, html, text };
}

export interface LowPassBalanceEmailOpts {
  memberName: string;
  remaining: number;
}

export function lowPassBalanceEmail(opts: LowPassBalanceEmailOpts): {
  subject: string;
  html: string;
  text: string;
} {
  const { memberName, remaining } = opts;
  const eName = escapeHtml(memberName);
  const actionUrl = `${APP_URL}/dashboard/membership`;
  const noun = remaining === 1 ? "class pass" : "class passes";
  const subject = `You have ${remaining} ${noun} remaining`;

  const html = emailWrapper(subject, `
    <p style="margin:0 0 4px;font-size:12px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:#e4c55a;">Class passes</p>
    <h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#fafafa;">${remaining} ${noun} remaining</h1>
    <p style="margin:0 0 12px;font-size:14px;color:#a1a1aa;">Hi ${eName},</p>
    <p style="margin:0 0 16px;font-size:14px;color:#a1a1aa;">
      You have <strong style="color:#fafafa;">${remaining} ${noun}</strong> remaining. Top up on the Membership page so you never miss a session.
    </p>
    ${ctaButton("Top up passes →", actionUrl)}
  `);

  const text = [
    `Hi ${memberName},`,
    ``,
    `You have ${remaining} ${noun} remaining.`,
    ``,
    `Top up on the Membership page: ${actionUrl}`,
    ``,
    `— S&C Performance Coaching`,
  ].join("\n");

  return { subject, html, text };
}

// ─── Password reset ────────────────────────────────────────────────────────────

export interface PasswordResetEmailOpts {
  resetToken: string;
}

export function passwordResetEmail(opts: PasswordResetEmailOpts): {
  subject: string;
  html: string;
  text: string;
} {
  const { resetToken } = opts;
  const actionUrl = `${APP_URL}/reset-password?token=${resetToken}`;
  const subject = "Reset your password";

  const html = emailWrapper(subject, `
    <p style="margin:0 0 4px;font-size:12px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:#e4c55a;">Password reset</p>
    <h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#fafafa;">Reset your password</h1>
    <p style="margin:0 0 16px;font-size:14px;color:#a1a1aa;">
      We received a request to reset your password. This link expires in 15 minutes and can only be used once.
    </p>
    ${ctaButton("Reset password →", actionUrl)}
    <p style="margin:20px 0 0;font-size:12px;color:#52525b;">If you didn&#39;t request this, you can safely ignore this email — your password won&#39;t change.</p>
  `);

  const text = [
    `We received a request to reset your password.`,
    ``,
    `This link expires in 15 minutes and can only be used once:`,
    actionUrl,
    ``,
    `If you didn't request this, you can safely ignore this email — your password won't change.`,
    ``,
    `— S&C Performance Coaching`,
  ].join("\n");

  return { subject, html, text };
}

// ─── Password changed by staff ─────────────────────────────────────────────────
// A security notice only: it never contains the new password.

export function passwordChangedByStaffEmail(): {
  subject: string;
  html: string;
  text: string;
} {
  const subject = "Your password was changed by our team";

  const html = emailWrapper(subject, `
    <p style="margin:0 0 4px;font-size:12px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:#e4c55a;">Account security</p>
    <h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#fafafa;">Your password was changed</h1>
    <p style="margin:0 0 16px;font-size:14px;color:#a1a1aa;">
      A member of our team set a new password on your account. They will have given it to you directly. Once you are signed in, please change it to one only you know.
    </p>
    <p style="margin:20px 0 0;font-size:12px;color:#52525b;">If you weren&#39;t expecting this, contact us straight away.</p>
  `);

  const text = [
    `A member of our team set a new password on your account. They will have given it to you directly.`,
    ``,
    `Once you are signed in, please change it to one only you know.`,
    ``,
    `If you weren't expecting this, contact us straight away.`,
    ``,
    `— S&C Performance Coaching`,
  ].join("\n");

  return { subject, html, text };
}

// ─── Email change verification ─────────────────────────────────────────────

export interface EmailChangeEmailOpts {
  changeToken: string;
}

// Sent to the NEW address only — clicking it is what proves the member
// actually controls that inbox, which is the entire point of the flow (see
// consumeEmailChangeToken in lib/db.ts).
export function emailChangeVerificationEmail(opts: EmailChangeEmailOpts): {
  subject: string;
  html: string;
  text: string;
} {
  const { changeToken } = opts;
  const actionUrl = `${APP_URL}/verify-email-change?token=${changeToken}`;
  const subject = "Confirm your new email address";

  const html = emailWrapper(subject, `
    <p style="margin:0 0 4px;font-size:12px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:#e4c55a;">Email change</p>
    <h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#fafafa;">Confirm your new email</h1>
    <p style="margin:0 0 16px;font-size:14px;color:#a1a1aa;">
      A request was made to change the email on an S&amp;C Performance Coaching account to this address. Confirm it below to complete the change. This link expires in an hour and can only be used once.
    </p>
    ${ctaButton("Confirm this email →", actionUrl)}
    <p style="margin:20px 0 0;font-size:12px;color:#52525b;">If you didn&#39;t request this, you can safely ignore this email — nothing will change.</p>
  `);

  const text = [
    `A request was made to change the email on an S&C Performance Coaching account to this address.`,
    ``,
    `Confirm it here — this link expires in an hour and can only be used once:`,
    actionUrl,
    ``,
    `If you didn't request this, you can safely ignore this email — nothing will change.`,
    ``,
    `— S&C Performance Coaching`,
  ].join("\n");

  return { subject, html, text };
}

// ─── Tier invite ───────────────────────────────────────────────────────────

const INVITE_TIER_LABEL: Record<"app_subscription" | "membership", string> = {
  app_subscription: "App Subscription",
  membership: "Membership",
};

export interface InviteEmailOpts {
  tier: "app_subscription" | "membership";
  inviteToken: string;
  /** The gym doing the inviting. Defaults to S&C Performance Coaching. */
  gymName?: string;
}

export function inviteEmail(opts: InviteEmailOpts): {
  subject: string;
  html: string;
  text: string;
} {
  const { tier, inviteToken } = opts;
  const gymName = (opts.gymName ?? "").trim() || "S&C Performance Coaching";
  const gym = escapeHtml(gymName);
  const tierLabel = INVITE_TIER_LABEL[tier];
  const actionUrl = `${APP_URL}/invite?token=${inviteToken}`;
  const appStoreUrl = appStoreListingUrl();
  const playStoreUrl = playStoreListingUrl();
  const subject = `${gymName} has invited you`;

  const html = emailWrapper(subject, `
    <p style="margin:0 0 4px;font-size:12px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:#e4c55a;">Invite</p>
    <h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#fafafa;">You&#39;re invited to join ${gym}</h1>
    <p style="margin:0 0 16px;font-size:14px;color:#a1a1aa;">
      ${gym} has invited you to join on the S&amp;C app, with ${tierLabel} access.
    </p>
    <ol style="margin:0 0 16px;padding-left:20px;font-size:14px;color:#a1a1aa;line-height:1.7;">
      <li>Tap the button below and create your account with <strong>this email address</strong>, or sign in if you already have one.</li>
      <li>Get the app (links below) and sign in with the same details.</li>
    </ol>
    <p style="margin:0 0 16px;font-size:14px;color:#a1a1aa;">Please use the button first, so your account is with the right gym. This link expires in 7 days and can only be used once.</p>
    ${ctaButton("Accept invite →", actionUrl)}
    <p style="margin:24px 0 8px;font-size:12px;color:#71717a;">Get the app:</p>
    <p style="margin:0;">
      <a href="${appStoreUrl}" style="display:inline-block;margin:0 8px 8px 0;padding:9px 16px;background:#27272a;color:#fafafa;font-size:13px;font-weight:600;border-radius:10px;text-decoration:none;">Download on the App Store</a>
      <a href="${playStoreUrl}" style="display:inline-block;margin:0 8px 8px 0;padding:9px 16px;background:#27272a;color:#fafafa;font-size:13px;font-weight:600;border-radius:10px;text-decoration:none;">Get it on Google Play</a>
    </p>
  `);

  const text = [
    `${gymName} has invited you to join on the S&C app, with ${tierLabel} access.`,
    ``,
    `1. Open this link first, and create your account with this email address (or sign in if you already have one). It expires in 7 days and can only be used once:`,
    `   ${actionUrl}`,
    `2. Get the app and sign in with the same details:`,
    `   App Store: ${appStoreUrl}`,
    `   Google Play: ${playStoreUrl}`,
    ``,
    `— ${gymName}`,
  ].join("\n");

  return { subject, html, text };
}

// ─── Contact form lead (staff notification, not member-facing) ──────────────

export interface ContactInquiryEmailOpts {
  name: string;
  email: string;
  phone: string | null;
  message: string;
}

export function contactInquiryEmail(opts: ContactInquiryEmailOpts): {
  subject: string;
  html: string;
  text: string;
} {
  const { name, email, phone, message } = opts;
  const eName = escapeHtml(name);
  const eEmail = escapeHtml(email);
  const ePhone = phone ? escapeHtml(phone) : null;
  const eMessage = escapeHtml(message).replace(/\n/g, "<br/>");
  const subject = `New website enquiry — ${name}`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><title>${subject}</title></head>
<body style="margin:0;padding:0;background:#09090b;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" border="0">
    <tr><td align="center" style="padding:32px 16px;">
      <table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;">
        <tr><td style="padding-bottom:20px;">
          <span style="font-size:15px;font-weight:700;color:#e4c55a;letter-spacing:0.04em;">S&amp;C Performance Coaching — Website Enquiry</span>
        </td></tr>
        <tr><td style="background:#18181b;border:1px solid #27272a;border-radius:16px;padding:28px 24px;">
          <p style="margin:0 0 4px;font-size:12px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:#e4c55a;">New enquiry</p>
          <h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#fafafa;">${eName}</h1>
          <p style="margin:0 0 6px;font-size:14px;color:#a1a1aa;">Email: <a href="mailto:${eEmail}" style="color:#fafafa;">${eEmail}</a></p>
          ${ePhone ? `<p style="margin:0 0 16px;font-size:14px;color:#a1a1aa;">Phone: <a href="tel:${ePhone}" style="color:#fafafa;">${ePhone}</a></p>` : ""}
          <p style="margin:16px 0 4px;font-size:12px;font-weight:600;letter-spacing:0.1em;text-transform:uppercase;color:#71717a;">Message</p>
          <p style="margin:0;font-size:14px;line-height:1.6;color:#e4e4e7;">${eMessage}</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const text = [
    `New website enquiry — ${name}`,
    ``,
    `Email: ${email}`,
    phone ? `Phone: ${phone}` : null,
    ``,
    `Message:`,
    message,
  ].filter((line) => line !== null).join("\n");

  return { subject, html, text };
}
