// The first-month pass follow-up emails (owner decision 2026-12-30): for the EUR 60 first month of Semi-Private, new people only, days counted from the first class.
// Same rules and timing machinery as the New Year pass emails (lib/new-year-emails.ts); only the steps and the wording differ. Who gets them: everyone who paid for a pass
// that starts at the first class, is for new members only and runs for a month or less. Stopped by the one-click unsubscribe or by switching emails off. Off unless COMMS_ENABLED=true.
import { findMembershipPackageById, findProfileByUserId, findPurchasesByUserId, findUserById } from "@/lib/db";
import { firstMonthEmail, FIRST_MONTH_STEP_IDS } from "@/lib/comms-copy";
import { commsEnabled, linksAreReal, unsubscribeHeaders, unsubscribeUrl } from "@/lib/comms";
import { effectivePrefs } from "@/lib/comms-prefs";
import { sendEmail } from "@/lib/email";
import { audienceFor } from "@/lib/email-audience";
import { parqRequired } from "@/lib/parq";
import { isFirstMonthPackage, newYearStateFor, nextJourneyStep, type StepRule } from "@/lib/new-year-emails";

export type FirstMonthStepId = (typeof FIRST_MONTH_STEP_IDS)[number];

export const FIRST_MONTH_STEPS: (StepRule & { id: FirstMonthStepId })[] = [
  { id: "fm-welcome", from: "paid", afterDays: 0 },
  { id: "fm-ready-to-book", from: "paid", afterDays: 7, onlyUnstarted: true },
  { id: "fm-first-week", from: "start", afterDays: 7 },
  { id: "fm-halfway", from: "start", afterDays: 14 },
  { id: "fm-one-week-left", from: "start", afterDays: 21, stopsOnMembership: true },
  { id: "fm-last-day", from: "start", afterDays: 29, stopsOnMembership: true },
  { id: "fm-follow-up", from: "start", afterDays: 36, stopsOnMembership: true },
];

/** One buyer's state for one first-month purchase, or null when it is not one (or was never credited). */
export function firstMonthStateFor(userId: string, purchaseId: string, now: Date) {
  return newYearStateFor(userId, purchaseId, now, FIRST_MONTH_STEP_IDS);
}

export function nextFirstMonthStep(state: NonNullable<ReturnType<typeof firstMonthStateFor>>): (StepRule & { id: FirstMonthStepId }) | null {
  return nextJourneyStep(FIRST_MONTH_STEPS, state) as (StepRule & { id: FirstMonthStepId }) | null;
}

const dateOf = (iso: string) => new Intl.DateTimeFormat("en-IE", { timeZone: "Europe/Dublin", day: "numeric", month: "long", year: "numeric" }).format(new Date(iso));

export async function sendFirstMonthStep(userId: string, purchaseId: string, stepId: FirstMonthStepId, numbers: { total: number; left: number; endISO: string | null }): Promise<string> {
  if (!commsEnabled()) return "comms off";
  if (!linksAreReal()) return "APP_URL is not set to the real site";
  const user = findUserById(userId);
  const profile = findProfileByUserId(userId);
  if (!user || user.archivedAt || !profile?.email) return "no address";
  if (profile.emailNotificationsEnabled === false) return "emails switched off";
  if (!effectivePrefs(profile.emailPrefs).tips) return "unsubscribed";

  const built = firstMonthEmail(stepId, {
    name: profile.fullName || "",
    unsubscribeUrl: unsubscribeUrl(userId, "tips"),
    parqOn: parqRequired(),
    audience: audienceFor(userId),
    total: numbers.total,
    used: numbers.total - numbers.left,
    left: numbers.left,
    endDate: numbers.endISO ? dateOf(numbers.endISO) : "",
  });
  if (!built) return "unknown step";
  await sendEmail({ to: profile.email, ...built, headers: unsubscribeHeaders(userId, "tips"), kind: `journey:${stepId}`, dedupeKey: `journey:${stepId}:${purchaseId}` });
  return "sent";
}

/** Every paid first-month purchase this member has. */
export function firstMonthPurchasesOf(userId: string) {
  return findPurchasesByUserId(userId).filter((p) => p.kind === "pass_pack" && p.status === "paid" && isFirstMonthPackage(findMembershipPackageById(p.productId)));
}
