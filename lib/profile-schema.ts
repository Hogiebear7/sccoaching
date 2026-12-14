import type { DrinkSettings } from "./drink-settings";

export type Gender = "Male" | "Female" | "Other";

export type PrimaryGoal =
  | "Weight Loss"
  | "Build Muscle"
  | "Maintenance"
  | "Injury Recovery"
  | "Sports Performance"
  | "General Health"
  | "Improve Fitness"
  | "Improve Mobility";

export type CycleRegularity = "Regular" | "Irregular" | "Unsure";

// Structured dietary requirements. Preference is a single choice that ranks
// food suggestions; allergies + intolerances/medical are HARD exclusions the
// nutrition engine must never violate (see lib/nutrition-recommendations.ts).
export type DietaryPreference =
  | "standard"
  | "vegetarian"
  | "pescetarian"
  | "vegan"
  | "low_carb"
  | "keto"
  | "paleo"
  | "mediterranean"
  | "intermittent_fasting";

export type CycleEventType = "period_start" | "period_end" | "symptom" | "note";

// Staff roles are hierarchical (coach < admin < admin_manager); see
// lib/permissions.ts for what each can do. "staff" is a legacy alias for a
// full admin that older data may still carry — readDb migrates it to
// "admin_manager" on read (see lib/db.ts).
export type UserRole = "member" | "coach" | "admin" | "admin_manager" | "platform_operator" | "staff";

export type MeasurementUnits = "metric" | "imperial";

export interface UserRecord {
  id: string;
  email: string;
  role: UserRole;
  // Soft-deactivation: an archived account can't sign in and is hidden from
  // the default staff member list, but all history (bookings, purchases,
  // ledger) stays intact and auditable. Optional so pre-existing records
  // without the field read as "not archived".
  archivedAt?: string | null;
  // Which gym (lib/gyms-schema.ts) this account belongs to — a member's own
  // training relationship, or a staff account's employer. Optional/null
  // means "the primary gym" (S&C Performance Coaching, see
  // lib/primary-gym.ts) — every pre-existing account implicitly belongs
  // there, so this needs no backfill migration; only a self-serve gym
  // signup ever sets a real value. Scoping is checked via
  // lib/gym-scope.ts's sameGym(), never by comparing this field directly,
  // so "null means primary" stays a single well-known rule.
  gymId?: string | null;
  // Staff accounts only. When true, this person does not see members' health details (the brief's health cards and the pregnancy/cycle sections of a
  // member's page). Set by an admin manager on the Staff users page. Absent/false = sees them.
  hideMemberHealth?: boolean;
  createdAt: string;
  updatedAt: string;
}

// How a member's weekly calorie budget is spread across the days (see
// docs/nutrition-targets-v2-plan-2026-10.md): the same every day, or more on
// planned training days.
export type CalorieDistribution = "even" | "training";

// The member's everyday activity outside planned training, MacroFactor-style.
// When set, it decides the starting expenditure estimate (resting burn x a
// standard activity factor) instead of the fuel-band heuristic.
export type ActivityLevel = "sedentary" | "light" | "moderate" | "very";

// Tabs a member can put in the phone app's bar (see app-preferences route).
export type AppTab = "schedule" | "workouts" | "nutrition";

export type MenopauseStage = "perimenopause" | "postmenopause";

