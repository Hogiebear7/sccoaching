// Workplace gyms (for example a company's own staff gym): the optional extra sign-up questions, locked answers, status-based prices and induction start.
// Types and checks only, safe to import from the browser. The rules that read or write the datastore are in lib/workplace.ts.
// Off for every gym until its own admin switches it on (Staff > Workplace sign-ups).

export type WorkplaceQuestionType = "text" | "choice";

export interface WorkplaceQuestion {
  id: string;
  /** What the member is asked, for example "Badge number". */
  label: string;
  type: WorkplaceQuestionType;
  /** The dropdown answers. Empty for a typed answer. */
  options: string[];
  /** A dropdown only, and at most one: a price can be limited to one of its answers. */
  setsPrice?: boolean;
  /** A typed answer only: no two people at the gym may give the same one. */
  onePerPerson?: boolean;
}

export interface WorkplaceReportSettings {
  emails: string[];
  /** Days of the week the email goes out, 0 = Sunday. */
  days: number[];
  /** Irish times on the hour, "07:00". */
  times: string[];
}

export interface WorkplaceSettings {
  enabled: boolean;
  /** When it was first switched on. People who had already paid before this are not asked to do an induction. */
  enabledAt: string | null;
  questions: WorkplaceQuestion[];
  /** The class type (its slug) whose classes are inductions. */
  inductionClassType: string;
  /** The warning the member ticks when confirming their details. */
  warning: string;
  report: WorkplaceReportSettings;
  /** The last send time already dealt with, "YYYY-MM-DDTHH:00" in Irish time. */
  lastReportSlot?: string | null;
}

export interface WorkplaceDetailChange {
  at: string;
  byUserId: string;
  byName: string;
  changes: string[];
}

export interface WorkplaceInduction {
  bookingId: string;
  classId: string;
  /** The class start the member picked (ISO). */
  startsAt: string;
  bookedAt: string;
}

export interface WorkplaceMemberRecord {
  userId: string;
  gymId: string;
  /** Question id to answer. */
  answers: Record<string, string>;
  confirmedAt: string;
  warningText: string;
  /** Had already paid this gym before it switched workplace sign-ups on. */
  inductionExempt: boolean;
  changes: WorkplaceDetailChange[];
  induction?: WorkplaceInduction | null;
  /** When a payment from this member first went through. */
  paidAt?: string | null;
  /** The date Stripe was told to take the first payment (ISO), while it is still to come. */
  chargeOn?: string | null;
  /** Set once the induction is attended and payment has gone through: the date of the induction (YYYY-MM-DD). */
  startDate?: string | null;
  /** The date their membership was found to have ended (YYYY-MM-DD). */
  leftDate?: string | null;
  /** When the email telling the gym about the start, or the leaving, was sent. */
  startReportedAt?: string | null;
  leftReportedAt?: string | null;
  /** Kept only when a listed person deletes their account, until the gym has been told they left. */
  removedName?: string | null;
}

export const DEFAULT_WORKPLACE_WARNING = "I confirm these details are correct. Submitting incorrect information may result in loss of membership without refund.";

export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const MAX_QUESTIONS = 6;
const MAX_OPTIONS = 10;
const MAX_EMAILS = 5;
const MAX_TIMES = 4;

export function defaultWorkplaceSettings(): WorkplaceSettings {
  return {
    enabled: false,
    enabledAt: null,
    questions: [
      { id: "badge", label: "Badge number", type: "text", options: [], onePerPerson: true },
      { id: "status", label: "Employment status", type: "choice", options: ["Full-time employee", "Contractor"], setsPrice: true },
    ],
    inductionClassType: "",
    warning: DEFAULT_WORKPLACE_WARNING,
    report: { emails: [], days: [1], times: ["09:00"] },
  };
}

export function priceQuestion(settings: Pick<WorkplaceSettings, "questions">): WorkplaceQuestion | null {
  return settings.questions.find((q) => q.type === "choice" && q.setsPrice) ?? null;
}

