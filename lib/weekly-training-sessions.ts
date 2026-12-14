import type {
  TrainingActivityType,
  TrainingIntensity,
  TrainingTimeOfDay,
  WeeklyTrainingSession,
} from "./profile-schema";

const MAX_SESSIONS = 21; // generous headroom over 1/day — a day can have AM+PM entries
const MAX_LABEL_LENGTH = 60;
const MAX_NOTES_LENGTH = 200;
const MIN_DURATION_MINS = 5;
const MAX_DURATION_MINS = 300;

const ACTIVITY_TYPES: TrainingActivityType[] = ["gym", "sport", "match", "cardio", "rest", "other"];
const TIME_OF_DAY: TrainingTimeOfDay[] = ["morning", "afternoon", "evening"];
const INTENSITIES: TrainingIntensity[] = ["light", "moderate", "heavy"];

// Normalizes whatever the client sends into a valid session list — same
// discipline as pinned-exercises/drink-settings: the stored record is
// always valid regardless of client input, nothing here trusts the wire.
// weekOf is never taken from the client — a genuinely new one-off is always
// "this week", computed server-side. For an existing one-off being resent
// as part of a full-list save (e.g. the member edited an unrelated
// recurring session), its original weekOf is preserved via
// existingWeekOfById — otherwise every save would silently "renew" old
// one-offs back to the current week and they'd never actually clear.
// sourceBookingId gets the identical treatment: it's server-owned (set only
// by the booking sync in lib/weekly-training-sync.ts), never taken from the
// client, and preserved by id so a member editing an unrelated session
// doesn't accidentally strip the link a synced session needs for cleanup
// when its booking is later cancelled.
export function normalizeSessions(
  input: unknown,
  currentWeekMonday: string,
  existingWeekOfById: Map<string, string | null>,
  existingSourceBookingIdById: Map<string, string | null>,
  existingSourceProgramIdById: Map<string, string | null>,
  existingById: Map<string, WeeklyTrainingSession> = new Map()
): WeeklyTrainingSession[] {
  if (!Array.isArray(input)) return [];

  const result: WeeklyTrainingSession[] = [];

  for (const raw of input) {
    if (typeof raw !== "object" || raw === null) continue;
    const entry = raw as Record<string, unknown>;

    const dayOfWeek = Number(entry.dayOfWeek);
    if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) continue;

    const label = typeof entry.label === "string" ? entry.label.trim().slice(0, MAX_LABEL_LENGTH) : "";
    if (!label) continue;

    const activityType: TrainingActivityType = ACTIVITY_TYPES.includes(entry.activityType as TrainingActivityType)
      ? (entry.activityType as TrainingActivityType)
      : "other";

    const timeOfDay: TrainingTimeOfDay | null = TIME_OF_DAY.includes(entry.timeOfDay as TrainingTimeOfDay)
      ? (entry.timeOfDay as TrainingTimeOfDay)
      : null;

    const intensity: TrainingIntensity | null = INTENSITIES.includes(entry.intensity as TrainingIntensity)
      ? (entry.intensity as TrainingIntensity)
      : null;

    const notes =
      typeof entry.notes === "string" && entry.notes.trim()
        ? entry.notes.trim().slice(0, MAX_NOTES_LENGTH)
        : null;

    const estimatedDurationMins: number | null =
      typeof entry.estimatedDurationMins === "number" &&
      Number.isFinite(entry.estimatedDurationMins) &&
      entry.estimatedDurationMins >= MIN_DURATION_MINS &&
      entry.estimatedDurationMins <= MAX_DURATION_MINS
        ? Math.round(entry.estimatedDurationMins)
        : null;

    const id = typeof entry.id === "string" && entry.id ? entry.id : crypto.randomUUID();
    // Missing/invalid `recurring` defaults to true — an older client that
    // predates this field sends no `recurring` at all, and every session it
    // sends should keep behaving exactly like it always did (always applies).
    const recurring = typeof entry.recurring === "boolean" ? entry.recurring : true;
    const weekOf = recurring ? null : (existingWeekOfById.get(id) ?? currentWeekMonday);
    const sourceBookingId = existingSourceBookingIdById.get(id) ?? null;
    const sourceProgramId = existingSourceProgramIdById.get(id) ?? null;

    // Older apps don't send a start time or reminder, so what was there is kept rather than wiped by their save.
    const before = existingById.get(id);
    const startTime =
      entry.startTime === undefined
        ? (before?.startTime ?? null)
        : typeof entry.startTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(entry.startTime)
          ? entry.startTime
          : null;
    const remind = !!startTime && (entry.remind === undefined ? !!before?.remind : entry.remind === true);
    const mark = before?.mark ?? null;

    result.push({
      id,
      dayOfWeek: dayOfWeek as WeeklyTrainingSession["dayOfWeek"],
      label,
      activityType,
      timeOfDay,
      intensity,
      notes,
      estimatedDurationMins,
      recurring,
      weekOf,
      sourceBookingId,
      sourceProgramId,
      ...(startTime ? { startTime, remind } : {}),
      ...(mark ? { mark } : {}),
    });

    if (result.length >= MAX_SESSIONS) break;
  }

  return result;
}