export interface ProfileRecord {
  userId: string;
  fullName: string;
  email: string;
  phone: string;
  dateOfBirth: string | null;
  gender: Gender;
  primaryGoal: PrimaryGoal;
  // Optional secondary focus alongside the primary goal — same option set,
  // deliberately never required. Optional key (not just nullable) so
  // records from before this field existed stay valid; see db.ts
  // normalization.
  secondaryGoal?: PrimaryGoal | null;
  sportPlayed: string | null;
  currentWeightKg: number | null;
  // Optional so records created before this field existed stay valid;
  // readers should treat null/undefined as "not set" (see db.ts
  // normalization). Unlike currentWeightKg, height isn't synced from a
  // logging feature — it's a single directly-editable value.
  heightCm?: number | null;
  // Mirrors currentWeightKg's sync pattern exactly: the latest
  // BodyFatLogRecord wins, this field is a synced mirror + cold-start
  // fallback for members with no logs yet. See lib/body-fat.ts. Optional
  // for pre-existing records (see db.ts normalization).
  bodyFatPct?: number | null;
  // Weight/body-fat goal timeline — member-set target value(s) and a target
  // date. Either or both of the two target fields may be set; goalTargetDate
  // applies to whichever is set (see lib/body-composition-goal.ts). All
  // optional/nullable for pre-existing records (see db.ts normalization).
  goalWeightKg?: number | null;
  goalBodyFatPct?: number | null;
  goalTargetDate?: string | null;
  // How many days/week the member can train — feeds the "generate timeline"
  // realism report (see lib/body-composition-goal.ts) as a sustainability
  // fraction of the hard safety ceiling. Optional/nullable, same convention
  // as the goal fields above.
  trainingDaysPerWeek?: number | null;
  // Nutrition targets v2: the member's chosen weekly pace (signed % of
  // bodyweight per week, e.g. -0.5) and how their weekly calories are spread.
  // Both optional/nullable; null means "use the default" (see
  // lib/nutrition-target.ts defaultPaceForGoal / resolveDistribution).
  goalPacePctPerWeek?: number | null;
  calorieDistribution?: CalorieDistribution | null;
  activityLevel?: ActivityLevel | null;
  // The phone app's two chosen middle tabs (Schedule/Train/Nutrition), kept
  // on the account so they follow the member across devices. null = never
  // chosen; the app then uses its tier default.
  tabChoice?: AppTab[] | null;
  // Menopause stage the member chose (lib/menopause.ts). Post-menopause
  // switches cycle phase tracking off; null = not set.
  menopauseStage?: MenopauseStage | null;
  // Lets the coach see the stage. Private by default.
  menopauseShareWithCoach?: boolean;
  // Staff paused AI for this member (abuse or a billing problem): when set, every member AI request is refused. Null = not paused.
  aiPausedAt?: string | null;
  // ISO 3166-1 alpha-2 (e.g. "IE", "US") — used to nudge food-search ranking
  // toward locally-relevant results (see lib/food-catalog.ts's country
  // boost). Optional/nullable for pre-existing records (see db.ts
  // normalization); a member who never sets it just gets no boost.
  country?: string | null;
  // The PAR-Q a gym member completes before booking (lib/parq.ts). Health information: only staff with the member's brief see the Yes answers.
  parq?: import("./parq").ParqRecord | null;
  // Optional-email preferences (lib/comms-prefs.ts): getting-started tips (on by default) and marketing (off until the member opts in, with proof of when).
  emailPrefs?: import("./comms-prefs").EmailPrefs | null;
  additionalInfo: string | null;
  // In-case-of-emergency contact — collected at signup, editable from
  // Profile, visible to staff on the member detail page. The second
  // contact is entirely optional; the first is asked for but stored as
  // nullable like other pre-existing-record-compatible fields (see db.ts
  // normalization) rather than enforced at the type level.
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  emergencyContact2Name: string | null;
  emergencyContact2Phone: string | null;
  // Up to 5 exercise names the member has chosen to feature on their
  // Personal Bests card (Workouts tab), in the order they picked them.
  // Synced from mobile via /api/profile/pinned-exercises. Optional/null for
  // records created before this field existed (see db.ts normalization).
  pinnedExercises?: string[] | null;
  // Up to 3 exercises pinned for quick-view on the Workouts tab's
  // Progression chart — a separate, smaller list from pinnedExercises
  // (Personal Bests), since a member may want different exercises featured
  // in each place. See /api/profile/pinned-progression-exercises.
  pinnedProgressionExercises?: string[] | null;
  cycleTrackingEligible: boolean;
  cycleTrackingEnabled: boolean;
  menopauseSupportEnabled: boolean;
  reminderTimingsMins: number[] | null;
  emailNotificationsEnabled: boolean;
  pushNotificationsEnabled: boolean;
  // Optional so records created before this field existed stay valid;
  // readers should treat null/undefined as "metric" (see db.ts normalization).
  preferredUnits?: MeasurementUnits;
  // How long the automatic rest timer counts down for after a set is marked
  // complete during workout logging (Workouts tab), in seconds. Also used as
  // the default when a member manually opens the rest timer. Optional for
  // backward compatibility; readers treat undefined as 90 (see db.ts
  // normalization).
  restTimerSeconds?: number;
  // Programme tab access — off by default, enabled per member by staff.
  // Optional for the same backwards-compatibility reason; treat undefined
  // as false (see db.ts normalization).
  programmeEnabled?: boolean;
  // Last-saved Sports Performance Drink calculator settings (Nutrition tab).
  // Synced from the client so they follow the member across devices, ground
  // the AI coach server-side, and are visible to staff. Optional/null for
  // records created before this field existed (see db.ts normalization).
  drinkSettings?: DrinkSettings | null;
  // When drinkSettings was last synced — shown to staff so they know how
  // current the member's setup is. Null until the first sync.
  drinkSettingsUpdatedAt?: string | null;
  // Dietary requirements. All optional for backward compatibility — readers
  // treat undefined as: preference "standard", empty allergen/intolerance
  // lists, no notes (see db.ts normalization).
  dietaryPreference?: DietaryPreference;
  /** Allergen keys (see ALLERGEN_OPTIONS). Hard exclusions. */
  allergies?: string[];
  /** Intolerance/medical keys (see INTOLERANCE_OPTIONS). Hard exclusions. */
  intolerancesOrMedical?: string[];
  dietaryNotes?: string | null;
  // Profile photo as a small data URL (client downsizes before upload; the
  // API enforces mime and size). Null/undefined = initials avatar.
  avatarDataUrl?: string | null;
  // Accent palette preset id (see lib/palettes.ts). Undefined = default teal.
  palette?: string;
  // Whole-app theme preset id (lib/palettes.ts THEME_OPTIONS). Undefined =
  // default midnight.
  theme?: string;
  onboardingCompleted: boolean;
  // First-login dashboard walkthrough — separate from onboardingCompleted
  // (which just marks the signup wizard as finished). Optional for backward
  // compatibility; readers treat undefined as "not yet seen" (see db.ts
  // normalization).
  dashboardTourCompleted?: boolean;
  // Explicit, informed permission to send this member's own data (typed text, food photos, training and recovery context) to the AI provider. Absent or
  // null means NOT granted, so every AI request is refused before anything is sent. Withdrawing sets it back to null. A newer `version` (the wording of what is
  // shared changed) invalidates an older grant, so the member is asked again. See lib/ai-consent.ts.
  aiDataConsent?: { grantedAt: string; version: number } | null;
  // Members this member has blocked in Community (see lib/community-moderation.ts). The block hides each party from the other; absent means none.
  blockedUserIds?: string[];
  // The gym profile (see GymProfileRecord in lib/db.ts) currently used to
  // filter the exercise library and shape workout generation. null = no
  // active profile, meaning unfiltered ("show all exercises"). Optional for
  // backward compatibility; readers treat undefined as null (see db.ts
  // normalization).
  activeGymProfileId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CycleSettingsRecord {
  userId: string;
  lastPeriodStartDate: string | null;
  averageCycleLengthDays: number | null;
  periodLengthDays: number | null;
  regularity: CycleRegularity | null;
  privateNotes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CyclePrivacyPreferencesRecord {
  userId: string;
  shareCurrentPhaseWithCoach: boolean;
  shareExactDatesWithCoach: boolean;
  shareNotesWithCoach: boolean;
  createdAt: string;
  updatedAt: string;
}

// Private by default, same as cycle tracking — dueDate is derived once from
// the "currently N weeks along" value the member entered (see
// lib/pregnancy.ts's computeDueDate), not asked for directly, since most
// members think in "how far along am I" rather than an LMP/due date.
// shareWithCoach only becomes settable client-side once 12+ weeks along
// (see lib/pregnancy.ts's COACH_SHARE_UNLOCK_WEEKS) — stored regardless so
// a member who unshares later doesn't lose the underlying pregnancy data.
export interface PregnancyStatusRecord {
  userId: string;
  isPregnant: boolean;
  dueDate: string | null;
  /** The baby's actual birth date, set from "Baby has arrived". Null until
      then; the due date stands in for it (see lib/cycle-phase.ts). */
  birthDate?: string | null;
  /** Set after the birth; adds the breastfeeding calorie allowance while
      true. Null before the birth or when the member hasn't said. */
  breastfeeding?: boolean | null;
  /** When the member said they stopped breastfeeding. Burn learning stays
      paused until then (see lib/pregnancy-nutrition.ts). */
  breastfeedingEndedOn?: string | null;
  shareWithCoach: boolean;
  createdAt: string;
  updatedAt: string;
}

// A member's recurring weekly training pattern — the sport/gym/other
// sessions they typically do on each day, distinct from a structured
// TrainingProgram (workout-by-workout plan) and from Schedule bookings
// (specific dated classes). Exists so non-gym training load (a football
// practice, a running club) is visible to the nutrition AI coach and to
// staff, since it never otherwise touches the app's workout-logging data.
export type TrainingDayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6; // matches Date#getDay(), 0 = Sunday
export type TrainingActivityType = "gym" | "sport" | "match" | "cardio" | "rest" | "other";
export type TrainingTimeOfDay = "morning" | "afternoon" | "evening";
export type TrainingIntensity = "light" | "moderate" | "heavy";

export interface WeeklyTrainingSession {
  id: string;
  dayOfWeek: TrainingDayOfWeek;
  label: string;
  activityType: TrainingActivityType;
  timeOfDay: TrainingTimeOfDay | null;
  intensity: TrainingIntensity | null;
  /** Self-reported plan value, not a logged actual — "estimated" prefix
      distinguishes it from WorkoutRecord.durationMins (an actual logged
      session length) and GymClass.durationMins (a fixed class length).
      Optional/nullable so pre-existing sessions read as "not set" (see
      normalizeSessions in app/api/mobile/weekly-training/route.ts). */
  estimatedDurationMins?: number | null;
  notes: string | null;
  /** true = repeats every week (the original, only behavior this had).
      false = a one-off for the specific week named by weekOf — once that
      week is over it's filtered out wherever sessions are read (see
      lib/weekly-training.ts), not deleted. */
  recurring: boolean;
  /** Monday (ISO date) of the week a one-off session belongs to. Only
      meaningful when recurring is false; null for recurring sessions. */
  weekOf: string | null;
  /** Set only on a session auto-created from a class booking (see
      lib/weekly-training-sync.ts) — null for every member-created session.
      Server-owned: never trusted from the client, preserved by id across a
      member's own full-list saves the same way weekOf is (see
      normalizeSessions in app/api/mobile/weekly-training/route.ts). Lets a
      cancelled booking find and remove the session it created, even if the
      member edited it afterward. */
  sourceBookingId: string | null;
  /** Set only on a session auto-created from a saved AI training programme
      (see lib/programme-weekly-sync.ts) — null otherwise. Same server-owned,
      preserve-by-id treatment as sourceBookingId above; lets an archived or
      shortened programme find and remove the sessions it created. */
  sourceProgramId: string | null;
  /** "HH:MM" (24-hour) the member expects to start, if they said. */
  startTime?: string | null;
  /** Remind them an hour before. The reminder itself is scheduled on the phone. */
  remind?: boolean;
  /** Whether this week's occurrence was done or skipped. Server-owned (set by the mark route); weekOf is that week's Monday. */
  mark?: { weekOf: string; status: "done" | "skipped" } | null;
}

export interface WeeklyTrainingScheduleRecord {
  userId: string;
  sessions: WeeklyTrainingSession[];
  updatedAt: string;
}

export interface CycleLogEntryRecord {
  id: string;
  userId: string;
  eventType: CycleEventType;
  eventDate: string;
  note: string | null;
  createdAt: string;
}

export interface SignupAccountValues {
  email: string;
  password: string;
  confirmPassword: string;
}

export interface SignupProfileValues {
  fullName: string;
  phone: string;
  dateOfBirth: string;
  gender: Gender | "";
  primaryGoal: PrimaryGoal | "";
  sportPlayed: string;
  currentWeightKg: string;
  heightCm: string;
  additionalInfo: string;
  // In-case-of-emergency contact. Name + phone are asked for; the second
  // contact is fully optional.
  emergencyContactName: string;
  emergencyContactPhone: string;
  emergencyContact2Name: string;
  emergencyContact2Phone: string;
  // Dietary requirements — all optional at signup.
  dietaryPreference: DietaryPreference | "";
  allergies: string[];
  intolerancesOrMedical: string[];
  dietaryNotes: string;
  // Accent palette preset id (lib/palettes.ts) — always set; defaults to gold.
  palette: string;
  // Whole-app theme preset id — always set; defaults to navy.
  theme: string;
}

export interface SignupCycleValues {
  cycleTrackingEnabled: boolean;
  menopauseSupportEnabled: boolean;
  lastPeriodStartDate: string;
  averageCycleLengthDays: string;
  periodLengthDays: string;
  regularity: CycleRegularity | "";
  privateNotes: string;
  shareCurrentPhaseWithCoach: boolean;
  shareExactDatesWithCoach: boolean;
  shareNotesWithCoach: boolean;
}

export interface SignupFormValues
  extends SignupAccountValues,
    SignupProfileValues,
    SignupCycleValues {}

export const DEFAULT_SIGNUP_VALUES: SignupFormValues = {
  email: "",
  password: "",
  confirmPassword: "",
  fullName: "",
  phone: "",
  dateOfBirth: "",
  gender: "",
  primaryGoal: "",
  sportPlayed: "",
  currentWeightKg: "",
  heightCm: "",
  additionalInfo: "",
  emergencyContactName: "",
  emergencyContactPhone: "",
  emergencyContact2Name: "",
  emergencyContact2Phone: "",
  dietaryPreference: "",
  allergies: [],
  intolerancesOrMedical: [],
  dietaryNotes: "",
  palette: "gold",
  theme: "navy",
  cycleTrackingEnabled: false,
  menopauseSupportEnabled: false,
  lastPeriodStartDate: "",
  averageCycleLengthDays: "",
  periodLengthDays: "",
  regularity: "",
  privateNotes: "",
  shareCurrentPhaseWithCoach: false,
  shareExactDatesWithCoach: false,
  shareNotesWithCoach: false,
};

export function isSportsPerformanceGoal(goal: PrimaryGoal | ""): boolean {
  return goal === "Sports Performance";
}

export function isFemaleGender(gender: Gender | ""): boolean {
  return gender === "Female";
}

export function shouldShowSportPlayed(
  values: Pick<SignupFormValues, "primaryGoal">
): boolean {
  return isSportsPerformanceGoal(values.primaryGoal);
}

export function shouldShowCycleTracking(
  values: Pick<SignupFormValues, "gender">
): boolean {
  return isFemaleGender(values.gender);
}

export function shouldShowCycleFields(
  values: Pick<SignupFormValues, "gender" | "cycleTrackingEnabled">
): boolean {
  return isFemaleGender(values.gender) && values.cycleTrackingEnabled;
}