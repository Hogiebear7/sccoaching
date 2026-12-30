// The New Year pass follow-up emails (owner plan 2026-12-07). Timed from the buyer's FIRST class, not from the day they paid. Pure scheduling here (testable) plus the send.
// Who gets them: everyone who paid for a pass whose days start at the first class and is for new members only (the New Year pass), whatever their marketing choice (owner
// decision). Stopped by the one-click unsubscribe (which turns "tips" off, the same link every journey email carries) or by switching emails off. Off unless COMMS_ENABLED=true.
import { findPassLedgerByPurchaseId, findProfileByUserId, findUserById, findMembershipPackageById, findPurchasesByUserId, hasEmailSend } from "@/lib/db";
import { newYearEmail, NEW_YEAR_STEP_IDS } from "@/lib/comms-copy";
import { commsEnabled, linksAreReal, unsubscribeHeaders, unsubscribeUrl } from "@/lib/comms";
import { effectivePrefs } from "@/lib/comms-prefs";
import { sendEmail } from "@/lib/email";
import { hasEverHadMembership } from "@/lib/intro-pass";
import { audienceFor } from "@/lib/email-audience";
import { parqRequired } from "@/lib/parq";
import { purchasedPassPools } from "@/lib/payments";

export type NewYearStepId = (typeof NEW_YEAR_STEP_IDS)[number];

/** A step missed by more than this many days is dropped, not sent late. */
export const NEW_YEAR_EXPIRY_DAYS = 3;

export interface StepRule {
  id: string;
  /** "paid" = days after buying; "start" = days after the first class was booked. */
  from: "paid" | "start";
  afterDays: number;
  /** Only while the first class has not been booked yet. */
  onlyUnstarted?: boolean;
  /** Stops as soon as the member has joined a membership. */
  stopsOnMembership?: boolean;
}

export const NEW_YEAR_STEPS: (StepRule & { id: NewYearStepId })[] = [
  { id: "ny-welcome", from: "paid", afterDays: 0 },
  { id: "ny-ready-to-book", from: "paid", afterDays: 7, onlyUnstarted: true },
  { id: "ny-first-week", from: "start", afterDays: 7 },
  { id: "ny-halfway", from: "start", afterDays: 21 },
  { id: "ny-one-week-left", from: "start", afterDays: 35, stopsOnMembership: true },
  { id: "ny-last-day", from: "start", afterDays: 42, stopsOnMembership: true },
  { id: "ny-follow-up", from: "start", afterDays: 49, stopsOnMembership: true },
];

export interface NewYearState {
  paidAtISO: string;
  /** When the first class was booked; null until then. */
  startedAtISO: string | null;
  hasMembership: boolean;
  sent: Set<string>;
  now: Date;
}

/** The next step due, or null. At most one per run, so nobody gets two on the same day. */
export function nextNewYearStep(s: NewYearState): (StepRule & { id: NewYearStepId }) | null {
  return nextJourneyStep(NEW_YEAR_STEPS, s) as (StepRule & { id: NewYearStepId }) | null;
}

/** The same rule for any journey's list of steps (the New Year pass, the first-month pass). */
export function nextJourneyStep(steps: StepRule[], s: NewYearState): StepRule | null {
  for (const step of steps) {
    if (s.sent.has(step.id)) continue;
    if (step.onlyUnstarted && s.startedAtISO) continue;
    if (step.stopsOnMembership && s.hasMembership) continue;
    const base = step.from === "paid" ? s.paidAtISO : s.startedAtISO;
    if (!base) continue;
    const days = (s.now.getTime() - Date.parse(base)) / 86_400_000;
    if (!Number.isFinite(days) || days < step.afterDays) continue;
    if (days >= step.afterDays + NEW_YEAR_EXPIRY_DAYS + 1) continue;
    return step;
  }
  return null;
}

type PassShape = { passStartsAtFirstSession?: boolean; newMembersOnly?: boolean; passValidityDays?: number | null };

/** A new-people-only pass that runs for a month or less from the first class: the EUR 60 first-month offer (owner decision 2026-12-30). It has its own emails (lib/first-month-emails.ts). */
export const FIRST_MONTH_MAX_DAYS = 31;
export function isFirstMonthPackage(pkg: PassShape | undefined): boolean {
  return pkg?.passStartsAtFirstSession === true && pkg.newMembersOnly === true && typeof pkg.passValidityDays === "number" && pkg.passValidityDays <= FIRST_MONTH_MAX_DAYS;
}

/** True for the package that carries these emails: its days start at the first class, it is for new members only, and it runs longer than a month (the 6-week New Year pass). */
export function isNewYearPackage(pkg: PassShape | undefined): boolean {
  return pkg?.passStartsAtFirstSession === true && pkg.newMembersOnly === true && !isFirstMonthPackage(pkg);
}

const dateOf = (iso: string) => new Intl.DateTimeFormat("en-IE", { timeZone: "Europe/Dublin", day: "numeric", month: "long", year: "numeric" }).format(new Date(iso));

/** One buyer's state for one New Year purchase, or null when it is not one (or was never credited). */
export function newYearStateFor(userId: string, purchaseId: string, now: Date, stepIds: readonly string[] = NEW_YEAR_STEP_IDS): (NewYearState & { total: number; left: number; endISO: string | null }) | null {
  const credit = findPassLedgerByPurchaseId(purchaseId).find((e) => e.reason === "purchase");
  if (!credit) return null;
  const pool = purchasedPassPools(userId, now).find((p) => p.purchaseId === purchaseId);
  if (!pool) return null;
  return {
    paidAtISO: credit.createdAt,
    startedAtISO: pool.startedAt ?? null,
    hasMembership: hasEverHadMembership(userId),
    sent: new Set(stepIds.filter((id) => hasEmailSend(`journey:${id}:${purchaseId}`))),
    now,
    total: credit.delta,
    left: Math.max(0, pool.remaining),
    endISO: pool.expiresAt,
  };
}

export async function sendNewYearStep(userId: string, purchaseId: string, stepId: NewYearStepId, numbers: { total: number; left: number; endISO: string | null }): Promise<string> {
  if (!commsEnabled()) return "comms off";
  if (!linksAreReal()) return "APP_URL is not set to the real site";
  const user = findUserById(userId);
  const profile = findProfileByUserId(userId);
  if (!user || user.archivedAt || !profile?.email) return "no address";
  if (profile.emailNotificationsEnabled === false) return "emails switched off";
  if (!effectivePrefs(profile.emailPrefs).tips) return "unsubscribed";

  const built = newYearEmail(stepId, {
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

/** Every paid New Year purchase this member has. */
export function newYearPurchasesOf(userId: string) {
  return findPurchasesByUserId(userId).filter((p) => p.kind === "pass_pack" && p.status === "paid" && isNewYearPackage(findMembershipPackageById(p.productId)));
}