type Checked<T> = { ok: true; value: T } | { ok: false; message: string };

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** The gym's own settings form. `newId` gives a new question its id. */
export function checkWorkplaceSettings(input: unknown, newId: () => string): Checked<Omit<WorkplaceSettings, "enabledAt" | "lastReportSlot">> {
  const body = (input ?? {}) as Record<string, unknown>;
  const enabled = body.enabled === true;
  const rawQuestions = Array.isArray(body.questions) ? body.questions : [];
  if (rawQuestions.length > MAX_QUESTIONS) return { ok: false, message: `Use ${MAX_QUESTIONS} questions at most.` };

  const questions: WorkplaceQuestion[] = [];
  const ids = new Set<string>();
  const labels = new Set<string>();
  for (const raw of rawQuestions) {
    const q = (raw ?? {}) as Record<string, unknown>;
    const label = text(q.label, 60);
    if (!label) return { ok: false, message: "Every question needs a name." };
    if (labels.has(label.toLowerCase())) return { ok: false, message: `Two questions are called "${label}".` };
    labels.add(label.toLowerCase());
    const type: WorkplaceQuestionType = q.type === "choice" ? "choice" : "text";
    const options: string[] = [];
    if (type === "choice") {
      for (const o of Array.isArray(q.options) ? q.options : []) {
        const option = text(o, 40);
        if (option && !options.some((x) => x.toLowerCase() === option.toLowerCase())) options.push(option);
      }
      if (options.length < 2 || options.length > MAX_OPTIONS) return { ok: false, message: `"${label}" needs between 2 and ${MAX_OPTIONS} different answers.` };
    }
    let id = typeof q.id === "string" && /^[a-z0-9-]{1,40}$/i.test(q.id) ? q.id : "";
    if (!id || ids.has(id)) id = newId();
    ids.add(id);
    questions.push({ id, label, type, options, ...(type === "choice" && q.setsPrice === true ? { setsPrice: true } : {}), ...(type === "text" && q.onePerPerson === true ? { onePerPerson: true } : {}) });
  }
  if (questions.filter((q) => q.setsPrice).length > 1) return { ok: false, message: "Only one dropdown can decide the price." };

  const inductionClassType = text(body.inductionClassType, 80);
  const warning = text(body.warning, 500) || DEFAULT_WORKPLACE_WARNING;

  const report = (body.report ?? {}) as Record<string, unknown>;
  const emails: string[] = [];
  for (const raw of Array.isArray(report.emails) ? report.emails : []) {
    const email = text(raw, 200).toLowerCase();
    if (!email) continue;
    if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email)) return { ok: false, message: `"${email}" is not an email address.` };
    if (!emails.includes(email)) emails.push(email);
  }
  if (emails.length > MAX_EMAILS) return { ok: false, message: `Use ${MAX_EMAILS} email addresses at most.` };
  const days = [...new Set((Array.isArray(report.days) ? report.days : []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
  const times = [...new Set((Array.isArray(report.times) ? report.times : []).filter((t): t is string => typeof t === "string" && /^([01]\d|2[0-3]):00$/.test(t)))].sort();
  if (times.length > MAX_TIMES) return { ok: false, message: `Use ${MAX_TIMES} send times at most.` };
  if (emails.length > 0 && (days.length === 0 || times.length === 0)) return { ok: false, message: "Choose at least one day and one time for the email, or remove the email addresses." };

  if (enabled) {
    if (questions.length === 0) return { ok: false, message: "Add at least one question." };
    if (!inductionClassType) return { ok: false, message: "Choose which class type is your induction." };
  }

  return { ok: true, value: { enabled, questions, inductionClassType, warning, report: { emails, days, times } } };
}

/** A member's (or staff member's) answers to the gym's questions. Every question must be answered. */
export function checkWorkplaceAnswers(settings: Pick<WorkplaceSettings, "questions">, input: unknown): Checked<Record<string, string>> {
  const body = (input ?? {}) as Record<string, unknown>;
  const answers: Record<string, string> = {};
  for (const q of settings.questions) {
    const value = text(body[q.id], 80);
    if (!value) return { ok: false, message: q.type === "choice" ? `Choose your ${q.label.toLowerCase()}.` : `Enter your ${q.label.toLowerCase()}.` };
    if (q.type === "choice" && !q.options.includes(value)) return { ok: false, message: `Choose your ${q.label.toLowerCase()} from the list.` };
    answers[q.id] = value;
  }
  return { ok: true, value: answers };
}

/** Whether a price may be shown to, and bought by, someone with these answers. A limited price is never offered where the limit can't be checked. */
export function audienceAllows(audience: string | null | undefined, settings: Pick<WorkplaceSettings, "questions"> | null, answers: Record<string, string> | null): boolean {
  if (!audience) return true;
  const question = settings ? priceQuestion(settings) : null;
  return !!question && !!answers && answers[question.id] === audience;
}
