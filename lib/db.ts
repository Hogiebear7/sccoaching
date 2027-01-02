import { creditState, overflowDrawUsd, type AiTopUp, type AiTopUpDraw } from "@/lib/ai-topup";
import { DatastoreError, parseDatastoreText, readInTurn, writeInTurn } from "@/lib/datastore/core";
import fs from "fs";
import path from "path";
import { randomUUID, randomBytes, createHash } from "crypto";

import type {
  CalorieDistribution,
  CyclePrivacyPreferencesRecord,
  CycleSettingsRecord,
  PregnancyStatusRecord,
  ProfileRecord,
  UserRecord,
  UserRole,
  WeeklyTrainingScheduleRecord,
  WeeklyTrainingSession,
} from "@/lib/profile-schema";
import type { GymRecord } from "@/lib/gyms-schema";
import type { MicroMap } from "@/lib/micronutrients";
import { isStaffRole } from "@/lib/permissions";
import { getConfiguredDataDir } from "@/lib/app-config";
import { deletedOwnerId, MemberDeletionRefused } from "@/lib/member-deletion-guard";
import type { WorkplaceMemberRecord } from "@/lib/workplace-shared";
import type { TreatmentBookingRecord, TreatmentRecord } from "@/lib/treatments-shared";

export type StoredUser = UserRecord & { passwordHash: string };

interface ResetTokenRecord {
  tokenHash: string;
  userId: string;
  expiresAt: string;
  createdAt: string;
}

// Single-use, 60s-lived token that hands a member's identity across the OS
// browser boundary when the mobile app opens a web page that needs a real
// session (e.g. "Manage membership on web") — mints via an authenticated
// mobile call, redeemed once by app/api/auth/web-handoff/route.ts to set the
// real session cookie. Same tokenHash-only-on-disk discipline as
// ResetTokenRecord, just far shorter-lived since it's consumed within one
// browser hop rather than emailed and held onto.
interface MobileHandoffTokenRecord {
  tokenHash: string;
  userId: string;
  expiresAt: string;
  createdAt: string;
}

// A member requesting a change of their account email — the new address is
// only ever applied once they click the link sent TO THAT NEW ADDRESS (never
// the old one), which is what actually proves they control it. Same
// tokenHash-only-on-disk discipline as ResetTokenRecord.
interface EmailChangeRequestRecord {
  tokenHash: string;
  userId: string;
  newEmail: string;
  expiresAt: string;
  createdAt: string;
}

export type InviteStatus = "pending" | "redeemed" | "expired" | "revoked";

// Staff-issued invite granting a specific tier on redemption (see
// lib/member-access.ts). Looked up by tokenHash, same pattern as
// ResetTokenRecord — the raw token only ever exists in the emailed link.
export interface InviteRecord {
  id: string;
  email: string;
  tier: "app_subscription" | "membership";
  tokenHash: string;
  status: InviteStatus;
  invitedByStaffId: string;
  createdAt: string;
  expiresAt: string;
  redeemedAt: string | null;
  redeemedByUserId: string | null;
}

export type ProgrammeStatus = "active" | "paused" | "completed";

export interface ProgrammeRecord {
  id: string;
  userId: string;
  title: string;
  phase: string | null;
  focus: string | null;
  status: ProgrammeStatus;
  startDate: string | null;
  currentWeek: number | null;
  totalWeeks: number | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ExerciseSection =
  | "upper_push"
  | "upper_pull"
  | "lower_push"
  | "lower_pull"
  | "core"
  | "cardio";

export interface ExerciseRecord {
  id: string;
  name: string;
  section: ExerciseSection;
  /** What the exercise is / what it trains — shown in the member library. */
  description?: string | null;
  /** Coaching cues, one thought per line — shown in the member library. */
  cues?: string | null;
  /** The gym that added it. Absent or null = S&C's own (every exercise from before gyms could add their own). Everyone can see and use every exercise; only the gym that added one, and S&C, can change it (lib/exercise-ownership.ts). */
  gymId?: string | null;
  createdAt: string;
  updatedAt: string;
}

// Snapshot stored inline on each session row so historical records remain
// readable even if the library exercise is later renamed or deleted.
// "standard" is the default/omitted case. The rest describe how a set (or a
// whole exercise, when no per-set breakdown is given) was actually
// performed — member self-logged, not prescribed.
export type WorkoutSetType = "standard" | "warmup" | "dropset" | "myoset" | "failure" | "partial";

export interface WorkoutExerciseEntry {
  exerciseId: string | null;
  name: string;
  /** Shared/summary weight. When setDetails is present, per-set values win. */
  weight: string | null;
  reps: number | null;
  sets: number | null;
  /** Rate of perceived exertion 1-10 — used by class workout recording. */
  rpe?: number | null;
  /** Reps in reserve 0-5 — member self-logged effort ("how many more could
      you have done"), distinct from staff-recorded rpe above. */
  rir?: number | null;
  /** Per-set weight/reps when they differ between sets. Length matches the
      performed sets; null/absent = the shared weight/reps applied to all. */
  setDetails?: {
    weight: string | null;
    reps: number | null;
    setType?: WorkoutSetType | null;
    /** Per-side reps for a unilateral set (perSide true) — reps is null when
        these are used, and vice versa. */
    repsRight?: number | null;
    repsLeft?: number | null;
  }[] | null;
  /** Applies when setDetails isn't used (or as this exercise's default set
      type) — e.g. "this whole exercise was to failure". */
  setType?: WorkoutSetType | null;
  /** Exercises sharing the same non-null group id within one session were
      performed back-to-back as a superset — member self-tagged, not a
      separate record. Order within the session implies the pairing order. */
  supersetGroup?: string | null;
  /** True when reps/weight were performed per side (unilateral exercise —
      e.g. single-arm row), rather than combined across both sides. */
  perSide?: boolean | null;
  /** Place in the whole workout, exercises and cardio together (0, 1, 2 ...). Absent on entries saved before ordering existed, which show
      every exercise first and then the cardio. */
  order?: number | null;
  /** The body part the member picked for an exercise of their own that is not in the library, so it shows the same muscle picture as the rest. Absent for
      library exercises and on older entries. */
  muscleSection?: ExerciseSection | null;
  notes: string | null;
}

export interface WorkoutRunEntry {
  distance: number | null;
  distanceUnit: "km";
  durationSecs: number | null;
  reps: number | null;
  sets: number | null;
  notes: string | null;
  /** What kind of cardio ("Add cardio"); absent on older entries = run. */
  cardioType?: import("./workout-entries").CardioType;
  /** Machine level or incline (0-30), when given. */
  level?: number | null;
  /** Place in the whole workout, exercises and cardio together; see WorkoutExerciseEntry.order. */
  order?: number | null;
  /** "ST1", "ST2" ...: cardio done back to back with the exercises sharing this label; see WorkoutExerciseEntry.supersetGroup. */
  supersetGroup?: string | null;
}

export interface WorkoutSessionRecord {
  id: string;
  userId: string;
  date: string;
  title: string;
  durationMins: number | null;
  notes: string | null;
  exercises: WorkoutExerciseEntry[];
  runs: WorkoutRunEntry[];
  /** Set when this session was synced from a class workout. Member edits
      are allowed until the end of the class's calendar day; after that
      only staff re-sync changes it. */
  classId?: string | null;
  /** Staff member who recorded/synced the class result. */
  recordedByStaffId?: string | null;
  /** Overall session RPE (1-10) and free-text notes from the post-workout
      "How did that feel?" prompt — distinct from any per-exercise rir/rpe.
      Feeds the workout review and the AI report. */
  sessionRpe?: number | null;
  feelingNotes?: string | null;
  /** Device-local hour (0-23) the member's live workout timer was actually
      started, sent as-is from the phone (already resolved to local time,
      no timezone stored or needed server-side). Null/undefined for a
      workout logged after the fact with no live timer run — deliberately
      never backfilled or guessed. Feeds time-of-day framing in the AI
      workout review (lib/workout-review.ts). */
  startedAtHour?: number | null;
  /** Cached AI-generated session review paragraph (lib/workout-review.ts +
      generateWorkoutReview) — generated once on first request, not
      regenerated on every fetch. Cleared implicitly by never being set;
      there's no invalidation since the underlying session data driving it
      doesn't change after logging. */
  reviewText?: string | null;
  reviewGeneratedAt?: string | null;
  /** Hides this one session from the member's followers' Community feed —
      a per-post opt-out, distinct from CommunityPrivacyRecord's blanket
      leaderboard toggle. Undefined/false = visible. */
  isPrivate?: boolean;
  /** Set when staff remove this session from Community after a member report. Unlike isPrivate the owner cannot turn it back on: the
      visibility route refuses while this is set. The session stays in the owner's own history. */
  communityRemovedAt?: string | null;
  /** What the member's watch reported (POST .../wearable). Half of the
      calories count towards that day's target; heart rate is for the
      review only. */
  wearableCalories?: number | null;
  avgHr?: number | null;
  maxHr?: number | null;
  createdAt: string;
  updatedAt: string;
}

// The workout content staff record for a class: a template of exercises
// (with default loading) plus session-level notes. Per-member RESULTS are
// not stored here — they sync into each member's own WorkoutSessionRecord,
// keyed by (classId, userId), so member history is the single source of
// performed work.
export interface ClassWorkoutRecord {
  classId: string;
  notes: string | null;
  exercises: WorkoutExerciseEntry[];
  /** Cardio done in the class (bike, row, run ...), in the same shape as a member's own cardio. Absent on workouts saved before this existed. */
  runs?: WorkoutRunEntry[];
  /** When the coach sent the "well done, have a look at your workout" recap to the people who came. Null or absent until then. */
  recapSentAt?: string | null;
  updatedByStaffId: string;
  createdAt: string;
  updatedAt: string;
}

// ── Training programs — staff-assigned, MacroFactor-style day blocks ───────
// A program is a named set of day templates (Workout A/B/C/D, rest days,
// etc.) a coach assigns to one member. The member works through days in
// order via currentDayIndex, which advances each time they mark the current
// day complete — it does not lock to calendar dates, matching the reference
// app's "just do the next one" model rather than a rigid weekly schedule.
export type ProgramDayType = "workout" | "rest" | "test";
export type TrainingProgramStatus = "active" | "paused" | "archived";

export interface PrescribedSet {
  reps: string | null;
  weight: string | null;
  setType: WorkoutSetType | null;
}

export interface PrescribedExercise {
  /** Stable within the program day — lets the member UI track per-exercise
      completion without depending on array position. */
  id: string;
  exerciseId: string | null;
  name: string;
  muscleTags: string[];
  targetSets: number | null;
  /** e.g. "8-10" or "AMRAP" — free text since prescriptions aren't always a
      single number. Used when sets (per-set breakdown) isn't given. */
  targetReps: string | null;
  targetWeight: string | null;
  setType: WorkoutSetType | null;
  sets: PrescribedSet[] | null;
  /** Exercises sharing the same non-null group id within one day are
      prescribed as a superset. */
  supersetGroup: string | null;
  notes: string | null;
  /** Present only for an AI-prescribed running/conditioning protocol day
      (see ProgrammeConditioningProtocol in lib/ai.ts) — its presence, not a
      separate kind/type field, is what marks this as a run rather than a
      strength exercise. Mobile seeds this into a Run log entry instead of a
      normal exercise row; every other function that rebuilds or matches
      PrescribedExercise[] (applyExerciseRefresh, resolveNextCycleTargets,
      programme-checkin's exerciseTrends) must treat its presence as a
      reason to skip/exclude, not process as a strength exercise. */
  conditioningProtocol?: {
    structure: "intervals" | "continuous";
    reps: number | null;
    distanceMeters: number | null;
    description: string;
  } | null;
}

export interface ProgramDayRecord {
  id: string;
  label: string;
  type: ProgramDayType;
  exercises: PrescribedExercise[];
}

export type TrainingProgramSource = "staff" | "ai";

export interface TrainingProgramRecord {
  id: string;
  userId: string;
  name: string;
  status: TrainingProgramStatus;
  days: ProgramDayRecord[];
  /** Index into days[] the member should do next. Advances (with wraparound)
      each time the current day is marked complete. */
  currentDayIndex: number;
  createdByStaffId: string;
  createdAt: string;
  updatedAt: string;
  /** Undefined on every program created before this field existed — read as
      `source ?? "staff"`, never written as undefined going forward. */
  source?: TrainingProgramSource;
  /** Only set for source: "ai" programs. days[] is one week's template;
      this is how many weeks the member asked for. Null for staff programs,
      which have no week concept. */
  totalWeeks?: number | null;
  /** How many times currentDayIndex has wrapped back to day 0 — the basis
      for "Week X of Y" display and for triggering a progressive-overload
      recompute on wrap (see lib/training-programs.ts). */
  completedCycles?: number;
  /** When the current cycle began — reset every time completedCycles
      increments. Scopes the progressive-overload lookup to sessions logged
      during THIS cycle, not older history (which is still used, separately,
      to seed a brand-new program's very first targets). */
  cycleStartedAt?: string | null;
  /** One entry per cycle that has ever completed, appended at the moment a
      wrap happens (see computeAdvancedProgram in lib/training-programs.ts).
      cycleStartedAt only tracks the CURRENT cycle's start — this is what
      lets a later check-in look back at a specific finished cycle's real
      date window to pull its logged sessions, since nothing else records
      where a past cycle began or ended. */
  cycleSummaries?: { cycleIndex: number; startedAt: string; endedAt: string }[];
  /** Generation inputs, kept for "regenerate with the same brief" and for
      display — not used by any logic that decides today's targets. */
  aiMeta?: {
    goal: string;
    splitStyle: string;
    daysPerWeek: number;
    sessionMinutes: number;
    equipmentSlugs: string[];
    gymProfileId: string | null;
    notes: string | null;
    generatedAt: string;
    /** Why this split/balance fits the member's goal, and an honest read on
        how demanding it'll feel — shown in the mobile programme preview.
        Undefined for programmes saved before this field existed. */
    rationale?: string | null;
    /** Which exercise-picking template generated this programme's days —
        "fullBody"/"upperLower" use the compound-first movement-pattern
        picker, "freeform" is the older AI-driven body-part balance.
        Undefined for programmes saved before this field existed, which is
        equivalent to "freeform" everywhere this is read. */
    splitMode?: "fullBody" | "upperLower" | "freeform" | null;
  } | null;
  /** Baseline + periodic retest days, computed at generation time (weeks are
      deterministic — see computeCheckpointWeeks in lib/training-programs.ts —
      only the AI-authored test content is generated). weekNumber is 1-based
      against totalWeeks/completedCycles, not a calendar week. Undefined for
      staff programs and for ai programs created before this field existed. */
  testCheckpoints?: { weekNumber: number; day: ProgramDayRecord }[];
  /** Set by accepting a check-in's pace-adjustment proposal (see
      generateProgrammeCheckIn in lib/ai.ts) — shifts the RIR comfort
      threshold resolveNextCycleTargets uses each cycle. "normal" and
      undefined behave identically; undefined is just "never adjusted". */
  progressBias?: "accelerate" | "normal" | "hold_back";
  /** One entry per completed cycle, appended lazily on first open of that
      cycle's check-in screen (see app/api/mobile/programs/[id]/checkin/
      [cycle]/route.ts) — never regenerated once cached. */
  checkIns?: {
    cycleIndex: number;
    generatedAt: string;
    feedbackText: string;
    adjustmentProposal: {
      type: "accelerate" | "hold_back" | "expedite_timeline";
      rationale: string;
      proposedTotalWeeks?: number;
    } | null;
    adjustmentDecision: "accepted" | "declined" | null;
    /** A separate, independent proposal from adjustmentProposal above —
        offered only on a refresh-eligible week (see computeCheckpointWeeks
        in lib/training-programs.ts, same cadence minus week 1), regardless
        of whether a pace/timeline adjustment is also on offer that cycle.
        Accepting swaps every workout day's exercises for different ones
        within the same muscle groups (see applyExerciseRefresh) — it never
        touches which exercises get PICKED via a second AI decision, only
        whether/when the offer appears. */
    exerciseRefreshProposal: { rationale: string } | null;
    exerciseRefreshDecision: "accepted" | "declined" | null;
  }[];
}

// ── Workout templates — member-owned reusable workouts (the "Library"). A
// member builds these themselves to start a familiar session quickly;
// distinct from TrainingProgramRecord above, which is staff-assigned.
// archivedAt !== null hides it from the Library but keeps it browsable in
// the Archive screen rather than losing it outright.
export interface WorkoutTemplateRecord {
  id: string;
  userId: string;
  name: string;
  exercises: PrescribedExercise[];
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

// ── Shopping list + saved recipes — member-owned, flat (no aisle/category
// grouping by design). Both an item and a recipe ingredient keep displayText
// (what the member actually sees/typed) alongside normalizedName/quantity/
// unit as best-effort structure, never ONLY a flat string — this is what
// lets "add ingredients from a saved recipe" merge sensibly against what's
// already on the list, and leaves room for a future pantry/food-planning
// feature to match against normalizedName without a re-migration.
export interface RecipeIngredientEntry {
  displayText: string;
  normalizedName: string | null;
  quantity: number | null;
  unit: string | null;
}

export interface RecipeRecord {
  id: string;
  userId: string;
  title: string;
  ingredients: RecipeIngredientEntry[];
  notes: string | null;
  // "meal-suggest" = saved from a What Can I Make? suggestion (provenance
  // for the ingredient parsing quality — those strings were AI-generated
  // prose, not user-typed, so quantity/unit parsing is best-effort at best).
  source: "meal-suggest" | "manual";
  /** The step-by-step method, when one was made for it. Absent on recipes saved without one. */
  steps?: string[];
  /** Times and estimated nutrition from the meal idea it came from. Absent on older and hand-made recipes. */
  prepMinutes?: number;
  cookMinutes?: number;
  nutrition?: { calories: number; proteinG: number; carbsG: number; fatG: number };
  createdAt: string;
  updatedAt: string;
}

export interface ShoppingListItemRecord {
  id: string;
  userId: string;
  displayText: string;
  normalizedName: string | null;
  quantity: number | null;
  unit: string | null;
  checked: boolean;
  // Which saved recipe this was added from, if any — provenance only, not
  // used to cascade-delete on recipe removal (a shopping list item outlives
  // the recipe it came from).
  sourceRecipeId: string | null;
  createdAt: string;
  updatedAt: string;
}

// ── Dishes, shared recipes and shared shopping lists (owner request 2026-12-07; lib/dishes.ts holds the rules). All new, all optional: nothing existing changes. ──

/** A meal saved as ingredients that each carry their own nutrition. The total is always added up from the ingredients, never stored. */
export interface DishRecord {
  id: string;
  userId: string;
  name: string;
  servings: number;
  ingredients: import("./dishes").DishIngredient[];
  notes: string | null;
  steps: string[];
  totalMinutes: number | null;
  tags: import("./dishes").DishTags;
  /** Null for a dish's default; set on a variant (for example "Bolognese (wholemeal)"), which hangs under that default. */
  variantOfId: string | null;
  /** One step of undo for "Update my dish": what it was before the last update. */
  previous: { ingredients: import("./dishes").DishIngredient[]; servings: number; savedAt: string } | null;
  /** True when the member added a photo (the file lives beside the datastore, see lib/recipe-photo-store.ts). */
  hasPhoto?: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A dish a member chose to share, either with everyone in their gym's community (groupId null) or with one of their groups. A copy of the dish, never a link: the author's later edits never change anyone's saved copy. */
export interface SharedRecipeRecord {
  id: string;
  authorId: string;
  /** The author's gym when it was shared (null = the primary gym), the same convention as other gym-scoped records. */
  gymId: string | null;
  groupId: string | null;
  title: string;
  servings: number;
  ingredients: import("./dishes").DishIngredient[];
  steps: string[];
  totalMinutes: number | null;
  notes: string | null;
  tags: import("./dishes").DishTags;
  /** True when the recipe has its own copy of a photo. */
  hasPhoto?: boolean;
  /** How many members saved a copy. */
  savedCount: number;
  createdAt: string;
  updatedAt: string;
  /** Set when the author unshared it or a report was upheld. The row stays so a report can still be resolved; it is never shown. */
  removedAt: string | null;
}

export interface RecipeReportRecord {
  id: string;
  recipeId: string;
  reporterId: string;
  reason: string;
  createdAt: string;
  resolvedAt: string | null;
}

/** A shopping list shared by up to 5 people (the owner plus 4). Each item is its own row (SharedListItemRecord), so two people editing at once cannot overwrite each other. */
export interface SharedListRecord {
  id: string;
  ownerId: string;
  name: string;
  inviteCode: string;
  createdAt: string;
  closedAt: string | null;
}

export interface SharedListMemberRecord {
  id: string;
  listId: string;
  userId: string;
  joinedAt: string;
}

export interface SharedListItemRecord {
  id: string;
  listId: string;
  displayText: string;
  checked: boolean;
  addedBy: string;
  checkedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export const SHARED_LIST_MAX_MEMBERS = 5;

// A member's declared equipment setup (see lib/equipment-catalog.ts for the
// slugs equipmentSlugs references) — used to filter the exercise library
// and shape workout generation. Distinct from ExerciseLibraryRecord, which
// lives in Supabase; this is per-member mutable data, so it follows the
// JSON-store convention used everywhere else in this file instead.
export interface GymProfileRecord {
  id: string;
  userId: string;
  name: string;
  icon: string | null;
  equipmentSlugs: string[];
  /** Slug of the GYM_PROFILE_PRESETS entry this was created from, if any —
      purely informational (e.g. for a "based on Home Gym" hint); editing
      equipmentSlugs afterward doesn't clear it. */
  presetSlug: string | null;
  createdAt: string;
  updatedAt: string;
}

// ── Nutrition diary — member food logging against a target ─────────────────
// One target per member (overwritten on adjustment, not versioned — the
// "since" date is just updatedAt); diary entries are the member's own
// manually-logged meals, no external food database involved.
//
// mode governs where calories/proteinG/carbsG/fatG come from:
//  - "manual": the numbers on this record are the target, staff-set.
//  - "disabled": no target shown to the member at all; numbers are ignored.
//  - "auto": numbers are ignored — the target is computed fresh by
//    lib/nutrition-target-data.ts (adaptive TDEE or cold-start estimate).
// No record at all for a member also means "auto" — it's the default for
// everyone until a coach explicitly overrides or disables it. mode is
// optional so pre-existing records (all staff-set before this field
// existed) read as "manual" (see normalization below).
export type NutritionTargetMode = "auto" | "manual" | "disabled";

export interface NutritionTargetRecord {
  id: string;
  userId: string;
  mode?: NutritionTargetMode;
  calories: number | null;
  proteinG: number | null;
  carbsG: number | null;
  fatG: number | null;
  setByStaffId: string;
  notes: string | null;
  // Nutrition targets v2: a coach's default spread for this member's weekly
  // calories, and whether it's locked (the member can't change it). Optional
  // so earlier records stay valid; preserved by every writer of this record.
  distribution?: CalorieDistribution | null;
  distributionLocked?: boolean;
  createdAt: string;
  updatedAt: string;
}

// A member's own mark on a food-diary day — "complete" means the day can
// teach the expenditure estimate even if it looks light, "incomplete" means
// it never does. One row per member per date; no row means "unmarked"
// (see isCompleteDay in lib/nutrition-target.ts).
export type NutritionDayStatus = "complete" | "incomplete";

export interface NutritionDayStatusRecord {
  id: string;
  userId: string;
  date: string;
  status: NutritionDayStatus;
  updatedAt: string;
}

export type MealType = "breakfast" | "lunch" | "dinner" | "snack";

export interface FoodEntryRecord {
  id: string;
  userId: string;
  date: string;
  mealType: MealType;
  name: string;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  createdAt: string;
  /** Present when this entry was logged from the food catalog rather than
      typed in free-hand — lets "log again" / History resolve back to the
      source food and its per-100g nutrition rather than just the snapshot. */
  foodId?: string | null;
  foodDomain?: FoodDomain | null;
  servingLabel?: string | null;
  servingGrams?: number | null;
  quantity?: number | null;
  /** Extra nutrients for this entry (fibre, total sugars, sodium, saturated fat). Absent = not known for this food: never treated as zero. */
  fiberG?: number;
  sugarG?: number;
  sodiumMg?: number;
  saturatedFatG?: number;
  /** Vitamins, minerals and omega-3 for this entry (lib/micronutrients.ts). A key is present only when the food lists it; AI-estimated foods carry none. */
  micros?: MicroMap;
  /** Grams of water in this entry's food, where the food lists it (a "fluids from food" estimate). Absent = not known. */
  waterG?: number;
}

// A member's own curated shortlist of regularly-eaten foods, organized by
// which meal they usually go with — separate from the auto-populated
// "recent" shelf (derived from FoodEntryRecord history), this is a
// deliberate save action. A flat nutrition snapshot at save time, same
// convention as FoodEntryRecord — a favourite still logs correctly even if
// its source food is later edited/archived in the catalog.
/** One food inside a saved meal: a snapshot of a diary entry without its date, meal or owner. */
export type SavedMealItem = Omit<FoodEntryRecord, "id" | "userId" | "date" | "mealType" | "createdAt">;

/** A whole meal a member saved, so all of it can be logged again in one go. */
/** One session inside a saved training week. */
export type TrainingTemplateSession = Pick<
  WeeklyTrainingSession,
  "dayOfWeek" | "label" | "activityType" | "timeOfDay" | "intensity" | "notes" | "estimatedDurationMins" | "startTime" | "remind"
>;

export interface TrainingTemplateRecord {
  id: string;
  userId: string;
  name: string;
  /** A week's sessions without anything tied to a particular week, booking or programme. */
  sessions: TrainingTemplateSession[];
  createdAt: string;
}

export interface SavedMealRecord {
  id: string;
  userId: string;
  name: string;
  items: SavedMealItem[];
  createdAt: string;
}

export interface FoodFavoriteRecord {
  id: string;
  userId: string;
  mealType: MealType;
  name: string;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  servingLabel: string | null;
  servingGrams: number | null;
  /** Extra nutrients, as on FoodEntryRecord. Absent = not known. */
  fiberG?: number;
  sugarG?: number;
  sodiumMg?: number;
  saturatedFatG?: number;
  micros?: MicroMap;
  waterG?: number;
  createdAt: string;
}

// ── Food catalog — normalizes every source (member-created, generic/
// "common", vendor/"branded") into ONE internal schema so the app and its
// API consumers never see a raw vendor payload. Nutrition is always stored
// per 100g; a serving is just a labelled gram conversion layered on top, so
// "log 1.5 servings" and "log 150g" both reduce to the same gram math.
// "History" is deliberately NOT a stored domain here — it's a derived view
// over a user's own FoodEntryRecord log (see getFoodHistory in
// lib/food-catalog.ts) rather than a catalog record, matching how MacroFactor
// treats recency as a ranking signal, not a food source.
export type FoodDomain = "custom" | "common" | "branded";

// Where a record's data actually came from — distinct from `domain` (which
// UI group it renders in). A branded record can be admin-curated OR sourced
// from Open Food Facts; a custom food is always user-authored.
export type FoodProvenance = "user" | "open_food_facts" | "admin" | "usda_seed" | "cofid";

export interface FoodServing {
  label: string;
  grams: number;
}

export interface FoodNutrition100g {
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number | null;
  sugarG: number | null;
  sodiumMg: number | null;
  saturatedFatG: number | null;
  /** Vitamins, minerals and omega-3 per 100 g, only the ones the source lists (lib/micronutrients.ts). Absent or missing key = not known, never zero. */
  micros?: MicroMap;
  /** Grams of water per 100 g where the source lists it. */
  waterG?: number | null;
}

export interface FoodRecord {
  id: string;
  domain: FoodDomain;
  name: string;
  brandName: string | null;
  barcode: string | null;
  /** A real product photo — only ever set from an Open Food Facts payload
      (branded domain); null for common/custom foods, which fall back to a
      keyword-matched icon on the client instead. */
  imageUrl: string | null;
  nutrition100g: FoodNutrition100g;
  /** Where this food's vitamin and mineral values came from when they were imported from a published table (for example "CoFID 2021, food 18-325"). Absent for Open Food Facts and hand-entered foods. */
  microsSource?: string | null;
  defaultServing: FoodServing;
  servings: FoodServing[];
  provenance: FoodProvenance;
  /** External id this was normalized from — an Open Food Facts barcode/
      product id, an admin user id, or null for plain user-authored foods. */
  sourceRef: string | null;
  verified: boolean;
  /** Region scoping — ISO 3166-1 alpha-2 for admin/manual entries and for
      OFF-sourced records whose country tag has a known mapping (see
      normalizeOffCountryTag in lib/food-catalog.ts); an OFF country tag with
      no mapping is left in OFF's own raw format (e.g. "en:atlantis") rather
      than dropped, since it's still useful for eyeballing even though it
      won't match a member's alpha-2 country for search-ranking purposes.
      null when the record isn't region-scoped. */
  region: string | null;
  /** Set only for domain "custom" — who owns/can edit this food. */
  ownerUserId: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Last time this was (re)fetched from its external source — drives the
      branded-cache staleness check; null for custom/common records. */
  fetchedAt: string | null;
}

// A member's standing correction for the AI photo-identification tool: "when
// you say X, I actually mean Y" — e.g. the vision model keeps calling their
// usual carton "Milk" when it's actually oat milk. Applied as a deterministic
// post-processing swap right after identifyFoodPhoto returns (see
// applyFoodIdentificationOverrides in lib/food-identification-override.ts),
// never as a change to the vision prompt itself — no added AI cost, and the
// underlying photo call stays exactly as accurate/inaccurate as it always
// was for every other member.
export interface FoodIdentificationOverrideRecord {
  id: string;
  userId: string;
  /** Normalized (trimmed/lowercased/whitespace-collapsed) form of the AI's
      originally-identified name — the match key. See normalizeTriggerLabel
      in lib/food-identification-override.ts; never store a raw, un-normalized
      label here or lookups will silently miss on casing/whitespace. */
  triggerLabel: string;
  preferredFood: {
    name: string;
    calories: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
    servingDescription: string;
  };
  createdAt: string;
}

// A member flags a barcode/food that couldn't be found (barcode lookup
// exhausted, or a bad search result) for staff review — the seed for keeping
// the common/branded catalog honest over time.
export type FoodModerationStatus = "open" | "resolved" | "dismissed";

export interface FoodModerationRequest {
  id: string;
  userId: string;
  barcode: string | null;
  queryText: string | null;
  note: string | null;
  status: FoodModerationStatus;
  resolvedFoodId: string | null;
  resolvedByStaffId: string | null;
  createdAt: string;
  updatedAt: string;
}

// Tracks a member's opt-in request to publish their own custom food
// publicly via Open Food Facts. Only created once a food passes eligibility
// (lib/food-submission.ts) and the member has explicitly consented — goes
// through internal staff review before any live OFF write is attempted.
// This repo has no OFF producer credentials, so "approved" is currently the
// terminal state in practice; "submitted_to_open_food_facts"/"failed" are
// real outcomes of a live write that only fire when isOffLiveWriteEnabled()
// is true (see lib/open-food-facts-client.ts) — the workflow is real and
// resumable once credentials exist, not simulated.
export type FoodSubmissionStatus =
  | "pending_review"
  | "approved"
  | "rejected"
  | "submitted_to_open_food_facts"
  | "failed";

export interface FoodSubmissionRecord {
  id: string;
  userId: string;
  customFoodId: string;
  status: FoodSubmissionStatus;
  consentGiven: boolean;
  consentedAt: string | null;
  frontPhotoUrl: string | null;
  labelPhotoUrl: string | null;
  reviewedByStaffId: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  offProductId: string | null;
  submittedAt: string | null;
  failureReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AiMessageRecord {
  id: string;
  userId: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  /** Which AI surface this message belongs to — keeps the general AI Coach
      (Messages tab) and the Nutrition Coach (Nutrition tab) as separate
      conversations. Absent on rows written before this field existed;
      those are treated as "coach" (see findAiMessagesByUserId). */
  channel?: "coach" | "nutrition";
}

export interface BodyWeightLogRecord {
  id: string;
  userId: string;
  date: string;
  weightKg: number;
  createdAt: string;
}

// Mirrors BodyWeightLogRecord exactly — same optional-metric-tracking
// pattern (see lib/body-fat.ts / lib/body-weight.ts for the resolver pair).
export interface BodyFatLogRecord {
  id: string;
  userId: string;
  date: string;
  bodyFatPct: number;
  createdAt: string;
}

// ClassCategory is a string alias for category slugs. Valid values are the
// slug fields of ClassCategoryRecord rows currently in the DB.
export type ClassCategory = string;

export interface ClassCategoryRecord {
  id: string;
  name: string;
  slug: string;
  /** Optional/nullable, same "null = primary gym" convention as
      UserRecord.gymId and MembershipCategoryRecord.gymId (lib/gym-scope.ts).
      Stamped once at creation from the creating staff member's own gymId and
      never changed by an edit — see app/api/staff/categories/route.ts. Every
      pre-existing row reads as null via the readDb() normalization below,
      needing no backfill migration: there is exactly one gym in the current
      dataset, so "null" is not a guess here, it's the only gym that could
      have created these rows. The SLUG namespace stays globally unique
      across all gyms (unchanged) — this field governs who may manage a
      given category, not which slugs exist; see that route's own comment
      for why. */
  gymId?: string | null;
  createdAt: string;
  updatedAt: string;
}

// Seeded into fresh installs only. Existing DBs already have their own
// category rows and are not affected by changes here.
const DEFAULT_CLASS_CATEGORIES: ClassCategoryRecord[] = [
  { id: "cat_general", slug: "general", name: "General", createdAt: "2024-01-01T00:00:00.000Z", updatedAt: "2024-01-01T00:00:00.000Z" },
  { id: "cat_strength", slug: "strength", name: "Strength", createdAt: "2024-01-01T00:00:00.000Z", updatedAt: "2024-01-01T00:00:00.000Z" },
  { id: "cat_cardio", slug: "cardio", name: "Cardio", createdAt: "2024-01-01T00:00:00.000Z", updatedAt: "2024-01-01T00:00:00.000Z" },
  { id: "cat_mother_and_baby", slug: "mother_and_baby", name: "Mother & Baby", createdAt: "2024-01-01T00:00:00.000Z", updatedAt: "2024-01-01T00:00:00.000Z" },
  { id: "cat_semi_private_pt", slug: "semi_private_pt", name: "Semi-Private PT", createdAt: "2024-01-01T00:00:00.000Z", updatedAt: "2024-01-01T00:00:00.000Z" },
  { id: "cat_parent_and_baby", slug: "parent_and_baby", name: "Parent and Baby Classes", createdAt: "2024-01-01T00:00:00.000Z", updatedAt: "2024-01-01T00:00:00.000Z" },
];

export interface ClassRecord {
  id: string;
  title: string;
  category: ClassCategory;
  coachUserId: string;
  /** Same "null = primary gym" convention as ClassCategoryRecord.gymId
      above. Stamped once at creation from the creating staff member's own
      gymId (the same user as coachUserId) and never changed by an edit — see
      app/api/staff/classes/route.ts. A series occurrence copies this
      verbatim from its series rather than recomputing it (see
      lib/class-series.ts), exactly like coachUserId already does. */
  gymId?: string | null;
  date: string;
  startTime: string;
  durationMins: number;
  capacity: number;
  /** Set when this occurrence was generated from a recurring series.
      Occurrences stay ordinary classes — bookings, waitlists, attendance
      and deletion all work exactly as for one-off classes. */
  seriesId?: string | null;
  /** Optional cover image — a small JPEG/PNG/WebP data URL (staff-uploaded) or
      a built-in cover path (see lib/class-covers). Null/undefined → the
      ClassImageSlot placeholder is used. */
  imageUrl?: string | null;
  /** Optional alt text for the cover. Null/blank = decorative (image ignored
      by screen readers); a value = meaningful (used as the img alt). */
  imageAlt?: string | null;
  /** Optional text about the class. */
  description?: string | null;
  /** Optional room name, or the Teams/Zoom (etc.) link of an online class. See lib/class-details. */
  location?: string | null;
  /** Optional colour (#rrggbb), shown as a faint tint on the class box. */
  colour?: string | null;
  /** Workplace gyms: an event anyone registered with the gym can book, free, with no membership or pass (lib/booking-cover.ts). */
  openToAll?: boolean;
  createdAt: string;
  updatedAt: string;
}

// A recurring weekly schedule that GENERATES ClassRecord occurrences on a
// rolling horizon (see lib/class-series.ts) rather than materialising an
// unbounded run of rows. The series itself is never bookable.
export interface ClassSeriesRecord {
  id: string;
  title: string;
  category: ClassCategory;
  coachUserId: string;
  /** Same "null = primary gym" convention as ClassRecord.gymId above.
      Stamped once at creation and never changed by an edit; every occurrence
      this series generates copies it verbatim (lib/class-series.ts). */
  gymId?: string | null;
  /** JS weekday numbers (0 = Sunday … 6 = Saturday). At least one. */
  weekdays: number[];
  startTime: string;
  durationMins: number;
  capacity: number;
  /** First date occurrences may be generated for (ISO date). */
  startDate: string;
  /** Last generatable date; null = repeats indefinitely. */
  endDate: string | null;
  /** Dates staff removed (occurrence deleted or moved) — generation must
      never bring these back. */
  skippedDates: string[];
  /** false = stopped: existing occurrences stay, nothing new generates. */
  isActive: boolean;
  /** Optional cover image (data URL or built-in path) propagated to generated
      occurrences. */
  imageUrl?: string | null;
  /** Optional cover alt text propagated to generated occurrences. */
  imageAlt?: string | null;
  /** Open event (see ClassRecord.openToAll), propagated to generated occurrences. */
  openToAll?: boolean;
  /** Optional description, room/online link and colour, propagated to generated occurrences. */
  description?: string | null;
  location?: string | null;
  colour?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BookingRecord {
  id: string;
  classId: string;
  userId: string;
  attendedAt: string | null;
  // Set once the no-show detection job has evaluated this booking (whether
  // or not it turned out to be a no-show) — the idempotency guard that
  // stops a re-run from notifying the same missed class twice.
  noShowProcessedAt: string | null;
  /** Booked into an open event: nothing was taken from a plan or pass, so nothing is ever given back. */
  noCharge?: boolean;
  createdAt: string;
}

// One row per detected no-show: a booking nobody checked in for, more than
// an hour after the class ended. monthKey ("YYYY-MM", from the class's
// calendar date) is what the miss-count/watchlist rules key off — a
// calendar-month reset, not a billing-cycle one (see docs discussion).
export interface NoShowRecord {
  id: string;
  classId: string;
  userId: string;
  classTitle: string;
  classDate: string;
  monthKey: string;
  createdAt: string;
}

// Staff-only flag: created once a member's no-show count for a calendar
// month reaches 2. Coaches can delete an entry (e.g. the member had a
// legitimate reason) — deleting it does not un-count the underlying
// NoShowRecords, and a later third miss in the same month does not
// recreate it, since the entry is only ever created on the miss that
// first crosses the threshold, not recomputed from live counts each run.
export interface WatchlistEntryRecord {
  id: string;
  userId: string;
  monthKey: string;
  missCount: number;
  addedAt: string;
}

// FIFO queue for a full class. Position is implied by createdAt order.
//
// Lifecycle: queued → offered → accepted | rejected | expired
//            queued | offered → removed (member withdrew)
// Terminal states (accepted, rejected, expired, removed) are retained for
// audit purposes and purged by the cleanup job once the class has started.
export type WaitlistOfferState =
  | "queued"    // waiting in FIFO line, no slot held
  | "offered"   // provisional offer extended, one slot held against capacity
  | "accepted"  // member accepted; a BookingRecord was created
  | "rejected"  // member explicitly declined
  | "expired"   // offer window elapsed without a response
  | "removed";  // member withdrew from the waitlist

export interface WaitlistEntryRecord {
  id: string;
  classId: string;
  userId: string;
  offerState: WaitlistOfferState;
  offerExpiresAt: string | null;      // ISO — set when state is "offered"
  warningNotifiedAt: string | null;   // set once a window-narrowing warning is sent
  resolvedAt: string | null;          // ISO timestamp when terminal state was reached
  createdAt: string;
}

export interface CoachNoteRecord {
  userId: string;
  notes: string;
  updatedByStaffId: string;
  updatedAt: string;
}

// A member staff have starred so they are easy to find in the member lists, typically someone without a gym Membership (who is hidden by
// default). One row per member, shared by the gym's staff; removing the star deletes the row. Owner request 2026-10-29.
export interface StaffMemberStarRecord {
  userId: string;
  starredByStaffId: string;
  starredAt: string;
}

// One staff change to a member's access or account (admin revamp S6, docs/admin-revamp-plan-2026-10.md): who did it, to whom, what, and when.
// Append-only and kept when the member's account is deleted (it is the gym's record of its own staff's actions); it holds opaque account ids and
// short codes only, never names or free text, so a deleted member reads as "Deleted member". Bounded to the newest STAFF_ACTIONS_MAX rows.
export type StaffActionType =
  | "app_access_granted"
  | "app_access_withdrawn"
  | "gym_membership_granted"
  | "gym_membership_ended"
  | "ai_paused"
  | "ai_resumed"
  | "membership_paused"
  | "membership_resumed"
  | "membership_started_early"
  | "membership_status_set"
  | "extra_sessions_granted"
  | "payment_recorded"
  | "member_archived"
  | "member_restored"
  | "member_deleted";

export interface StaffActionRecord {
  id: string;
  at: string;
  /** The gym the member belongs to (null = the primary gym), so each gym sees only its own staff's changes. */
  gymId: string | null;
  staffUserId: string;
  memberUserId: string;
  type: StaffActionType;
  /** Short primitive facts: a plan name, an end date, a count. */
  detail: Record<string, string | number | boolean | null>;
}

export const STAFF_ACTIONS_MAX = 20_000;

export type BillingInterval = "monthly" | "quarterly" | "annual";

// The internal, plan-shaped ENTITLEMENT view a subscription resolves to.
// No longer a stored record — it is produced by membership-entitlement.ts
// from a catalog package (+ billing option). The name is retained so the
// deep entitlement engine (allowance math, booking consumption, waitlist,
// renewal, member/staff views) reads one stable shape.
export interface MembershipPlanRecord {
  id: string;
  name: string;
  description: string | null;
  // Denominated in EUR cents.
  priceCents: number;
  billingInterval: BillingInterval;
  // Sessions a member can book per billing period. null = unlimited.
  monthlySessionAllowance: number | null;
  // Class categories this entitlement is allowed to book. Empty means
  // unrestricted (can book any category).
  allowedCategories: ClassCategory[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

// "none" means no real payment provider is wired up, or the member's plan
// was activated manually by staff — see lib/billing.ts. "google_play" is
// Tier 2 App Subscription purchased through Google Play Billing on Android
// — see lib/providers/google-play.ts. Unlike stripe/revolut, the app never
// creates a google_play checkout itself; the purchase happens natively in
// the Play Store UI and this app only verifies + records it afterwards.
export type BillingProvider = "none" | "stripe" | "revolut" | "google_play" | "app_store";

// "pending" = a checkout was created with the provider but payment hasn't
// been confirmed yet (webhook hasn't fired). Only a provider webhook (or a
// staff manual override) should ever move a subscription to "active".
export type SubscriptionStatus = "inactive" | "pending" | "active" | "past_due" | "canceled" | "paused";

// A manual class-pass credit granted by staff on top of the plan's monthly
// allowance (goodwill, catch-up, promo, correction). Grants apply to the
// current billing period only — they are cleared whenever a fresh period
// begins, alongside sessionsUsedThisPeriod.
export interface ExtraSessionGrant {
  id: string;
  amount: number;
  note: string | null;
  grantedByUserId: string;
  createdAt: string;
}

export interface AbandonedCheckout {
  /** The provider checkout session id the payment will arrive under. */
  sessionId: string;
  packageId: string | null;
  billingOptionId: string | null;
  /** When the checkout was started. */
  startedAt: string;
  /** When it was moved out of the pending fields. */
  clearedAt: string;
  reason: "stale_switch" | "stale_pending" | "replaced_by_play";
  /** Set once a late completion has been applied, so a duplicate completion finds nothing to redo. */
  settledAt?: string | null;
}

export interface SubscriptionRecord {
  userId: string;
  /** Catalog package this subscription entitles. Entitlement is derived from
      the package (see membership-entitlement.ts). */
  packageId?: string | null;
  /** Catalog billing option that was purchased (recurring). */
  billingOptionId?: string | null;
  /** In-flight switch to a different recurring option/package. Held here so
      the member stays ACTIVE on their current membership (the fields above)
      until the new payment is confirmed. On confirmation these promote to the
      active fields and the previous provider subscription is cancelled — no
      duplicate active subscription, no double billing, no proration. Cleared
      when the switch completes or its checkout goes stale. */
  pendingPackageId?: string | null;
  pendingBillingOptionId?: string | null;
  /** Stripe Checkout session id of the in-flight switch — the webhook finds
      the switch by this. */
  pendingSetupOrderId?: string | null;
  /** When the switch checkout was started, for staleness/abandon cleanup. */
  pendingStartedAt?: string | null;
  /** Checkouts the cleanup job or a provider takeover moved OUT of the pending fields because they looked abandoned, kept so a LATE
      payment (a Stripe session stays payable for up to 24 hours) can still be reconciled instead of matching nothing. Newest
      last, capped (see lib/checkout-recovery.ts). Never deleted by cleanup. Optional/absent on older rows. */
  abandonedCheckouts?: AbandonedCheckout[];
  status: SubscriptionStatus;
  /** Set only while status is "paused" — the pause auto-resumes once this
      passes (see lib/jobs/resume-paused-memberships.ts). Null otherwise. */
  pausedUntil: string | null;
  /** The status this subscription had immediately before being paused, so
      resuming restores it exactly rather than assuming "active". */
  statusBeforePause: SubscriptionStatus | null;
  /** The gym's own Stripe account that providerSubscriptionId and providerCustomerId live on. Absent/null = S&C's own account. */
  providerAccountId?: string | null;
  provider: BillingProvider;
  providerCustomerId: string | null;
  // Revolut subscription ID (for subscription-based billing). Legacy records
  // created before the subscription flow may hold a Revolut order ID instead.
  providerSubscriptionId: string | null;
  // Revolut setup order ID — the one-time order Revolut creates as part of
  // subscription setup for the first payment checkout. Kept separate so
  // providerSubscriptionId always holds the subscription ID that webhook
  // SUBSCRIPTION_* events carry, not the transient setup order ID.
  providerSetupOrderId: string | null;
  currentPeriodEnd: string | null;
  // Timestamp of the last webhook event actually applied to this record.
  // Revolut doesn't guarantee webhook delivery order — comparing incoming
  // events against this prevents a late/out-of-order event from regressing
  // a more current status. Null until the first webhook event lands.
  lastWebhookEventAt: string | null;
  // Sessions consumed against the plan's monthlySessionAllowance during the
  // current billing period. Reset to 0 whenever a fresh period begins (see
  // app/api/billing/webhook/route.ts and the staff manual-override route).
  sessionsUsedThisPeriod: number;
  // Staff-granted extra class passes for the current billing period. Cleared
  // whenever a fresh period begins, alongside sessionsUsedThisPeriod.
  extraSessionGrants: ExtraSessionGrant[];
  // Set by the notify-lapsed-memberships job the first time it messages a
  // member about a lapsed period, so it doesn't re-notify on every run.
  // Reset to null whenever a fresh period begins, alongside sessionsUsedThisPeriod.
  periodLapsedNotifiedAt: string | null;
  /** The last thing Stripe said about a booked cancellation (see lib/booked-cancellation.ts). It only counts while subscriptionId is
      still this row's providerSubscriptionId, so a new subscription never inherits it. */
  bookedCancellation?: { subscriptionId: string; cancelling: boolean; endsAt: string | null; eventAt: number } | null;
  /** When a membership's first month starts (lib/membership-start.ts). startDeadlineAt = 10 days after the first payment; startedAt is set once, by the first class booked or
      by that deadline; startSynced = Stripe's next charge has been moved to match (false = retry). All absent on a subscription that predates this. */
  startDeadlineAt?: string | null;
  startedAt?: string | null;
  startSynced?: boolean;
  /** Joined while a New Year pass was still running: the membership is held (status paused until this date) and its first payment is taken then. */
  activatesAt?: string | null;
  /** Immutable historical provenance — see MoneyRecordOwnerGym below (the
      same type, reused: this record predates any tenant concept exactly
      like the commerce records do — see docs/tenant-boundary-audit-2026-09.md
      §4/§12.6). Stamped EXACTLY ONCE, the moment this user's subscription
      row is first created, then never touched by any later write (renewal,
      switch, pause/resume, webhook activation, staff override) — every one
      of those spreads the existing record or explicitly preserves this
      field. A client-supplied gymId is never trusted; this is always
      derived server-side from the authorized package/category (or the
      user's own gym, for the "free" downgrade case) at creation time.
      Optional/absent on rows written before this field existed — see
      scripts/backfill-subscription-owner-gym.mjs.

      KNOWN OPEN QUESTION, not resolved by this field: a member can switch
      between a gym-owned package and the platform-global App Subscription
      (or vice versa) via the existing checkout-switch flow and via staff/
      invite tier grants — see app/api/membership/checkout/route.ts's switch
      branch and lib/tier-grant.ts's grantMemberTier. Because ownerGym is
      immutable, a subscription's ownerGym continues to reflect its
      ORIGINAL enrollment scope after such a cross-type change, not its
      current package's scope. Whether ownerGym should instead track the
      CURRENT package's scope is an explicit, undecided business-policy
      question this implementation deliberately does not answer — see the
      "Security: persist subscription tenant ownership" PR description. */
  ownerGym?: MoneyRecordOwnerGym;
  createdAt: string;
  updatedAt: string;
}

// ── Commerce: purchases, pass products, webhook + entitlement ledgers ──
//
// Design invariants (see docs/payments-architecture.md):
//  - PurchaseRecord is the internal order spine: one row per checkout
//    attempt, linked to the provider by providerOrderId. Provider state is
//    never the entitlement source of truth — a webhook flips the purchase
//    status, and entitlements are derived from OUR records.
//  - PaymentEventRecord is the webhook dedupe/audit ledger: a logical event
//    key is recorded exactly once; replays are acknowledged but not applied.
//  - PassLedgerEntryRecord is append-only. Balances are sums over entries;
//    corrections are compensating entries, never mutations.

// ── Membership catalog (Category → Package → Billing Option) ──────────
// A three-level storefront that sits ON TOP of the entitlement engine:
//  - Category groups packages for browsing (app-only concept).
//  - Package is the sellable unit and the ENTITLEMENT (allowance + class
//    access). Maps to a Stripe Product.
//  - BillingOption is a price/cadence for that package. Maps to a Stripe
//    Price. One package has many options; we never duplicate packages per
//    interval. Entitlement lives on the package, never on the option.
export interface MembershipCategoryRecord {
  id: string;
  /** Optional/nullable, same convention as UserRecord.gymId — null means the
      primary gym. Every pre-existing category reads as null via the readDb()
      backfill below, needing no migration. Packages and billing options are
      NOT given their own gymId — their gym is resolved transitively via
      categoryId (see lib/gym-scope.ts's sameGym usage at each call site). */
  gymId?: string | null;
  name: string;
  slug: string;
  description: string | null;
  sortOrder: number;
  visible: boolean;
  /** Optional cover image — a small JPEG/PNG/WebP data URL (staff-uploaded) or
      a built-in cover path. Shown as the card's photo banner on the member
      catalog browser; a placeholder is used when unset (see ClassImageSlot). */
  imageUrl?: string | null;
  /** Optional alt text for the cover. Null/blank = decorative (image ignored
      by screen readers); a value = meaningful (used as the img alt). */
  imageAlt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type PackageType = "membership" | "pass" | "top_up";
export type SessionAllowanceType = "unlimited" | "fixed_count" | "single_use";

// Tier/channel classification — added alongside the Finances rebuild so
// Tier 2 app-only subscriptions (sold through Apple/Google, not Stripe
// checkout) can be defined and reported on distinctly from Tier 1
// website/gym memberships and class passes. Purely descriptive: nothing in
// the checkout/entitlement engine branches on these fields today, so they
// default safely for every existing package (see readDb migration) and
// don't change how existing in-person/Stripe packages behave.
export type DeliveryChannel = "in_person" | "hybrid" | "app_only";
export type BillingChannel = "stripe_web" | "apple_iap" | "google_play" | "manual";
export type AccessType = "membership" | "pass" | "subscription" | "add_on";

export const DELIVERY_CHANNELS: DeliveryChannel[] = ["in_person", "hybrid", "app_only"];
export const BILLING_CHANNELS: BillingChannel[] = ["stripe_web", "apple_iap", "google_play", "manual"];
export const ACCESS_TYPES: AccessType[] = ["membership", "pass", "subscription", "add_on"];

export interface MembershipPackageRecord {
  id: string;
  categoryId: string;
  name: string;
  slug: string;
  shortDescription: string | null;
  fullDescription: string | null;
  packageType: PackageType;
  sessionAllowanceType: SessionAllowanceType;
  /** Total sessions for fixed_count; null for unlimited; typically 1 for
      single_use. */
  sessionAllowanceCount: number | null;
  /** Class categories this package can book. Empty = all (unrestricted). */
  eligibleClassTypes: ClassCategory[];
  visible: boolean;
  sortOrder: number;
  stripeProductId: string | null;
  /** A trial pass: a one-off pass a member can buy once, and only before any membership is paid for (lib/intro-pass.ts). Only meaningful for a Pass. */
  introOnly?: boolean;
  /** Limited-time offers (the New Year special, lib/limited-offer.ts). All optional; absent on every ordinary package. Dates are Dublin calendar dates, YYYY-MM-DD, both inclusive. */
  availableFrom?: string | null;
  availableUntil?: string | null;
  /** Only for someone who has never had a membership. Unlike a trial pass, an earlier trial pass does not block it; only an earlier purchase of this same package does. */
  newMembersOnly?: boolean;
  /** Pass only. Days the sessions can be used for. With passStartsAtFirstSession the clock starts at the first session booked; otherwise at purchase. */
  passValidityDays?: number | null;
  passStartsAtFirstSession?: boolean;
  /** With passStartsAtFirstSession: the most days after buying a member can wait before the first session; after that the pass ends. */
  passStartWithinDays?: number | null;
  /** Optional cover image — a small data URL or a built-in cover path — shown
      on the landing featured cards. Null/undefined → placeholder. */
  imageUrl?: string | null;
  /** Optional cover alt text. Null/blank = decorative; a value = meaningful. */
  imageAlt?: string | null;
  /** How this package is delivered. Existing packages migrate to "in_person". */
  deliveryChannel: DeliveryChannel;
  /** How this package is actually paid for. Existing packages migrate to
      "stripe_web" (matches current checkout behaviour). Tier 2 app-only
      subscriptions should use "apple_iap"/"google_play"/"manual" — the admin
      can define/display/report on them even though the actual purchase
      happens in the app store, not through this app's checkout. */
  billingChannel: BillingChannel;
  /** Coarser than packageType for reporting — migrates from packageType
      (membership→membership, pass→pass, top_up→add_on). */
  accessType: AccessType;
  createdAt: string;
  updatedAt: string;
}

export type BillingType = "recurring" | "one_time";

export interface MembershipBillingOptionRecord {
  id: string;
  packageId: string;
  name: string;
  billingType: BillingType;
  /** Recurring cadence; null for one_time. */
  intervalUnit: "month" | "year" | null;
  /** e.g. 1 monthly, 3 quarterly, 1 annual; null for one_time. */
  intervalCount: number | null;
  amountCents: number;
  currency: string;
  visible: boolean;
  sortOrder: number;
  /** Stripe Price id. When set, checkout uses it; else it falls back to
      inline price_data derived from this record (see lib/billing.ts). */
  stripePriceId: string | null;
  /** A gym's OWN payment page for this price (Stripe, Revolut, SumUp...). Only for gyms other than S&C, which are paid directly:
      see lib/gym-payments.ts. Absent or null = members are told to pay at the gym. */
  paymentLinkUrl?: string | null;
  /** Workplace gyms only (lib/workplace.ts): the one dropdown answer this price is for, e.g. "Contractor". Absent or null = anyone. */
  audience?: string | null;
  /** Google Play Console subscription product id (set up in Monetize >
      Subscriptions) this option maps to — null for options not sold through
      Play. See lib/providers/google-play.ts. */
  googlePlaySubscriptionId?: string | null;
  /** The specific base plan within that Play subscription product (Play's
      model allows several base plans — e.g. monthly/annual — per product
      id), null if not applicable. */
  googlePlayBasePlanId?: string | null;
  /** App Store Connect subscription product id this option maps to. Each billing period is its own App Store product, so the
      mapping is one to one. Null for options not sold through the App Store. Never invented: set from the owner's
      App Store Connect setup (scripts/seed-app-subscription-package.mjs reads it from the environment). */
  appStoreProductId?: string | null;
  createdAt: string;
  updatedAt: string;
}

// A verified Google Play Billing purchase for a Tier 2 App Subscription.
// One row per purchase token (a fresh token is issued on every new
// subscription purchase, including a resubscribe after cancellation) —
// history is kept rather than overwritten so past purchases stay auditable.
// currentStatus is re-derived from a live Android Publisher API call
// whenever we act on it (initial verify, or an RTDN notification wakes us
// up to re-check) — never trusted from the notification payload alone, same
// "provider state is never the entitlement source of truth" principle the
// Stripe/Revolut webhooks already follow (see the commerce section above).
export type GooglePlaySubscriptionStatus =
  | "active"
  | "in_grace_period"
  | "on_hold"
  | "paused"
  | "canceled"
  | "expired";

export interface GooglePlayPurchaseRecord {
  id: string;
  userId: string;
  purchaseToken: string;
  productId: string;
  basePlanId: string | null;
  /** Google's order id for this purchase (e.g. "GPA.xxxx-xxxx-xxxx-xxxxx"). */
  orderId: string | null;
  /** If this purchase replaced an earlier one (resubscribe/upgrade), the
      previous purchase token — carried over from Google's notification so
      the chain is traceable. Null for a first-time purchase. */
  linkedPurchaseToken: string | null;
  status: GooglePlaySubscriptionStatus;
  acknowledged: boolean;
  autoRenewing: boolean;
  startTimeMillis: number | null;
  expiryTimeMillis: number | null;
  /** The obfuscated account-binding value Google echoed back for this
      purchase (see lib/providers/google-play.ts's googlePlayObfuscatedAccountId)
      — already an opaque one-way hash, never raw PII, safe to store. Null
      for a purchase made before the mobile client ever sent one; such a
      record's existing userId remains its trusted owner regardless (the
      pre-existing ownership check, not this field, is what protects it —
      see the verify route's own comment on legacy-record policy).
      Optional/absent on rows written before this field existed. */
  obfuscatedExternalAccountId?: string | null;
  /** sha256 hex of purchaseToken. Audit rows and logs refer to a purchase by this
      hash so the raw token never has to be written anywhere else. Optional/absent
      on rows written before this field existed (see
      scripts/backfill-google-play-purchase-iap-fields.mjs). */
  purchaseTokenHash?: string | null;
  /** When the account binding was first verified and the token first bound to
      userId. Absent on legacy rows, whose existing userId stays their owner. */
  boundAt?: string | null;
  /** Acknowledgement lifecycle, finer than the legacy boolean above. "failed"
      means attempts were made and none succeeded; the retry job (PR 4) works from
      this. Absent on legacy rows: derive from acknowledged. */
  acknowledgementState?: GooglePlayAcknowledgementState;
  acknowledgementAttempts?: number;
  acknowledgementLastAttemptAt?: string | null;
  /** A short sanitized code, never a provider message or a token. */
  acknowledgementError?: string | null;
  /** The provider-side time of the newest snapshot applied to this purchase.
      A snapshot older than this is stale and must not overwrite newer state. */
  lastSnapshotAt?: string | null;
  /** True while the current period is a Google free trial (zero charge). From offerPhase when Google reported it; otherwise INFERRED (see googleTrialEvidence). */
  freeTrial?: boolean;
  /** The current offer phase as Google reported it (SubscriptionPurchaseLineItem.offerPhase), or null when Google did not say. The authority for "was this period a trial". */
  offerPhase?: GoogleOfferPhase | null;
  /** Set when Google refunded, voided or revoked the purchase. */
  revokedAt?: string | null;
  revocationReason?: GooglePlayRevocationReason | null;
  /** Set when the member's account was permanently deleted after the entitlement ended. userId then holds an opaque
      "deleted:" owner id (lib/member-deletion-guard.ts), so the record no longer names the member but the token stays owned and a
      late notification can still be reconciled. */
  anonymizedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type GooglePlayAcknowledgementState = "pending" | "acknowledged" | "failed" | "not_required";
export type GooglePlayRevocationReason = "refunded" | "voided" | "revoked";

// ── Digital (App-only) entitlements ──
//
// What a member may use of the DIGITAL features (AI chat, workout generation, food search, tracker import ...). This is a
// separate store from SubscriptionRecord on purpose: a gym Membership and the App-only digital plan are different products
// (owner decision D1, 2026-10-15). One row per (user, source), so a paid store subscription and a complimentary staff grant
// never overwrite each other. Access is decided by lib/digital-entitlement.ts, never by reading status alone.
export type DigitalEntitlementSource = "google_play" | "app_store" | "staff_grant";
export type DigitalEntitlementStatus =
  | "active"
  | "canceled" // will not renew; access continues to currentPeriodEnd
  | "in_grace_period" // store is retrying payment but still grants access
  | "on_hold" // payment failed, no access (Google account hold / Apple billing retry without grace)
  | "paused"
  | "expired"
  | "revoked"; // refunded or revoked by the store, or a staff grant withdrawn

export interface DigitalEntitlementRecord {
  /** `${source}:${userId}`. */
  id: string;
  userId: string;
  source: DigitalEntitlementSource;
  status: DigitalEntitlementStatus;
  /** The store's product id. Null for a staff grant. */
  productId: string | null;
  billingOptionId: string | null;
  /** sha256 hex of the store's subscription reference (Google purchase token, Apple original transaction id) that this row is
      currently billed through. The raw value stays in the purchase record. Null for a staff grant. */
  storeRefHash: string | null;
  environment: "production" | "sandbox" | null;
  /** Paid-through time for a store subscription; optional end for a staff grant (null = until withdrawn). */
  currentPeriodEnd: string | null;
  autoRenewing: boolean;
  /** True while the current period is a zero-charge store free trial. A trial grants access like a paid period, is never booked as revenue, and ends
      with the trial (or converts: the next period arrives with this false). Absent on rows written before trials existed. */
  trial?: boolean;
  /** Staff grant only: who granted it and why. A free-text note, never member health or payment data. */
  grantedByUserId: string | null;
  note: string | null;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

// A verified App Store (StoreKit 2) subscription. One row per ORIGINAL transaction id, which Apple keeps constant across
// every renewal of one subscription, so renewals update this row and a re-subscribe after expiry makes a new one.
// History is kept. Ownership follows the same first-valid-binding-wins rule as GooglePlayPurchaseRecord, using the
// appAccountToken the app set at purchase time (a UUID derived from the account by a server secret).
export type AppStoreSubscriptionStatus = "active" | "in_grace_period" | "billing_retry" | "expired" | "revoked";

export interface AppStorePurchaseRecord {
  id: string;
  userId: string;
  originalTransactionId: string;
  /** sha256 hex of originalTransactionId, used by audit rows. */
  originalTransactionIdHash: string;
  /** The latest transaction id seen, kept for support. */
  latestTransactionId: string | null;
  productId: string;
  environment: "production" | "sandbox";
  /** The appAccountToken Apple echoed back. An opaque derived UUID, never the account id. */
  appAccountToken: string | null;
  status: AppStoreSubscriptionStatus;
  autoRenewing: boolean;
  purchaseDateMillis: number | null;
  expiresDateMillis: number | null;
  /** True when the latest transaction is an Apple free trial (zero charge). */
  freeTrial?: boolean;
  /** Set when Apple refunded or revoked the purchase. A revoked purchase stays revoked. */
  revokedAt?: string | null;
  revocationReason?: "refunded" | "revoked" | null;
  /** The issue time of the newest provider answer applied. An older answer is dropped. */
  lastSnapshotAt?: string | null;
  boundAt: string;
  /** See GooglePlayPurchaseRecord.anonymizedAt. */
  anonymizedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

// ── App Subscription audit log and notification dedupe ──
//
// IapEventRecord is APPEND-ONLY: nothing in lib/db.ts updates or deletes one. Every
// entitlement transition and every rejected claim writes one, so a state change can
// be explained after the fact. It never holds a purchase token (only the hash), a
// provider message body, or any personal data: userId is an opaque account id.
export type IapEventType =
  | "purchase_claimed"
  | "claim_rejected_owner"
  | "claim_rejected_binding"
  | "claim_rejected_conflict"
  | "claim_rejected_product"
  | "claim_rejected_disabled"
  | "entitlement_granted"
  | "entitlement_updated"
  | "entitlement_revoked"
  | "entitlement_expired"
  | "acknowledgement_succeeded"
  | "acknowledgement_failed"
  | "notification_stale"
  | "reconciliation_run"
  | "staff_write_rejected"
  /** A Stripe, Revolut or Google Play completion was refused because ANOTHER provider already holds a live
      entitlement for the account. Written by the webhook and claim paths; the existing row is left untouched. */
  | "provider_conflict_rejected"
  /** A late Stripe checkout completion arrived after the cleanup job (or a Play takeover) had moved its checkout out of the
      pending fields. detail.outcome is "applied" or "conflict_manual_recovery". Never carries the session id or any payload. */
  | "late_checkout_recovery"
  /** A store purchase was refused because it was made in an environment this deployment does not accept (for example sandbox). */
  | "claim_rejected_environment"
  /** A signed store notification failed signature or chain verification. Never carries the payload. */
  | "notification_rejected"
  /** Staff granted or withdrew a complimentary digital entitlement. */
  | "staff_grant_changed";

export interface IapEventRecord {
  id: string;
  at: string;
  /** The provider whose event or claim this row is about. Not necessarily the provider that holds the entitlement. */
  provider: "google_play" | "app_store" | "stripe" | "revolut" | "staff";
  type: IapEventType;
  /** Opaque account id, or null when the event has no resolvable account. */
  userId: string | null;
  /** sha256 hex of the purchase token, or null. Never the token itself. */
  purchaseTokenHash: string | null;
  /** Who or what caused it. */
  actor: "user" | "staff" | "provider" | "system";
  /** Short primitive facts (codes, statuses, counts). Strings are truncated. */
  detail: Record<string, string | number | boolean | null>;
}

// One row per Pub/Sub message id, so a redelivered or replayed notification is
// processed at most once. processedAt stays null until a delivery finishes, so a
// delivery that crashed mid-way is retried by Pub/Sub rather than lost.
export interface IapNotificationRecord {
  messageId: string;
  receivedAt: string;
  processedAt: string | null;
  attempts: number;
  /** A short code for how the last attempt ended. */
  outcome: string | null;
}

export type PurchaseKind = "membership" | "pass_pack";
export type PurchaseStatus = "pending" | "paid" | "failed" | "cancelled" | "refunded";

// Explicit gym-ownership marker for money records that predate any tenant
// concept — see docs/tenant-boundary-audit-2026-09.md §4/§12.6. Every money
// record (Purchase, PaymentEvent, PassLedgerEntry, FinanceLedgerEntry)
// carries exactly one of these, server-derived, never left absent:
//  - { scope: "gym", gymId } — gymId uses the SAME null-means-primary-gym
//    convention as UserRecord.gymId / MembershipCategoryRecord.gymId (see
//    lib/gym-scope.ts). This is NOT "no gym" — null here means the named
//    primary gym, same as everywhere else in the codebase.
//  - { scope: "platform" } — genuinely not owned by any single gym: the one
//    platform-wide App Subscription catalog exception, or a Finance entry
//    the entering staff explicitly marked platform-level (rent, payroll,
//    software — see lib/gym-scope.ts's ownerGymForFinanceEntry).
//  - { scope: "unresolved" } — PaymentEventRecord only: a webhook
//    dedupe/audit row for an event that didn't correlate to any purchase or
//    subscription this system owns (an unmatched/ignored event). Never used
//    for a record that represents real money movement.
// A bare absent/undefined field is never valid — "forgot to set this" and
// "deliberately global/unresolved" must never be confusable. See
// lib/gym-scope.ts for the builder helpers that produce these values.
export type MoneyRecordOwnerGym =
  | { scope: "gym"; gymId: string | null }
  | { scope: "platform" }
  | { scope: "unresolved" };

export interface PurchaseRecord {
  id: string;
  userId: string;
  kind: PurchaseKind;
  /** Catalog MembershipPackageRecord.id for one-time (pass/top-up) buys.
      Historical trial rows may reference a now-removed legacy product id. */
  productId: string;
  /** Denormalized human label so audit rows survive product renames. */
  description: string;
  amountCents: number;
  status: PurchaseStatus;
  /** The gym's own Stripe account this was paid on. Absent/null = S&C's own account (or no provider). */
  providerAccountId?: string | null;
  provider: BillingProvider;
  providerOrderId: string | null;
  /** Provider payment reference (Stripe PaymentIntent) — how refund events
      are correlated back to a purchase. Set from the completed webhook. */
  providerPaymentRef: string | null;
  /** Hosted checkout URL, kept so duplicate submits re-use it. */
  checkoutUrl: string | null;
  /** Duplicate-submit protection: one open purchase per key. */
  idempotencyKey: string;
  /** Derived server-side at creation from the resolved package/category
      (or the global App Subscription exception) — never from client input.
      Optional/absent on rows written before this field existed; a migration
      backfills it where derivable and marks the rest "unresolved" — see
      scripts/backfill-money-record-owner-gym.mjs. */
  ownerGym?: MoneyRecordOwnerGym;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentEventRecord {
  /** Logical event key, e.g. "ORDER_COMPLETED:<providerOrderId>". */
  key: string;
  provider: BillingProvider;
  type: string;
  entityId: string | null;
  receivedAt: string;
  /** See PurchaseRecord.ownerGym. "unresolved" for an event that matched no
      purchase or subscription. Optional/absent on rows written before this
      field existed. */
  ownerGym?: MoneyRecordOwnerGym;
}

export type PassLedgerReason =
  | "purchase"
  | "refund_reversal"
  | "consume"
  | "consume_reversal"
  | "staff_adjust";

export interface PassLedgerEntryRecord {
  id: string;
  userId: string;
  /** Positive credits, negative debits. Balance = sum of deltas. */
  delta: number;
  reason: PassLedgerReason;
  /** Provenance for purchase-driven entries. */
  purchaseId: string | null;
  /** Provenance for booking-driven entries (consume / consume_reversal) —
      what makes double-consumption and double-reversal detectable. */
  bookingId: string | null;
  /** For purchase credits only: when these passes stop being usable
      (stamped from the product's validityDays at credit time). Null or
      absent = the credit never expires. */
  expiresAt?: string | null;
  /** For a purchase credit whose clock starts at the first session: expiresAt is then only the latest the first session can be booked, and the pass instead ends this many
      days after that first booking (replayed from the ledger in lib/payments.ts, never written back). Absent on every ordinary credit. */
  endsDaysAfterFirstUse?: number | null;
  note: string | null;
  /** See PurchaseRecord.ownerGym. A purchase-driven entry (purchase,
      refund_reversal) copies the originating purchase's ownerGym so a
      reversal always nets to zero against the exact row it corrects. A
      booking-driven entry (consume, consume_reversal) is derived from the
      consuming member's current gym at write time. Optional/absent on rows
      written before this field existed. */
  ownerGym?: MoneyRecordOwnerGym;
  createdAt: string;
}

// A late cancellation (within the cancellation cutoff) forfeits the
// member's credit by default — but if the vacated spot gets filled before
// the class starts (a waitlist offer is accepted, or someone else books
// directly), the credit is restored after all. One record per late
// cancellation; "pending" until either resolved by a refill or left
// forfeited (the class starting with it still pending — no state change
// needed there, since forfeiture was already the default at cancel time).
export type PendingCancellationCreditStatus = "pending" | "refilled";

export interface PendingCancellationCreditRecord {
  id: string;
  classId: string;
  userId: string;
  /** The now-deleted booking this credit came from — kept for audit context only. */
  bookingId: string;
  creditSource: "pass" | "subscription";
  status: PendingCancellationCreditStatus;
  createdAt: string;
  resolvedAt: string | null;
}

export interface RecoveryLogRecord {
  id: string;
  userId: string;
  date: string;
  sleepHours: number | null;
  /** 1–10, higher is better. Entries written before the scale change were
      1–5 and are doubled on read (see normalizeRecoveryScale). */
  sleepQuality: number | null;
  /** 1–10, higher is more sore. Same legacy normalization as sleepQuality. */
  soreness: number | null;
  /** Still 1–5 (1=fresh, 5=exhausted) — deliberately unchanged. */
  fatigue: number | null;
  /** Marks entries recorded on the 1–10 scale. Absent = legacy 1–5. */
  scale10?: boolean;
  trainingDurationMins: number | null;
  rpe: number | null;
  goal: string | null;
  notes: string | null;
  /** Optional "injured or sick?" note from the daily check-in (App tier or gym Membership). Up to 300 characters; read by the AI features and the gym's
      coaches while current (lib/health-note.ts). Absent = none. */
  healthNote?: string | null;
  readinessScore: number | null;
  createdAt: string;
  updatedAt: string;
}

// One row per member per date, ml accumulated across the day's quick-adds —
// mirrors RecoveryLogRecord's date-keyed upsert pattern (findByUserIdAndDate
// + save-replaces-existing-for-that-date), not a running log of individual
// drinks.
export interface WaterLogRecord {
  id: string;
  userId: string;
  date: string;
  ml: number;
  createdAt: string;
  updatedAt: string;
}

export interface MessageRecord {
  id: string;
  memberId: string;
  senderId: string;
  senderRole: "member" | "staff";
  body: string;
  readAt: string | null;
  createdAt: string;
}

// ─── Community (follow / feed / leaderboard) ────────────────────────────
// Open follow, no approval step — anyone can follow anyone (single-tenant
// app, every member is a valid target; see findMembers()).
export interface FollowRecord {
  id: string;
  followerId: string;
  followingId: string;
  createdAt: string;
}

// Same {userId, boolean opt-in flags, timestamps} shape as
// CyclePrivacyPreferencesRecord (lib/profile-schema.ts) — private-by-default
// patterns elsewhere in this app all follow this template. Here the
// defaults are the opposite (visible-by-default, confirmed with the
// member): a MISSING record means all three fields are true, so existing
// members need no migration/backfill.
//
// The three fields are independent axes, never implying one another:
// `discoverable` gates being found (search, suggested-members, new follow
// attempts) — it never restricts what the member can do themselves, and
// never affects an already-existing follow relationship. `leaderboardVisible`
// gates leaderboard ranking presence only. `showRealName` is a uniform
// display rule applied wherever this member's name appears in Community
// (leaderboard, search, suggested-members, activity feed, comments) —
// never whether they appear, only how their name is rendered when they do.
// `communityOptIn` is the reverse-default fourth field: it only means
// anything for a staff account (coach/admin/admin_manager). A member is
// always Community-eligible — this field is unused/ignored for them.
// Staff are excluded by default and must explicitly opt in; once they do,
// the other three fields apply to them exactly as they would a member
// (full parity), defaulting true the same way. Absent = false for staff,
// the one field on this record where absence does NOT mean "on."
export interface CommunityPrivacyRecord {
  userId: string;
  discoverable: boolean;
  leaderboardVisible: boolean;
  showRealName: boolean;
  communityOptIn?: boolean;
  /** When the member confirmed they are 18 or over (required for groups and the gym community). Absent = not confirmed. */
  adultConfirmedAt?: string | null;
  /** Who sees the detail on this member's profile card (lib/community-profile.ts). Absent = "followers". */
  profileVisibility?: "followers" | "followers_gym" | "everyone";
  /** Who may start following this member. Absent = "anyone". Existing followers are always kept. */
  whoCanFollow?: "anyone" | "gym" | "nobody";
  /** How this member appears on leaderboards and challenges (lib/community-alias.ts). Absent = from leaderboardVisible (false = "hidden", else "named"). */
  leaderboardMode?: "named" | "alias" | "hidden";
  /** The alias shown when leaderboardMode is "alias", from a fixed list. Absent = "Hidden user". */
  leaderboardAlias?: string;
  createdAt: string;
  updatedAt: string;
}

// A private Community group (Community plan, 2026-11). Joined only by invite code/link, never searched. The organiser is the creator; `gymId` is the
// organiser's gym at creation (null = primary gym) and only members of that gym can join. A closed group (closedAt set) is hidden everywhere.
export interface GroupRecord {
  id: string;
  name: string;
  description: string;
  organiserId: string;
  gymId: string | null;
  inviteCode: string;
  createdAt: string;
  closedAt: string | null;
}

// The gym community (Community plan, 2026-11): one members-only feed per gym, for members holding a live gym Membership at that gym plus that gym's staff.
// `gymId` is the author's gym at the time (null = primary gym), the same convention as every other gym-scoped record. Text only; a removed post or comment
// keeps its row (removedAt set) so a report about it can still be resolved, but is never shown.
export interface GymPostRecord {
  id: string;
  gymId: string | null;
  authorId: string;
  body: string;
  createdAt: string;
  removedAt: string | null;
  removedById: string | null;
}

export interface GymCommentRecord {
  id: string;
  postId: string;
  authorId: string;
  body: string;
  createdAt: string;
  removedAt: string | null;
}

// A member's report of a gym post or comment, or of a Community group's name or description, reviewed by that gym's staff (capability comments.moderate).
// For a "group" report the staff action is to close the group.
export interface GymReportRecord {
  id: string;
  gymId: string | null;
  targetType: "post" | "comment" | "group";
  targetId: string;
  reporterId: string;
  reason: string;
  status: "open" | "resolved" | "dismissed";
  resolvedById: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

// A challenge inside a Community scope, scored automatically from logged workouts over an inclusive date range (lib/challenges.ts). `scopeType` is "group"
// now and "gym" for the gym community later; the same record and scoring serve both.
export interface ChallengeRecord {
  id: string;
  scopeType: "group" | "gym";
  scopeId: string;
  createdBy: string;
  title: string;
  /** What it is scored on: the list and the scoring rules are in lib/challenges.ts. Existing challenges only ever hold the original five. */
  metric: import("./challenges").ChallengeMetric;
  /** Only when metric is "custom": what to measure and of which exercise or activity (lib/challenges.ts). Absent on every other challenge. */
  custom?: import("./challenges").CustomChallenge | null;
  /** YYYY-MM-DD, inclusive. */
  startDate: string;
  endDate: string;
  createdAt: string;
  canceledAt: string | null;
}

// Membership of a group. The organiser is also a member row, so "members of the group" is one list.
export interface GroupMemberRecord {
  id: string;
  groupId: string;
  userId: string;
  joinedAt: string;
}

// A comment on a WorkoutSessionRecord. No edit, no soft-delete — mirrors
// MessageRecord's own pure-append convention (no update function exists for
// messages either); the only mutation besides create is the author
// hard-deleting their own comment. mentionedUserIds is captured
// structurally by the composer's @-picker, never parsed out of body text
// (ambiguous with spaces/duplicate names) — see the mobile CommentSheet.
export interface CommentRecord {
  id: string;
  workoutSessionId: string;
  userId: string;
  body: string;
  mentionedUserIds: string[];
  createdAt: string;
}

export interface LikeRecord {
  id: string;
  workoutSessionId: string;
  userId: string;
  createdAt: string;
}

// Member-reported comment, same report→queue→resolve shape as
// FoodModerationRequest — resolving means staff deleted the comment;
// dismissing means no action, just closes the report.
// A report is either about a comment (targetType absent or "comment", commentId set) or about a shared workout post (targetType "workout",
// workoutSessionId set, commentId ""). Resolving a workout report removes the workout from Community (WorkoutSessionRecord.communityRemovedAt).
export interface CommentReportRecord {
  id: string;
  commentId: string;
  targetType?: "comment" | "workout";
  workoutSessionId?: string | null;
  reporterId: string;
  reason: string;
  status: "open" | "resolved" | "dismissed";
  resolvedByStaffId: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

// A lead submitted through the public marketing site's contact form.
// Unauthenticated by design — anyone can submit, so this is never linked to
// a userId. Staff read these manually for now; no UI surfaces them yet.
export interface ContactInquiryRecord {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  message: string;
  createdAt: string;
}

export interface PushSubscriptionRecord {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent: string | null;
  createdAt: string;
  updatedAt: string;
}

// Native push (Expo push tokens — iOS/Android app), distinct from the web
// app's browser Web Push subscriptions above. Both are fanned out to by
// lib/push.ts's sendPush() so existing notification call sites (messages,
// bookings, etc.) reach native app users with no changes.
export interface ExpoPushTokenRecord {
  id: string;
  userId: string;
  token: string;
  deviceInfo: string | null;
  /** The Android notification channel this install has created, reported by the app when it registers. Absent on older builds and iPhones:
      Android does not show a notification naming a channel the phone doesn't have, so lib/push.ts names one only when it is listed here. */
  androidChannel?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type NotificationType =
  | "message"
  | "membership"
  | "class_reminder"
  | "booking_confirmed"
  | "booking_cancelled"
  | "cancellation"
  | "waitlist_offer"
  | "waitlist_timeout"
  | "readiness_alert"
  | "cancellation_credit_restored"
  | "no_show"
  | "training_reminder"
  | "training_checkin"
  | "new_follower"
  | "workout_liked"
  | "workout_commented"
  | "mentioned_in_comment"
  // Community groups and the gym community (2026-11): a coach's post in the member's gym, a comment on the member's own gym post, and a challenge
  // (group or gym) starting or finishing.
  | "gym_post"
  | "gym_comment"
  | "challenge_created"
  | "challenge_started"
  | "challenge_ended"
  // Calorie target changes the member should know about (pregnancy pausing
  // a weight goal, the goal resuming after the birth).
  | "nutrition_update"
  // To the owner (admin managers): AI spending has passed 50% or 80% of the emergency ceiling.
  | "ai_spend_alert"
  // To the owner: email sending has reached 80% of Resend's daily or monthly cap (lib/jobs/check-email-usage.ts).
  | "email_usage_alert"
  // To the owner: the newsletter list has passed 10 people, or the first newsletter is due (lib/jobs/newsletter-nudge.ts).
  | "newsletter_nudge"
  // To gym managers in the first week of a month: last month's master workbook is ready (lib/jobs/monthly-report-email.ts).
  | "monthly_report"
  // To a gym's admins: the gym is close to the top of its size band, or has gone over it (lib/jobs/tenant-member-high-water.ts).
  | "tenant_plan_notice"
  // To a gym's admins: the gym has used most of, or all of, its monthly AI allowance (lib/jobs/tenant-ai-cap-notice.ts).
  | "tenant_ai_cap_notice"
  // To a new gym's owner: the gym is set up but not live (paid) yet (lib/jobs/go-live-reminder.ts).
  | "tenant_go_live"
  // To a member who came to a class: the coach has finished the class workout, have a look and add how it felt.
  | "class_recap";

export interface NotificationRecord {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  readAt: string | null;
  linkHref: string | null;
  dedupeKey: string | null;
  createdAt: string;
}

// Durable observability signal for the AI Coach / AI Nutrition Coach
// boundary — records when one coach's reply appears (via the same regex
// heuristic already used at each call site) to redirect a member to the
// other. Deliberately minimal: no userId, no message text, no other
// identifiers — this exists to answer "how often does this happen" in
// aggregate, not "which member asked what." See docs/ai-coach-routing.md.
export type AiRedirectDirection = "coach_to_nutrition" | "nutrition_to_coach";

export interface AiRedirectEventRecord {
  id: string;
  direction: AiRedirectDirection;
  createdAt: string;
}

// A real payment amount actually received for a recurring membership
// renewal — the data this app was missing entirely before the Finances tab
// (see docs/finances.md). One-off pass/top-up purchases already carry their
// own amountCents on PurchaseRecord; this record exists only to cover the
// gap on the recurring side, where the Stripe/Revolut webhooks previously
// updated subscription status without ever recording what was charged.
// Append-only and NEVER pruned — unlike JobRunRecord/AiRedirectEventRecord,
// this is financial history, not operational telemetry, so nothing here is
// capped or dropped.
export type RevenueSource = "membership_renewal";

export type GoogleOfferPhase = "free_trial" | "introductory_price" | "base_price" | "proration";

// What backs a revenue row. "store_reported": the amount and currency come from a signed store transaction that charged them. "unverified": a
// subscription state or an order exists, but the amount actually received (after the member's local price, tax and any intro price) is not established,
// so the row is a placeholder to RECONCILE against the store's sales report. An unverified row is never counted as income (lib/finance.ts).
export type RevenueEvidence = "store_reported" | "unverified";

export interface RevenueEventRecord {
  id: string;
  userId: string;
  packageId: string | null;
  billingOptionId: string | null;
  amountCents: number;
  currency: string;
  provider: BillingProvider;
  /** Dedupe key together with provider — Stripe invoice id, or Revolut order
      id. Guards against double-counting when a provider fires more than one
      event type for the same underlying charge. */
  providerRef: string;
  source: RevenueSource;
  receivedAt: string;
  /** Absent on rows written before this existed and on Stripe/Revolut rows, which are charges the provider itself reported. */
  evidence?: RevenueEvidence;
  /** Why a row is unverified, for the person reconciling it. */
  unverifiedReason?: string;
  /** Immutable historical provenance — see MoneyRecordOwnerGym (lib/gym-scope.ts's
      builders / lib/db.ts's own comment on SubscriptionRecord.ownerGym).
      Stamped EXACTLY ONCE, at the moment this row is created, then never
      touched again — createRevenueEvent only ever appends a brand-new row
      (see its own comment); nothing in this codebase updates an existing
      one, so there is no "recompute on retry" case to guard against here the
      way SubscriptionRecord's own field has to.

      RevenueSource is solely "membership_renewal" (see this type's own
      comment) — a revenue event is NEVER linked to a PurchaseRecord, only to
      the paying member's SubscriptionRecord (there is at most one per user).
      Derivation: Google Play → always {scope:"platform"} (Google Play sells
      only the one platform-wide App Subscription product — see PR #52's own
      account-binding work). Stripe/Revolut → the linked SubscriptionRecord's
      own ownerGym (falling back to {scope:"unresolved"} for a legacy row
      that predates that field), NEVER a client-supplied or freshly-recomputed
      value. Optional/absent on rows written before this field existed — see
      scripts/backfill-revenue-event-owner-gym.mjs. */
  ownerGym?: MoneyRecordOwnerGym;
}

// AI API usage — one entry per real Anthropic API call, capturing the
// actual token counts the response reported (never estimated) so real cost
// can be tracked per member and in aggregate. Append-only and NEVER pruned,
// same discipline as RevenueEventRecord — this is cost history a staff
// member can pull up "all time," not operational telemetry.
export type AiFeature =
  | "coach_chat"
  | "nutrition_coach_chat"
  | "staff_member_summary"
  | "staff_draft_reply"
  | "exercise_content"
  | "meal_suggestions"
  | "food_photo_scan"
  | "food_description"
  | "receipt_scan"
  | "workout_review"
  | "tracker_import"
  | "programme_generation"
  | "programme_checkin"
  | "exercise_alternatives"
  | "paper_summary";

// Which allowance a call counts against (lib/ai-allowance.ts). Tagged on the usage row when the call is made, so trial use can never count toward the
// paid allowance, a trial's total can never be replenished, and complimentary use is never mistaken for paid.
// "staff" is not a member group: it is the one shared pool for the staff-run AI features (coach summary, reply draft, exercise content), across all staff.
export type AiAllowanceKind = "free" | "trial" | "paid" | "complimentary" | "staff";

// A cost held for a call that has been started but not yet settled. See reserveAiBudget.
export interface AiReservationRecord {
  id: string;
  userId: string | null;
  feature: AiFeature;
  kind: AiAllowanceKind;
  /** The conservative MAXIMUM this one call could cost, from its bounded input and output sizes. */
  reservedUsd: number;
  createdAt: string;
  /** An abandoned reservation (the process died mid-call) stops holding budget at this time. */
  expiresAt: string;
}

// A claim on trial capacity, taken BEFORE our purchase flow starts (purchase-context with the trial intent) and held for a short time. It counts as one full trial
// allowance against the trial pool and the ceiling until the member's trial entitlement exists (then the entitlement carries the claim) or the slot expires
// (an abandoned checkout). See reserveTrialSlot.
export interface AiTrialSlotRecord {
  id: string;
  userId: string;
  createdAt: string;
  expiresAt: string;
}

export interface AiUsageLogRecord {
  id: string;
  /** Who this usage is attributed to — a member's own AI feature use is
      attributed to them; a staff-triggered feature (staff_member_summary,
      staff_draft_reply — see lib/ai.ts) is attributed to the staff user who
      triggered it, not the member it's about, since the cost exists because
      of the coach's action, not something the member did. Null only for
      features with no specific subject at all (e.g. exercise-content
      generation, which writes to the shared exercise library). */
  userId: string | null;
  feature: AiFeature;
  model: string;
  /** Regular (non-cached) input tokens — Anthropic reports cached input
      separately (see below), so this is only the uncached portion. */
  inputTokens: number;
  /** Tokens written to the ephemeral prompt cache this call (billed at
      1.25x the base input rate) — almost every call here caches its system
      prompt, so this is rarely zero on a cold cache. */
  cacheWriteTokens: number;
  /** Tokens read from an existing prompt cache this call (billed at 0.1x
      the base input rate) — the common case once a system prompt's cache
      entry is warm. */
  cacheReadTokens: number;
  outputTokens: number;
  /** Real cost in USD, computed from the model's per-token pricing
      (lib/ai-usage.ts) at call time, including the cache write/read
      multipliers above — Anthropic bills in USD, so this is the
      ground-truth figure. Converted to EUR only at display time, so a
      later FX-rate change never rewrites already-logged history. */
  costUsd: number;
  /** Which allowance this call counted against. Absent on rows written before allowances existed. */
  allowanceKind?: AiAllowanceKind;
  /** True when costUsd is a conservative ESTIMATE (the call's outcome was unknown: a timeout, an abort, an abandoned reservation, or a billing component this
      app does not recognise), not the provider's exact reported usage. */
  estimated?: boolean;
  /** Set on the charge recorded for a reservation that expired unsettled (its process died, or it overran). Counted at the reserved MAXIMUM, because the provider
      may still have completed; a late settle for the same reservation replaces it with the real usage (settleAiReservation). */
  abandonedReservationId?: string;
  createdAt: string;
}

// ── Business finance ledger ─────────────────────────────────────────────
// Everything money-related that ISN'T already captured by the Stripe/Revolut
// webhook pipeline above (RevenueEventRecord for renewals, PurchaseRecord for
// one-off pass/top-up buys — both left untouched, and merged in at read time
// by lib/finance.ts's buildFinanceLedgerLines). This ledger is where every
// EXPENSE lives, every FEE lives, and every income source with no webhook
// (Apple/Google app-store subscriptions, cash/manual payments, misc income,
// one-off corrections) lives. One shape for all three kinds rather than
// separate tables, because they share the same audit fields (date, amount,
// status, reference) and need to sit side-by-side in one filterable ledger —
// the kind-specific classification (incomeSource/incomeType vs expenseType
// vs feeType) is what actually differs, and exactly one of those three is
// set depending on `kind`.
//
// Rows are staff-entered (manual entry works today) but the shape already
// carries what an automated importer would need (sourceExternalId for
// dedupe, a real status enum including "pending"/"estimate") so a future
// App Store Server Notifications / Google Play RTDN / Stripe balance
// transaction importer can write into this same table without a redesign.
export type FinanceEntryKind = "income" | "expense" | "fee";

export type FinanceIncomeSource = "stripe" | "apple" | "google" | "revolut" | "manual_cash" | "other";
export type FinanceIncomeType = "tier1_membership" | "class_pass" | "tier2_app_subscription" | "misc_income";
export type FinanceExpenseType =
  | "payroll"
  | "contractor"
  | "software"
  | "rent"
  | "utilities"
  | "marketing"
  | "tax"
  | "misc"
  // Auto-generated from AiUsageLogRecord by lib/finance.ts's
  // buildFinanceLedgerLines — never manually selectable (see
  // finance-shared.ts's FINANCE_EXPENSE_TYPE_OPTIONS, which omits it), so a
  // staff member can never duplicate an entry that's already computed from
  // real usage.
  | "ai_infrastructure";
export type FinanceFeeType = "stripe_fee" | "apple_fee" | "google_fee" | "tax_withheld" | "other_fee";
// "cleared" = money has actually moved (received or paid out) — the only
// status counted in money-in/out/net totals and forecasts. "estimate" is for
// a projected/provisional row (e.g. a bulk monthly fee estimate) that should
// be visible in the ledger but never silently treated as real money.
export type FinanceEntryStatus = "pending" | "cleared" | "refunded" | "disputed" | "failed" | "estimate";

export const FINANCE_INCOME_SOURCES: FinanceIncomeSource[] = [
  "stripe",
  "apple",
  "google",
  "revolut",
  "manual_cash",
  "other",
];
export const FINANCE_INCOME_TYPES: FinanceIncomeType[] = [
  "tier1_membership",
  "class_pass",
  "tier2_app_subscription",
  "misc_income",
];
export const FINANCE_EXPENSE_TYPES: FinanceExpenseType[] = [
  "payroll",
  "contractor",
  "software",
  "rent",
  "utilities",
  "marketing",
  "tax",
  "misc",
];
export const FINANCE_FEE_TYPES: FinanceFeeType[] = ["stripe_fee", "apple_fee", "google_fee", "tax_withheld", "other_fee"];
export const FINANCE_ENTRY_STATUSES: FinanceEntryStatus[] = [
  "pending",
  "cleared",
  "refunded",
  "disputed",
  "failed",
  "estimate",
];

export interface FinanceLedgerEntryRecord {
  id: string;
  kind: FinanceEntryKind;
  /** Set only when kind === "income". */
  incomeSource: FinanceIncomeSource | null;
  incomeType: FinanceIncomeType | null;
  /** Set only when kind === "expense". */
  expenseType: FinanceExpenseType | null;
  /** Set only when kind === "fee". */
  feeType: FinanceFeeType | null;
  status: FinanceEntryStatus;
  /** ISO date this entry is attributed to — the field range filters and
      forecasting operate on. Not necessarily "now"; staff can log a
      previous period's expense. */
  date: string;
  currency: string;
  /** The headline amount: what was charged (income), what was spent
      (expense), or the fee itself (fee). */
  grossAmountCents: number;
  /** A fee known/deducted at entry time — e.g. logging an Apple payout where
      Apple has already taken its cut, so gross and net are both known
      up-front. 0 when not applicable (most expense/fee rows, and income rows
      whose fee is tracked separately via a standalone "fee" kind row
      instead). Kept editable rather than derived so staff aren't forced to
      pick one mechanism. */
  feeAmountCents: number;
  /** grossAmountCents - feeAmountCents for income; equal to grossAmountCents
      for expense/fee rows (kept for a consistent read shape). */
  netAmountCents: number;
  /** Optional link back to a member (e.g. an Apple/Google subscriber, or
      whose renewal a fee/refund relates to). Null for business-wide rows
      (rent, payroll, software). */
  memberId: string | null;
  /** Optional link back to a catalog package, for Tier 2 app-subscription
      income or per-package expense attribution. */
  packageId: string | null;
  /** Optional link to another ledger entry this one relates to — e.g. a
      standalone fee row that offsets a specific income row. */
  relatedEntryId: string | null;
  /** Free-text reference — invoice number, payout ID, cheque number. */
  reference: string | null;
  /** External transaction id from a future automated importer (Apple/Google
      transaction id, Stripe balance transaction id) — reserved for dedupe
      once that ingestion exists. Null for every manually-entered row today. */
  sourceExternalId: string | null;
  notes: string | null;
  /** See PurchaseRecord.ownerGym. Required on every new row: derived from
      memberId's own gym when a member is linked (the entering staff's choice
      is not authoritative for a member-linked row); otherwise an explicit
      staff-chosen scope (platform-wide, or a specific gym validated against
      a real GymRecord) — never inferred silently. Optional/absent on rows
      written before this field existed. */
  ownerGym?: MoneyRecordOwnerGym;
  /** Staff member who entered this row. */
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

export type JobStatus = "success" | "error";

// One row per individual job execution within a run (see lib/jobs/). Kept
// small and durable so staff/devs can see what ran and what happened
// without needing external logging infrastructure.
export interface JobRunRecord {
  id: string;
  jobName: string;
  status: JobStatus;
  summary: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  trigger: "cron" | "manual";
}

// Staff-controlled on/off switches for the OPTIONAL operational transactional
// emails only. Billing-/account-critical emails (membership lapse, low pass
// balance) and time-sensitive waitlist-offer emails are deliberately NOT
// modelled here — they must always send and are never gated by these toggles.
//
// Booking cancellation, gym-cancelled classes, class reminders, and the
// waitlist-offer-expiring warning are push-only by policy (no email code
// path at all any more) — see sendPush call sites in booking cancel/delete
// routes, lib/jobs/send-class-reminders.ts, and
// lib/jobs/process-waitlist-offers.ts. Only these two plus the no-show email
// remain as actual emails for now.
export type TransactionalEmailType = "bookingConfirmation" | "noShow";

export const TRANSACTIONAL_EMAIL_TYPES: TransactionalEmailType[] = [
  "bookingConfirmation",
  "noShow",
];

export type TransactionalEmailSettings = Record<TransactionalEmailType, boolean>;

// Defaults mirror current behaviour: every optional email is ON.
export const DEFAULT_TRANSACTIONAL_EMAIL_SETTINGS: TransactionalEmailSettings = {
  bookingConfirmation: true,
  noShow: true,
};

// ── TRIAL-ONLY: bug reporting ───────────────────────────────────────────
// Lets anyone signed in during the trial period submit a bug (text +
// screenshots) from Settings; staff triage it at /staff/bug-reports. This
// whole feature is meant to be deleted before full launch — see
// docs/bug-reports.md for the exact removal checklist covering every file
// this touches.
export type BugReportStatus = "open" | "resolved";

export interface BugReportRecord {
  id: string;
  userId: string;
  description: string;
  /** Data URLs — same validation as class cover images (lib/image-upload.ts
      isValidImageDataUrl): jpeg/png/webp, capped size. Capped at 3 per report. */
  screenshots: string[];
  status: BugReportStatus;
  createdAt: string;
  updatedAt: string;
}

// A homepage campaign: the wording shown for a limited offer between two Dublin dates (see lib/campaigns.ts). The package itself is sold from Staff > Catalog with its own
// sale dates; a campaign only decides what the homepage says. The list is optional: absent means it was never edited, and the built-in defaults apply.
export interface CampaignRecord {
  id: string;
  /** Staff's own label, e.g. "Easter 2027". Never shown to the public. */
  name: string;
  eyebrow: string;
  headline: string;
  body: string;
  ctaLabel: string;
  /** Dublin dates, YYYY-MM-DD, both included. */
  from: string;
  until: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

// One entry in the platform operator's social planner (Staff > Planner, lib/social-planner.ts): either a post idea/draft on a date, or a key date such as a bank holiday
// or the end of an offer. The list is optional: absent means it was never edited, and the built-in starting list applies.
export interface PlannerItemRecord {
  id: string;
  kind: "post" | "date";
  title: string;
  /** Dublin date, YYYY-MM-DD. */
  date: string;
  /** "HH:MM" or "" when no time is set. */
  time: string;
  /** Posts only. */
  format: "reel" | "carousel" | "single" | "story";
  /** Posts only. */
  status: "idea" | "drafted" | "approved" | "scheduled" | "posted";
  /** Key dates only. */
  category: "holiday" | "offer" | "awareness" | "gym" | "business";
  caption: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

// A gym's own social media figures for one calendar month, typed in by its managers (Staff > Briefings) and shown in the monthly report email (lib/jobs/monthly-report-email.ts).
// Numbers come from Instagram/Facebook's own insights pages; nothing here talks to them. gymId null = S&C's own gym, matching how the monthly report is addressed.
// The list is optional: absent means nobody has entered anything yet.
export interface SocialUpdateRecord {
  gymId: string | null;
  /** Calendar month, "YYYY-MM". */
  month: string;
  posts: number | null;
  reach: number | null;
  newFollowers: number | null;
  /** One short line the manager wants the report to mention. Empty when none. */
  highlight: string;
  updatedAt: string;
  updatedBy: string;
}

// Staff-configured settings for the Finances workspace (singleton).
//  - taxRatePercent: a manually-entered estimate rate. Still not a filing
//    figure — this app doesn't know the business's real tax treatment — but
//    now multiplies against net income (after expenses/fees), not gross.
//  - stripeFeePercent/stripeFeeFixedCents: an admin-entered estimate formula
//    (Stripe's own published rate, e.g. 1.5% + €0.25) used to DERIVE an
//    estimated Stripe fee figure against actual Stripe income for the
//    selected period. This app doesn't call the Stripe API for real
//    per-transaction fees, so this is explicitly an estimate, not a synced
//    value — see lib/finance-shared.ts estimateStripeFeeCents.
//  - cashPositionAnchorCents/cashPositionAnchorDate: a manually-entered
//    "balance as of this date" starting point. The app has no real bank
//    connection, so current cash position is always
//    anchor + ledger movements since the anchor date — an app-calculated
//    estimate, never a bank-synced value. null = no anchor set yet.
export interface FinanceSettings {
  /** Apple and Google download numbers the owner typed in for a calendar month ("2026-10"), from App Store Connect and Google Play Console, which do not report
      them to this system. Used only by the monthly manager report. Absent until one is entered. */
  storeDownloads?: Record<string, { appStore: number | null; googlePlay: number | null }>;
  taxRatePercent: number | null;
  stripeFeePercent: number | null;
  stripeFeeFixedCents: number | null;
  cashPositionAnchorCents: number | null;
  cashPositionAnchorDate: string | null;
}

export const DEFAULT_FINANCE_SETTINGS: FinanceSettings = {
  taxRatePercent: null,
  stripeFeePercent: null,
  stripeFeeFixedCents: null,
  cashPositionAnchorCents: null,
  cashPositionAnchorDate: null,
};

// Staff-configured settings for alerting a coach before a session when a
// member's readiness score comes in low (singleton). Off by default — a
// gym that never checks it shouldn't start silently paging staff.
export interface ReadinessAlertSettings {
  enabled: boolean;
  /** 0-100 — a readiness score strictly below this triggers the alert. */
  threshold: number;
}

export const DEFAULT_READINESS_ALERT_SETTINGS: ReadinessAlertSettings = {
  enabled: false,
  threshold: 50,
};

interface Database {
  users: StoredUser[];
  profiles: ProfileRecord[];
  resetTokens: ResetTokenRecord[];
  mobileHandoffTokens: MobileHandoffTokenRecord[];
  follows: FollowRecord[];
  communityPrivacy: CommunityPrivacyRecord[];
  workoutComments: CommentRecord[];
  workoutLikes: LikeRecord[];
  commentReports: CommentReportRecord[];
  groups: GroupRecord[];
  groupMembers: GroupMemberRecord[];
  challenges: ChallengeRecord[];
  gymPosts: GymPostRecord[];
  gymComments: GymCommentRecord[];
  gymReports: GymReportRecord[];
  emailChangeRequests: EmailChangeRequestRecord[];
  invites: InviteRecord[];
  programmes: ProgrammeRecord[];
  trainingPrograms: TrainingProgramRecord[];
  workoutTemplates: WorkoutTemplateRecord[];
  gymProfiles: GymProfileRecord[];
  nutritionTargets: NutritionTargetRecord[];
  nutritionDayStatuses: NutritionDayStatusRecord[];
  foodEntries: FoodEntryRecord[];
  customFoods: FoodRecord[];
  commonFoods: FoodRecord[];
  brandedFoods: FoodRecord[];
  foodModerationRequests: FoodModerationRequest[];
  foodSubmissions: FoodSubmissionRecord[];
  foodIdentificationOverrides: FoodIdentificationOverrideRecord[];
  foodFavorites: FoodFavoriteRecord[];
  savedMeals: SavedMealRecord[];
  trainingTemplates: TrainingTemplateRecord[];
  workoutSessions: WorkoutSessionRecord[];
  exercises: ExerciseRecord[];
  aiMessages: AiMessageRecord[];
  bodyWeightLogs: BodyWeightLogRecord[];
  bodyFatLogs: BodyFatLogRecord[];
  classes: ClassRecord[];
  classSeries: ClassSeriesRecord[];
  classWorkouts: ClassWorkoutRecord[];
  classWorkoutTemplates: ClassWorkoutTemplateRecord[];
  classCategories: ClassCategoryRecord[];
  // slug → display name for categories that have been deleted. Populated by
  // deleteClassCategory so historical class/plan records still render a
  // human-readable label rather than a raw slug.
  deletedCategoryLabels: Record<string, string>;
  bookings: BookingRecord[];
  noShows: NoShowRecord[];
  attendanceWatchlist: WatchlistEntryRecord[];
  coachNotes: CoachNoteRecord[];
  staffMemberStars: StaffMemberStarRecord[];
  staffActions: StaffActionRecord[];
  membershipCategories: MembershipCategoryRecord[];
  membershipPackages: MembershipPackageRecord[];
  gyms: GymRecord[];
  membershipBillingOptions: MembershipBillingOptionRecord[];
  subscriptions: SubscriptionRecord[];
  googlePlayPurchases: GooglePlayPurchaseRecord[];
  appStorePurchases: AppStorePurchaseRecord[];
  digitalEntitlements: DigitalEntitlementRecord[];
  iapEvents: IapEventRecord[];
  iapNotifications: IapNotificationRecord[];
  purchases: PurchaseRecord[];
  paymentEvents: PaymentEventRecord[];
  // What Resend reported about the emails we sent (delivered, bounced, complained...), newest last, capped. See lib/email-events.ts.
  emailEvents: EmailEventRecord[];
  // Addresses we must not email again after a hard bounce or a spam complaint.
  emailSuppressions: EmailSuppressionRecord[];
  // One row per email we handed to Resend (no content): used to count usage against Resend's caps and to stop the same email going twice. Capped.
  emailSendLog: EmailSendRecord[];
  passLedger: PassLedgerEntryRecord[];
  pendingCancellationCredits: PendingCancellationCreditRecord[];
  recoveryLogs: RecoveryLogRecord[];
  waterLogs: WaterLogRecord[];
  /** Locked sign-up details of members of workplace gyms (lib/workplace.ts). Empty unless a gym has switched that on. */
  workplaceMembers: WorkplaceMemberRecord[];
  /** Treatments at workplace gyms, and their appointments (lib/treatments.ts). */
  treatments: TreatmentRecord[];
  treatmentBookings: TreatmentBookingRecord[];
  messages: MessageRecord[];
  notifications: NotificationRecord[];
  waitlistEntries: WaitlistEntryRecord[];
  jobRuns: JobRunRecord[];
  aiRedirectEvents: AiRedirectEventRecord[];
  revenueEvents: RevenueEventRecord[];
  aiUsageLogs: AiUsageLogRecord[];
  aiReservations: AiReservationRecord[];
  /** AI allowance top-ups bought by tenant gyms, and the credit drawn from them (lib/ai-topup.ts). Empty unless TENANT_AI_TOPUP_ENABLED is on and a gym has bought one. */
  aiTopUps: AiTopUp[];
  aiTopUpDraws: AiTopUpDraw[];
  aiTrialSlots: AiTrialSlotRecord[];
  financeLedgerEntries: FinanceLedgerEntryRecord[];
  cycleSettings: CycleSettingsRecord[];
  cyclePrivacyPreferences: CyclePrivacyPreferencesRecord[];
  pregnancyStatus: PregnancyStatusRecord[];
  weeklyTrainingSchedules: WeeklyTrainingScheduleRecord[];
  pushSubscriptions: PushSubscriptionRecord[];
  expoPushTokens: ExpoPushTokenRecord[];
  contactInquiries: ContactInquiryRecord[];
  // Optional-email toggles (singleton). Missing keys default to ON via readDb.
  emailSettings: TransactionalEmailSettings;
  financeSettings: FinanceSettings;
  readinessAlertSettings: ReadinessAlertSettings;
  // TRIAL-ONLY — see BugReportRecord above and docs/bug-reports.md.
  bugReports: BugReportRecord[];
  campaigns?: CampaignRecord[];
  socialPlanner?: PlannerItemRecord[];
  socialUpdates?: SocialUpdateRecord[];
  recipes: RecipeRecord[];
  shoppingListItems: ShoppingListItemRecord[];
  dishes: DishRecord[];
  sharedRecipes: SharedRecipeRecord[];
  recipeReports: RecipeReportRecord[];
  sharedLists: SharedListRecord[];
  sharedListMembers: SharedListMemberRecord[];
  sharedListItems: SharedListItemRecord[];
}

// Every top-level collection name. Exported so lib/resource-scope.ts can classify each one at
// compile time: adding a collection without classifying its tenant scope fails tsc.
export type DatabaseCollectionName = keyof Database;

// DATA_DIR defaults to a folder inside the deployed code, which is fine for
// local dev — but on a host that replaces the whole code directory on every
// deploy (e.g. Hostinger's per-release .builds/versions/<id> layout), that
// default silently wipes every member/booking/etc. on the next push. Set the
// DATA_DIR env var to an absolute path outside the deploy-managed tree (a
// sibling of the release folders, not inside one) to persist real data.
const configuredDataDir = getConfiguredDataDir();
const DATA_DIR = configuredDataDir ? path.resolve(configuredDataDir) : path.join(process.cwd(), "data");
const DB_PATH = path.join(DATA_DIR, "db.json");
/** The folder that holds db.json (and the small side files beside it: the job-run lease, shared rate-limit counters). */
export function dataDirectory(): string {
  return DATA_DIR;
}
const RESET_TOKEN_TTL_MS = 15 * 60 * 1000;
const MOBILE_HANDOFF_TOKEN_TTL_MS = 60 * 1000;
const INVITE_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// Longer than a password reset — this is a member deliberately checking a
// different inbox, not an urgent security action, so a tighter window would
// just cause avoidable "link expired" friction.
const EMAIL_CHANGE_TOKEN_TTL_MS = 60 * 60 * 1000;

// Deployment constraint (see docs/launch-checklist.md §6): this datastore is
// one JSON file with synchronous read/write, correct for a single persistent
// Node process and unsafe for serverless/multi-instance deployments (writes
// can be lost, concurrent instances can clobber each other, and a serverless
// filesystem is typically ephemeral). `VERCEL` is set by Vercel's platform
// for every deployment mode, so this can't distinguish a correctly-configured
// persistent setup from the (more common) default serverless one — hence a
// warning, not a hard failure, with an explicit opt-out for the former case.
if (process.env.VERCEL && !process.env.ACKNOWLEDGE_SERVERLESS_DEPLOYMENT) {
  console.warn(
    "[lib/db] Running on Vercel with a JSON-file datastore (data/db.json). " +
      "Vercel's default deployment mode runs ephemeral, per-invocation serverless " +
      "functions — writes may not persist and concurrent instances can corrupt " +
      "this file. This app requires a single, persistent Node process (next start " +
      "behind a process manager, with data/ on a persisted, backed-up volume) — " +
      "see docs/launch-checklist.md §6. If this deployment is deliberately " +
      "persistent, set ACKNOWLEDGE_SERVERLESS_DEPLOYMENT=true to silence this warning."
  );
}

// Sleep quality and soreness moved from a 1-5 to a 1-10 scale. Legacy
// entries (no scale10 flag) double on read — 1,2,3,4,5 -> 2,4,6,8,10 — so
// every reader sees one consistent scale. Stored readinessScore values
// are untouched: they were computed on the scale in force at the time.
export function normalizeRecoveryScale(log: RecoveryLogRecord): RecoveryLogRecord {
  if (log.scale10) return log;
  return {
    ...log,
    sleepQuality: log.sleepQuality === null ? null : Math.min(10, log.sleepQuality * 2),
    soreness: log.soreness === null ? null : Math.min(10, log.soreness * 2),
    scale10: true,
  };
}

function normalizeDatabase(raw: string | null): Database {
  if (raw === null) {
    return {
      users: [],
      profiles: [],
      resetTokens: [],
      mobileHandoffTokens: [],
      follows: [],
      communityPrivacy: [],
      workoutComments: [],
      workoutLikes: [],
      commentReports: [],
      groups: [],
      groupMembers: [],
      challenges: [],
      gymPosts: [],
      gymComments: [],
      gymReports: [],
      emailChangeRequests: [],
      invites: [],
      programmes: [],
      trainingPrograms: [],
      workoutTemplates: [],
      gymProfiles: [],
      nutritionTargets: [],
      nutritionDayStatuses: [],
      foodEntries: [],
      customFoods: [],
      commonFoods: [],
      brandedFoods: [],
      foodModerationRequests: [],
      foodSubmissions: [],
      foodIdentificationOverrides: [],
      foodFavorites: [],
      savedMeals: [],
      trainingTemplates: [],
      workoutSessions: [],
      exercises: [],
      aiMessages: [],
      bodyWeightLogs: [],
      bodyFatLogs: [],
      classes: [],
      classSeries: [],
      classWorkouts: [],
      classWorkoutTemplates: [],
      classCategories: DEFAULT_CLASS_CATEGORIES,
      deletedCategoryLabels: {},
      bookings: [],
      noShows: [],
      attendanceWatchlist: [],
      coachNotes: [],
      staffMemberStars: [],
      staffActions: [],
      membershipCategories: [],
      membershipPackages: [],
      gyms: [],
      membershipBillingOptions: [],
      subscriptions: [],
      googlePlayPurchases: [],
      appStorePurchases: [],
      digitalEntitlements: [],
      iapEvents: [],
      iapNotifications: [],
      purchases: [],
      paymentEvents: [],
      emailEvents: [],
      emailSuppressions: [],
      emailSendLog: [],
      passLedger: [],
      pendingCancellationCredits: [],
      recoveryLogs: [],
      waterLogs: [],
      workplaceMembers: [],
      treatments: [],
      treatmentBookings: [],
      messages: [],
      notifications: [],
      waitlistEntries: [],
      jobRuns: [],
      aiRedirectEvents: [],
      revenueEvents: [],
      aiUsageLogs: [],
      aiReservations: [],
      aiTopUps: [],
      aiTopUpDraws: [],
      aiTrialSlots: [],
      financeLedgerEntries: [],
      cycleSettings: [],
      cyclePrivacyPreferences: [],
      pregnancyStatus: [],
      weeklyTrainingSchedules: [],
      pushSubscriptions: [],
      expoPushTokens: [],
      contactInquiries: [],
      emailSettings: { ...DEFAULT_TRANSACTIONAL_EMAIL_SETTINGS },
      financeSettings: { ...DEFAULT_FINANCE_SETTINGS },
      readinessAlertSettings: { ...DEFAULT_READINESS_ALERT_SETTINGS },
      bugReports: [],
      recipes: [],
      shoppingListItems: [],
      dishes: [],
      sharedRecipes: [],
      recipeReports: [],
      sharedLists: [],
      sharedListMembers: [],
      sharedListItems: [],
    };
  }

  const parsed = parseDatastoreText(raw, DB_PATH) as Partial<Database>;

  const mapped: Database = {
    users: (parsed.users ?? []).map((user) => ({
      ...user,
      // Migrate the legacy single elevated role to the top of the new
      // hierarchy so the existing account can manage staff. Members unchanged.
      role: user.role === "staff" ? "admin_manager" : user.role ?? "member",
    })),
    profiles: (parsed.profiles ?? []).map((p) => ({
      ...p,
      dateOfBirth: p.dateOfBirth ?? null,
      menopauseSupportEnabled: p.menopauseSupportEnabled ?? false,
      reminderTimingsMins: p.reminderTimingsMins ?? null,
      emailNotificationsEnabled: p.emailNotificationsEnabled ?? true,
      pushNotificationsEnabled: p.pushNotificationsEnabled ?? false,
      preferredUnits: p.preferredUnits ?? "metric",
      restTimerSeconds: p.restTimerSeconds ?? 90,
      programmeEnabled: p.programmeEnabled ?? false,
      drinkSettings: p.drinkSettings ?? null,
      drinkSettingsUpdatedAt: p.drinkSettingsUpdatedAt ?? null,
      // Dietary requirements — default to a safe, unrestricted baseline for
      // members created before these fields existed.
      dietaryPreference: p.dietaryPreference ?? "standard",
      allergies: p.allergies ?? [],
      intolerancesOrMedical: p.intolerancesOrMedical ?? [],
      dietaryNotes: p.dietaryNotes ?? null,
      dashboardTourCompleted: p.dashboardTourCompleted ?? false,
      activeGymProfileId: p.activeGymProfileId ?? null,
      emergencyContactName: p.emergencyContactName ?? null,
      emergencyContactPhone: p.emergencyContactPhone ?? null,
      emergencyContact2Name: p.emergencyContact2Name ?? null,
      emergencyContact2Phone: p.emergencyContact2Phone ?? null,
      pinnedExercises: p.pinnedExercises ?? null,
      pinnedProgressionExercises: p.pinnedProgressionExercises ?? null,
      heightCm: p.heightCm ?? null,
      bodyFatPct: p.bodyFatPct ?? null,
      goalWeightKg: p.goalWeightKg ?? null,
      goalBodyFatPct: p.goalBodyFatPct ?? null,
      goalTargetDate: p.goalTargetDate ?? null,
      trainingDaysPerWeek: p.trainingDaysPerWeek ?? null,
      goalPacePctPerWeek: p.goalPacePctPerWeek ?? null,
      calorieDistribution: p.calorieDistribution ?? null,
      activityLevel: p.activityLevel ?? null,
      tabChoice: p.tabChoice ?? null,
      menopauseStage: p.menopauseStage ?? null,
      menopauseShareWithCoach: p.menopauseShareWithCoach ?? false,
      aiPausedAt: p.aiPausedAt ?? null,
      secondaryGoal: p.secondaryGoal ?? null,
      country: p.country ?? null,
    })),
    resetTokens: parsed.resetTokens ?? [],
    mobileHandoffTokens: parsed.mobileHandoffTokens ?? [],
    follows: parsed.follows ?? [],
    communityPrivacy: parsed.communityPrivacy ?? [],
    workoutComments: parsed.workoutComments ?? [],
    workoutLikes: parsed.workoutLikes ?? [],
    commentReports: parsed.commentReports ?? [],
    groups: parsed.groups ?? [],
    groupMembers: parsed.groupMembers ?? [],
    challenges: parsed.challenges ?? [],
    gymPosts: parsed.gymPosts ?? [],
    gymComments: parsed.gymComments ?? [],
    gymReports: parsed.gymReports ?? [],
    emailChangeRequests: parsed.emailChangeRequests ?? [],
    invites: parsed.invites ?? [],
    programmes: parsed.programmes ?? [],
    trainingPrograms: parsed.trainingPrograms ?? [],
    workoutTemplates: parsed.workoutTemplates ?? [],
    gymProfiles: (parsed.gymProfiles ?? []).map((p) => ({ ...p, presetSlug: p.presetSlug ?? null })),
    // Every pre-existing record was an explicit staff-set target — default
    // to "manual" on read so its calories/macros keep meaning what they
    // always meant (see NutritionTargetRecord for the mode contract).
    nutritionTargets: (parsed.nutritionTargets ?? []).map((t) => ({ ...t, mode: t.mode ?? "manual" })),
    nutritionDayStatuses: parsed.nutritionDayStatuses ?? [],
    foodEntries: parsed.foodEntries ?? [],
    customFoods: parsed.customFoods ?? [],
    commonFoods: parsed.commonFoods ?? [],
    brandedFoods: parsed.brandedFoods ?? [],
    foodModerationRequests: parsed.foodModerationRequests ?? [],
    foodSubmissions: parsed.foodSubmissions ?? [],
    foodIdentificationOverrides: parsed.foodIdentificationOverrides ?? [],
    foodFavorites: parsed.foodFavorites ?? [],
    savedMeals: parsed.savedMeals ?? [],
    trainingTemplates: parsed.trainingTemplates ?? [],
    workoutSessions: (parsed.workoutSessions ?? []).map((s) => ({
      ...s,
      exercises: s.exercises ?? [],
      runs: s.runs ?? [],
    })),
    exercises: parsed.exercises ?? [],
    aiMessages: parsed.aiMessages ?? [],
    bodyWeightLogs: parsed.bodyWeightLogs ?? [],
    bodyFatLogs: parsed.bodyFatLogs ?? [],
    classes: (parsed.classes ?? []).map((c) => ({ ...c, category: c.category ?? "general", gymId: c.gymId ?? null, imageUrl: c.imageUrl ?? null, imageAlt: c.imageAlt ?? null })),
    classSeries: (parsed.classSeries ?? []).map((s) => ({ ...s, gymId: s.gymId ?? null })),
    classWorkouts: parsed.classWorkouts ?? [],
    classWorkoutTemplates: (parsed.classWorkoutTemplates ?? []).map((t) => ({
      ...t,
      exercises: (t.exercises ?? []).map((e) => ({
        ...e,
        supersetGroup: e.supersetGroup ?? null,
        perSide: e.perSide ?? false,
        repsRight: e.repsRight ?? null,
        repsLeft: e.repsLeft ?? null,
      })),
    })),
    // Seed built-in categories if the DB predates this field.
    // One-way migration: rows with isActive === false (previously archived) are
    // treated as deleted so they no longer appear in selection UIs.
    classCategories: (parsed.classCategories ?? DEFAULT_CLASS_CATEGORIES)
      .filter((c) => (c as { isActive?: boolean }).isActive !== false)
      .map((c) => ({ ...c, gymId: c.gymId ?? null })),
    deletedCategoryLabels: parsed.deletedCategoryLabels ?? {},
    bookings: (parsed.bookings ?? []).map((b) => ({
      ...b,
      noShowProcessedAt: b.noShowProcessedAt ?? null,
    })),
    noShows: parsed.noShows ?? [],
    attendanceWatchlist: parsed.attendanceWatchlist ?? [],
    coachNotes: parsed.coachNotes ?? [],
    staffMemberStars: parsed.staffMemberStars ?? [],
    staffActions: parsed.staffActions ?? [],
    membershipCategories: (parsed.membershipCategories ?? []).map((c) => ({
      ...c,
      gymId: c.gymId ?? null,
    })),
    gyms: parsed.gyms ?? [],
    membershipPackages: (parsed.membershipPackages ?? []).map((pkg) => ({
      ...pkg,
      eligibleClassTypes: pkg.eligibleClassTypes ?? [],
      imageUrl: pkg.imageUrl ?? null,
      imageAlt: pkg.imageAlt ?? null,
      deliveryChannel: pkg.deliveryChannel ?? "in_person",
      billingChannel: pkg.billingChannel ?? "stripe_web",
      accessType: pkg.accessType ?? (pkg.packageType === "top_up" ? "add_on" : pkg.packageType === "pass" ? "pass" : "membership"),
    })),
    membershipBillingOptions: (parsed.membershipBillingOptions ?? []).map((o) => ({
      ...o,
      currency: o.currency ?? "eur",
      googlePlaySubscriptionId: o.googlePlaySubscriptionId ?? null,
      googlePlayBasePlanId: o.googlePlayBasePlanId ?? null,
      appStoreProductId: o.appStoreProductId ?? null,
    })),
    subscriptions: (parsed.subscriptions ?? []).map((s) => ({
      ...s,
      providerSetupOrderId: s.providerSetupOrderId ?? null,
      sessionsUsedThisPeriod: s.sessionsUsedThisPeriod ?? 0,
      extraSessionGrants: s.extraSessionGrants ?? [],
      periodLapsedNotifiedAt: s.periodLapsedNotifiedAt ?? null,
    })),
    googlePlayPurchases: parsed.googlePlayPurchases ?? [],
    appStorePurchases: parsed.appStorePurchases ?? [],
    digitalEntitlements: parsed.digitalEntitlements ?? [],
    iapEvents: parsed.iapEvents ?? [],
    iapNotifications: parsed.iapNotifications ?? [],
    purchases: (parsed.purchases ?? []).map((p) => ({
      ...p,
      providerPaymentRef: p.providerPaymentRef ?? null,
    })),
    paymentEvents: parsed.paymentEvents ?? [],
    emailEvents: parsed.emailEvents ?? [],
    emailSuppressions: parsed.emailSuppressions ?? [],
    emailSendLog: parsed.emailSendLog ?? [],
    passLedger: (parsed.passLedger ?? []).map((e) => ({
      ...e,
      bookingId: e.bookingId ?? null,
    })),
    pendingCancellationCredits: parsed.pendingCancellationCredits ?? [],
    recoveryLogs: (parsed.recoveryLogs ?? []).map(normalizeRecoveryScale),
    waterLogs: parsed.waterLogs ?? [],
    workplaceMembers: parsed.workplaceMembers ?? [],
    treatments: parsed.treatments ?? [],
    treatmentBookings: parsed.treatmentBookings ?? [],
    messages: (parsed.messages ?? []).map((m) => ({ ...m, readAt: m.readAt ?? null })),
    notifications: (parsed.notifications ?? []).map((n) => ({
      ...n,
      readAt: n.readAt ?? null,
      linkHref: n.linkHref ?? null,
      dedupeKey: n.dedupeKey ?? null,
    })),
    waitlistEntries: (parsed.waitlistEntries ?? []).map((e) => ({
      ...e,
      offerState: e.offerState ?? "queued",
      offerExpiresAt: e.offerExpiresAt ?? null,
      warningNotifiedAt: e.warningNotifiedAt ?? null,
      resolvedAt: e.resolvedAt ?? null,
    })),
    jobRuns: parsed.jobRuns ?? [],
    aiRedirectEvents: parsed.aiRedirectEvents ?? [],
    revenueEvents: parsed.revenueEvents ?? [],
    aiUsageLogs: parsed.aiUsageLogs ?? [],
    aiReservations: parsed.aiReservations ?? [],
    aiTopUps: parsed.aiTopUps ?? [],
    aiTopUpDraws: parsed.aiTopUpDraws ?? [],
    aiTrialSlots: parsed.aiTrialSlots ?? [],
    financeLedgerEntries: parsed.financeLedgerEntries ?? [],
    cycleSettings: parsed.cycleSettings ?? [],
    cyclePrivacyPreferences: parsed.cyclePrivacyPreferences ?? [],
    pregnancyStatus: parsed.pregnancyStatus ?? [],
    weeklyTrainingSchedules: parsed.weeklyTrainingSchedules ?? [],
    pushSubscriptions: (parsed.pushSubscriptions ?? []).map((s) => ({
      ...s,
      userAgent: s.userAgent ?? null,
    })),
    expoPushTokens: parsed.expoPushTokens ?? [],
    contactInquiries: parsed.contactInquiries ?? [],
    // Merge over defaults so any missing (or future) key stays ON.
    emailSettings: { ...DEFAULT_TRANSACTIONAL_EMAIL_SETTINGS, ...(parsed.emailSettings ?? {}) },
    financeSettings: { ...DEFAULT_FINANCE_SETTINGS, ...(parsed.financeSettings ?? {}) },
    readinessAlertSettings: { ...DEFAULT_READINESS_ALERT_SETTINGS, ...(parsed.readinessAlertSettings ?? {}) },
    bugReports: parsed.bugReports ?? [],
    campaigns: parsed.campaigns,
    socialPlanner: parsed.socialPlanner,
    socialUpdates: parsed.socialUpdates,
    recipes: parsed.recipes ?? [],
    shoppingListItems: parsed.shoppingListItems ?? [],
    dishes: parsed.dishes ?? [],
    sharedRecipes: parsed.sharedRecipes ?? [],
    recipeReports: parsed.recipeReports ?? [],
    sharedLists: parsed.sharedLists ?? [],
    sharedListMembers: parsed.sharedListMembers ?? [],
    sharedListItems: parsed.sharedListItems ?? [],
  };

  // The normaliser rebuilds the object from the keys this version knows. Any other top-level key in the file (written by a NEWER version of the app,
  // or kept by an older one) must survive a rewrite, or rolling the code back would silently delete that data on the next save.
  const extras: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(parsed)) if (!(key in mapped)) extras[key] = value;
  unknownTopLevelKeys.set(mapped, extras);
  return mapped;
}

// ── Persistence boundary (the only code that touches db.json) ─────────────────────────────────────────────────────────────────────────────────
// readDb takes the cross-process datastore lock for the current synchronous turn (see lib/datastore/core.js) and returns the LATEST file contents.
// writeDb commits one snapshot, atomically, and only if that snapshot was read in this same turn and the file has not changed underneath it.
// Neither function is exported: every application read and write of db.json goes through these two, and nothing else in app/ or lib/ opens the file.
const snapshotEpochs = new WeakMap<object, number>();
const unknownTopLevelKeys = new WeakMap<object, Record<string, unknown>>();

// In production a missing datastore is an error unless a brand-new install is explicitly declared. Everywhere else (dev, tests) it starts empty.
function mayStartNewDatastore(): boolean {
  return process.env.NODE_ENV !== "production" || process.env.SANDC_ALLOW_NEW_DATASTORE === "1";
}

function readDb(): Database {
  const { text, epoch } = readInTurn(DB_PATH, { allowNew: mayStartNewDatastore() });
  const db = normalizeDatabase(text);
  snapshotEpochs.set(db, epoch);
  return db;
}

// Read-only lookups (every exported function that never calls writeDb) share one parsed copy of the file, re-parsed only when the file on
// disk changes (its identity: device, inode, birth time, size, modification time). The lock and the identity check still run on every read,
// so another process's write is picked up on the very next lookup. Without this, every lookup re-read and re-parsed the whole file, and an
// admin page making hundreds of lookups did so hundreds of times. Writers keep calling readDb() for their own fresh copy, so nothing they
// change touches the shared one until it is committed. The shared copy must never be changed in place: under test it is deep-frozen, so any
// code that tries fails loudly there.
let sharedSnapshot: { identity: string; db: Database } | null = null;
const FREEZE_SHARED = process.env.NODE_ENV === "test";

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}

function readDbShared(): Database {
  const known = sharedSnapshot?.identity;
  const { text, epoch, identity, unchanged } = readInTurn(DB_PATH, { allowNew: mayStartNewDatastore() }, known);
  if (unchanged && sharedSnapshot) {
    snapshotEpochs.set(sharedSnapshot.db, epoch);
    return sharedSnapshot.db;
  }
  const db = normalizeDatabase(text);
  snapshotEpochs.set(db, epoch);
  sharedSnapshot = identity === "absent" ? null : { identity, db: FREEZE_SHARED ? deepFreeze(db) : db };
  return db;
}

function writeDb(db: Database) {
  const epoch = snapshotEpochs.get(db);
  if (epoch === undefined) {
    throw new DatastoreError("STALE_SNAPSHOT", "writeDb was given a datastore object that did not come from readDb.");
  }
  const extras = unknownTopLevelKeys.get(db) ?? {};
  // Whatever happens, the shared copy is no longer trusted: the next read-only lookup re-reads the file.
  sharedSnapshot = null;
  writeInTurn(DB_PATH, JSON.stringify({ ...db, ...extras }, null, 2), epoch);
}

// ─── Transactional email toggles (staff-controlled, optional emails only) ──────

export function getTransactionalEmailSettings(): TransactionalEmailSettings {
  return readDbShared().emailSettings;
}

export function saveTransactionalEmailSettings(settings: TransactionalEmailSettings): void {
  const db = readDb();
  db.emailSettings = settings;
  writeDb(db);
}

// True unless a staff member has explicitly switched this optional email off.
export function isTransactionalEmailEnabled(type: TransactionalEmailType): boolean {
  return readDbShared().emailSettings[type] !== false;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function findUserByEmail(email: string): StoredUser | undefined {
  const db = readDbShared();
  return db.users.find((user) => user.email.toLowerCase() === email.toLowerCase());
}

export function findUserById(id: string): StoredUser | undefined {
  const db = readDbShared();
  return db.users.find((user) => user.id === id);
}

// Any elevated (staff) user — coach, admin, or admin_manager.
export function findStaffUsers(): StoredUser[] {
  const db = readDbShared();
  return db.users.filter((user) => isStaffRole(user.role));
}

// Used as the attributed sender for system-generated messages that aren't
// tied to a specific coach (e.g. a lapsed-membership notice from a job).
export function findAnyStaffUser(): StoredUser | undefined {
  const db = readDbShared();
  return db.users.find((user) => isStaffRole(user.role));
}

export function findMembers(): StoredUser[] {
  const db = readDbShared();
  return db.users.filter((user) => user.role === "member");
}

// Members list + AI-usage-tracking pool: role === "member" plus every staff
// account (coach/admin/admin_manager) — so a coach's own AI usage (e.g.
// staff_member_summary/staff_draft_reply, see lib/ai.ts) is visible from the
// same place a member's is. Distinct from findMembers() (member-only), which
// many other call sites (attendance, messages, tier-wall logic) must keep
// using unchanged — do not fold this into findMembers() or touch its
// existing callers.
export function findMembersAndStaff(): StoredUser[] {
  const db = readDbShared();
  return db.users.filter((user) => user.role === "member" || isStaffRole(user.role));
}

// Every member (always eligible) plus any staff user who has explicitly
// opted into Community via CommunityPrivacyRecord.communityOptIn — the
// candidate pool for every Community surface (search, suggested-members,
// leaderboard, follow targets), in place of findMembers() specifically
// within lib/api/mobile/community/**.
export function findCommunityEligibleUsers(): StoredUser[] {
  const db = readDbShared();
  const optedInStaffIds = new Set(
    db.communityPrivacy.filter((p) => p.communityOptIn === true).map((p) => p.userId)
  );
  return db.users.filter((user) => user.role === "member" || optedInStaffIds.has(user.id));
}

// Whether this specific user can be a NEW follow/community target — a
// member always can; a staff user only if they've opted in.
export function isCommunityEligible(user: StoredUser): boolean {
  if (user.role === "member") return true;
  return findCommunityPrivacyByUserId(user.id)?.communityOptIn === true;
}

// How many users currently hold a given role.
export function countUsersByRole(role: UserRole): number {
  return readDbShared().users.filter((user) => user.role === role).length;
}

// How many NON-archived users hold a given role — the guard behind "can't
// remove/demote the last admin_manager" (an archived one can't sign in, so it
// doesn't count as coverage).
export function countActiveUsersByRole(role: UserRole): number {
  return readDbShared().users.filter((user) => user.role === role && !user.archivedAt).length;
}

export function createUser(email: string, passwordHash: string): StoredUser {
  return createUserWithRole(email, passwordHash, "member");
}

// Creates a user with an explicit role (elevated staff or member). Callers are
// responsible for authorization + validation.
export function createUserWithRole(
  email: string,
  passwordHash: string,
  role: UserRole,
  gymId: string | null = null
): StoredUser {
  const db = readDb();
  const now = new Date().toISOString();

  const user: StoredUser = {
    id: randomUUID(),
    email,
    passwordHash,
    role,
    archivedAt: null,
    gymId,
    createdAt: now,
    updatedAt: now,
  };

  db.users.push(user);
  writeDb(db);

  return user;
}

// Changes a user's role. Returns false if the user doesn't exist. Authorization
// and last-admin_manager safety live in the route, not here.
export function updateUserRole(userId: string, role: UserRole): boolean {
  const db = readDb();
  const user = db.users.find((u) => u.id === userId);
  if (!user) return false;
  user.role = role;
  user.updatedAt = new Date().toISOString();
  writeDb(db);
  return true;
}

// Whether a staff account may see members' health details (see UserRecord.hideMemberHealth).
export function setUserHideMemberHealth(userId: string, hide: boolean): boolean {
  const db = readDb();
  const user = db.users.find((u) => u.id === userId);
  if (!user) return false;
  user.hideMemberHealth = hide;
  user.updatedAt = new Date().toISOString();
  writeDb(db);
  return true;
}

// Soft-deactivation toggle. Archived accounts can't sign in; nothing else is
// touched so bookings, purchases and the pass ledger stay intact.
export function setUserArchived(userId: string, archived: boolean): boolean {
  const db = readDb();
  const user = db.users.find((u) => u.id === userId);
  if (!user) return false;

  user.archivedAt = archived ? new Date().toISOString() : null;
  user.updatedAt = new Date().toISOString();
  writeDb(db);
  return true;
}

// Only ever called once, right after app/api/gyms/signup creates both the
// new GymRecord and its owner's user account — the two can't be created
// with the final cross-reference already in place (each needs the other's
// freshly-generated id), so the owner's gymId is stamped on afterward.
export function setUserGymId(userId: string, gymId: string | null): boolean {
  const db = readDb();
  const user = db.users.find((u) => u.id === userId);
  if (!user) return false;

  user.gymId = gymId;
  user.updatedAt = new Date().toISOString();
  writeDb(db);
  return true;
}

// Member-owned collections keyed by the member's user id. Kept as one list so
// hard-delete (below) and the delete-members/delete-non-staff scripts stay in
// sync about what "owned by a member" means — mirrored (scripts can't import
// TS) in scripts/delete-members.mjs and scripts/delete-non-staff.mjs; update
// all three together. This list previously missed several collections added
// after it was first written (food/nutrition data especially) — a member's
// "permanent" deletion silently left their food diary behind. If you add a
// new `{ userId, ... }` collection to the DB schema, add it here too.
const MEMBER_OWNED_COLLECTIONS = [
  "profiles", "resetTokens", "mobileHandoffTokens", "communityPrivacy", "workoutComments", "workoutLikes",
  "emailChangeRequests", "programmes", "trainingPrograms", "gymProfiles",
  "workoutSessions", "aiMessages", "bodyWeightLogs", "bodyFatLogs", "bookings", "noShows",
  "attendanceWatchlist", "subscriptions", "recoveryLogs", "waterLogs", "waitlistEntries",
  "cycleSettings", "cyclePrivacyPreferences", "pregnancyStatus", "pushSubscriptions", "expoPushTokens", "notifications",
  "purchases", "passLedger", "pendingCancellationCredits", "coachNotes", "staffMemberStars", "weeklyTrainingSchedules",
  "nutritionTargets", "nutritionDayStatuses", "foodEntries", "foodIdentificationOverrides", "foodSubmissions",
  "recipes", "shoppingListItems", "foodFavorites", "savedMeals", "trainingTemplates", "dishes",
  // Bug reports carry free text and screenshots the member wrote, so they go with the account.
  "bugReports",
  // Derived access state: removed with the account. The store purchase records below are what keep a token owned.
  "digitalEntitlements",
  "aiReservations",
  "aiTrialSlots",
  // Locked workplace sign-up details. A listed leaver is first re-keyed without the account (see deleteUserAndOwnedRecords).
  "workplaceMembers",
  // googlePlayPurchases and appStorePurchases are deliberately NOT here: purchase records are anonymised, never deleted (see deleteUserAndOwnedRecords).
] as const;

// The protected-entitlement test used by hard deletion. Looks at BOTH the member's purchase records and their subscription row,
// because either can show a paid Play subscription that is still running. Returns a short status word, or null.
function findProtectedPlayEntitlementInDb(db: Database, userId: string, nowMs: number = Date.now()): string | null {
  for (const p of db.googlePlayPurchases) {
    if (p.userId !== userId || p.revokedAt) continue;
    if (p.status === "active" || p.status === "in_grace_period" || p.status === "paused") return p.status;
    // Cancelled in Google Play but still inside the paid period: access (and Google's billing record) continue to the expiry.
    if (p.status === "canceled" && p.expiryTimeMillis !== null && p.expiryTimeMillis > nowMs) return "canceled_until_expiry";
  }
  // An App Store subscription that is still paid for, auto-renewing or cancelled-until-expiry, or in a retry state.
  for (const p of db.appStorePurchases) {
    if (p.userId !== userId || p.revokedAt) continue;
    if (p.status === "in_grace_period" || p.status === "billing_retry") return p.status;
    if (p.status === "active") {
      if (p.autoRenewing) return "active";
      if (p.expiresDateMillis !== null && p.expiresDateMillis > nowMs) return "canceled_until_expiry";
    }
  }
  const sub = db.subscriptions.find((s) => s.userId === userId);
  if (sub?.provider === "google_play" && (sub.status === "active" || sub.status === "past_due" || sub.status === "paused")) {
    const lapsed = sub.status === "active" && sub.currentPeriodEnd !== null && new Date(sub.currentPeriodEnd).getTime() < nowMs;
    if (!lapsed) return sub.status;
  }
  return null;
}

export function findProtectedPlayEntitlementForUser(userId: string, nowMs: number = Date.now()): string | null {
  return findProtectedPlayEntitlementInDb(readDbShared(), userId, nowMs);
}

// PERMANENT, irreversible deletion of a user and every record they own. This is
// the hard delete behind archived-member cleanup — it removes the member's
// subscription row (and pass ledger, purchases, etc.), which is what frees a
// membership package/billing option to be deleted. Authorization + the
// "archived member only" rule live in the route, not here. Returns per-table
// counts of what was removed. Staff-owned/global data (classes, exercises,
// the shared common/branded food catalog, categories, payment events) is
// untouched — the member's own custom foods are removed separately below
// since they're keyed by `ownerUserId`, not `userId`.
//
// REFUSED (throws MemberDeletionRefused, changes nothing) while the member holds a protected Google Play entitlement: see
// lib/member-deletion-guard.ts. Once it has ended, their Google Play purchase records are ANONYMISED instead of deleted, so
// the token stays owned and history is preserved without naming the member. Stripe and Revolut subscriptions are not covered by
// this guard (owner decision 6 is still open).
export function deleteUserAndOwnedRecords(userId: string): Record<string, number> {
  const db = readDb();
  const summary: Record<string, number> = {};

  const protectedEntitlement = findProtectedPlayEntitlementInDb(db, userId);
  if (protectedEntitlement) throw new MemberDeletionRefused(protectedEntitlement);

  // Photos on this member's dishes and shared recipes are files beside the datastore: remove them with the account.
  for (const id of [...db.dishes.filter((d) => d.userId === userId).map((d) => d.id), ...db.sharedRecipes.filter((r) => r.authorId === userId).map((r) => r.id)]) {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) continue;
    for (const ext of ["png", "jpg", "webp"]) fs.rmSync(path.join(DATA_DIR, "recipe-photos", `${id}.${ext}`), { force: true });
  }

  const anonymisedAt = new Date().toISOString();
  const owner = deletedOwnerId(userId);
  let anonymised = 0;
  db.googlePlayPurchases = db.googlePlayPurchases.map((p) => {
    if (p.userId !== userId) return p;
    anonymised++;
    return { ...p, userId: owner, anonymizedAt: anonymisedAt, updatedAt: anonymisedAt };
  });
  if (anonymised > 0) summary.googlePlayPurchasesAnonymised = anonymised;

  let appStoreAnonymised = 0;
  db.appStorePurchases = db.appStorePurchases.map((p) => {
    if (p.userId !== userId) return p;
    appStoreAnonymised++;
    return { ...p, userId: owner, anonymizedAt: anonymisedAt, updatedAt: anonymisedAt };
  });
  if (appStoreAnonymised > 0) summary.appStorePurchasesAnonymised = appStoreAnonymised;

  // A workplace gym has to remove a leaver's door access. If this person is on its starter list and it has not been told they left, a name,
  // their answers and the dates are kept under an id that no longer points at the account, until the gym has been told (lib/workplace.ts).
  const workplace = db.workplaceMembers.find((w) => w.userId === userId);
  if (workplace?.startDate && !workplace.leftReportedAt) {
    workplace.userId = owner;
    workplace.removedName = db.profiles.find((p) => p.userId === userId)?.fullName || db.users.find((u) => u.id === userId)?.email || "Deleted account";
    workplace.leftDate = workplace.leftDate ?? anonymisedAt.slice(0, 10);
    workplace.changes = [];
    workplace.induction = null;
    workplace.chargeOn = null;
    summary.workplaceLeaversKept = 1;
  }

  // Treatment appointments: a paid one is a money record, so it is kept under an id that no longer points at the account (and one still to come is
  // cancelled; any refund already owed is still made). Unpaid ones go with the account.
  const treatmentsBefore = db.treatmentBookings.length;
  db.treatmentBookings = db.treatmentBookings.filter((b) => b.userId !== userId || !!b.paidAt);
  for (const b of db.treatmentBookings) {
    if (b.userId !== userId) continue;
    b.userId = owner;
    if (b.status !== "cancelled" && b.date >= anonymisedAt.slice(0, 10)) Object.assign(b, { status: "cancelled", cancelledAt: anonymisedAt, cancelledBy: "system" });
    summary.treatmentBookingsKept = (summary.treatmentBookingsKept ?? 0) + 1;
  }
  if (db.treatmentBookings.length < treatmentsBefore) summary.treatmentBookings = treatmentsBefore - db.treatmentBookings.length;

  const before = db.users.length;
  db.users = db.users.filter((u) => u.id !== userId);
  summary.users = before - db.users.length;

  for (const key of MEMBER_OWNED_COLLECTIONS) {
    const arr = db[key] as { userId: string }[];
    const n = arr.filter((r) => r.userId === userId).length;
    if (n > 0) {
      (db[key] as { userId: string }[]) = arr.filter((r) => r.userId !== userId);
      summary[key] = n;
    }
  }

  // Custom foods use `ownerUserId`, not `userId` (see FoodRecord) — every
  // entry in this array belongs to exactly one member, unlike the shared
  // commonFoods/brandedFoods arrays, which have no owner and are untouched.
  const foodsBefore = db.customFoods.length;
  db.customFoods = db.customFoods.filter((f) => f.ownerUserId !== userId);
  const foodsRemoved = foodsBefore - db.customFoods.length;
  if (foodsRemoved > 0) summary.customFoods = foodsRemoved;

  // Message threads are keyed by the member (memberId); this removes the whole
  // conversation, including any staff replies within it.
  const msgBefore = db.messages.length;
  db.messages = db.messages.filter((m) => m.memberId !== userId);
  const msgRemoved = msgBefore - db.messages.length;
  if (msgRemoved > 0) summary.messages = msgRemoved;

  // Follows use followerId/followingId, not userId — this member's own
  // "who I follow" AND anyone else's "I follow this member" rows both need
  // to go, so the generic userId-keyed loop above can't handle it.
  const followsBefore = db.follows.length;
  db.follows = db.follows.filter((f) => f.followerId !== userId && f.followingId !== userId);
  const followsRemoved = followsBefore - db.follows.length;
  if (followsRemoved > 0) summary.follows = followsRemoved;

  // Comment reports use reporterId, not userId, for the same reason.
  const reportsBefore = db.commentReports.length;
  db.commentReports = db.commentReports.filter((r) => r.reporterId !== userId);
  const reportsRemoved = reportsBefore - db.commentReports.length;
  if (reportsRemoved > 0) summary.commentReports = reportsRemoved;

  // Groups: a deleted member leaves every group, and a group they organised is deleted with them (its other members' rows go too).
  const organised = db.groups.filter((g) => g.organiserId === userId).map((g) => g.id);
  const groupRowsBefore = db.groups.length + db.groupMembers.length;
  db.groups = db.groups.filter((g) => g.organiserId !== userId);
  db.groupMembers = db.groupMembers.filter((m) => m.userId !== userId && !organised.includes(m.groupId));
  const groupRowsRemoved = groupRowsBefore - (db.groups.length + db.groupMembers.length);
  if (groupRowsRemoved > 0) summary.groups = groupRowsRemoved;

  // Recipes this member shared (and reports about them or by them), and their place on shared shopping lists. A list they own goes with them, with its members and items.
  const sharedRecipesBefore = db.sharedRecipes.length;
  const myRecipeIds = db.sharedRecipes.filter((r) => r.authorId === userId).map((r) => r.id);
  db.sharedRecipes = db.sharedRecipes.filter((r) => r.authorId !== userId);
  db.recipeReports = db.recipeReports.filter((r) => r.reporterId !== userId && !myRecipeIds.includes(r.recipeId));
  if (db.sharedRecipes.length < sharedRecipesBefore) summary.sharedRecipes = sharedRecipesBefore - db.sharedRecipes.length;
  const ownedLists = db.sharedLists.filter((l) => l.ownerId === userId).map((l) => l.id);
  db.sharedLists = db.sharedLists.filter((l) => l.ownerId !== userId);
  db.sharedListMembers = db.sharedListMembers.filter((m) => m.userId !== userId && !ownedLists.includes(m.listId));
  db.sharedListItems = db.sharedListItems.filter((i) => !ownedLists.includes(i.listId));
  if (ownedLists.length > 0) summary.sharedLists = ownedLists.length;

  // A deleted organiser's groups take their challenges with them.
  const challengesBefore = db.challenges.length;
  db.challenges = db.challenges.filter((c) => !(c.scopeType === "group" && organised.includes(c.scopeId)));
  const challengesRemoved = challengesBefore - db.challenges.length;
  if (challengesRemoved > 0) summary.challenges = challengesRemoved;

  // Gym community: the member's own posts (with every comment on them), comments and reports go with the account.
  const ownPostIds = db.gymPosts.filter((p) => p.authorId === userId).map((p) => p.id);
  const gymRowsBefore = db.gymPosts.length + db.gymComments.length + db.gymReports.length;
  db.gymPosts = db.gymPosts.filter((p) => p.authorId !== userId);
  db.gymComments = db.gymComments.filter((c) => c.authorId !== userId && !ownPostIds.includes(c.postId));
  db.gymReports = db.gymReports.filter((r) => r.reporterId !== userId);
  const gymRowsRemoved = gymRowsBefore - (db.gymPosts.length + db.gymComments.length + db.gymReports.length);
  if (gymRowsRemoved > 0) summary.gymCommunity = gymRowsRemoved;

  writeDb(db);
  return summary;
}

export function updateUserPassword(userId: string, passwordHash: string) {
  const db = readDb();
  const user = db.users.find((u) => u.id === userId);
  if (!user) return;

  user.passwordHash = passwordHash;
  user.updatedAt = new Date().toISOString();
  writeDb(db);
}

export function updateUserEmail(userId: string, email: string): boolean {
  const db = readDb();
  const user = db.users.find((u) => u.id === userId);
  if (!user) return false;

  const emailTaken = db.users.some(
    (u) => u.id !== userId && u.email.toLowerCase() === email.toLowerCase()
  );
  if (emailTaken) return false;

  user.email = email;
  user.updatedAt = new Date().toISOString();
  writeDb(db);
  return true;
}

export function findProfileByUserId(userId: string): ProfileRecord | undefined {
  const db = readDbShared();
  return db.profiles.find((profile) => profile.userId === userId);
}

export function saveProfile(profile: ProfileRecord) {
  const db = readDb();
  const index = db.profiles.findIndex((p) => p.userId === profile.userId);

  if (index === -1) {
    db.profiles.push(profile);
  } else {
    db.profiles[index] = profile;
  }

  writeDb(db);
}

export function findProgrammeByUserId(userId: string): ProgrammeRecord | undefined {
  const db = readDbShared();
  return db.programmes.find((programme) => programme.userId === userId);
}

export function saveProgramme(programme: ProgrammeRecord) {
  const db = readDb();
  const index = db.programmes.findIndex((p) => p.userId === programme.userId);

  if (index === -1) {
    db.programmes.push(programme);
  } else {
    db.programmes[index] = programme;
  }

  writeDb(db);
}

export function findTrainingProgramById(id: string): TrainingProgramRecord | undefined {
  return readDbShared().trainingPrograms.find((p) => p.id === id);
}

export function findTrainingProgramsByUserId(userId: string): TrainingProgramRecord[] {
  return readDbShared()
    .trainingPrograms.filter((p) => p.userId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function findActiveTrainingProgramByUserId(userId: string): TrainingProgramRecord | undefined {
  return readDbShared().trainingPrograms.find((p) => p.userId === userId && p.status === "active");
}

// Used only by GET /api/mobile/programs (the "my programme" lookup) so a
// paused programme still surfaces to the member as a resumable card instead
// of silently vanishing like an archived one. Every other call site that
// means "the one truly in progress" (advance, apply-adjustment, the
// sync-weekly-schedule guard) keeps using the strict active-only lookup
// above, unchanged.
export function findActiveOrPausedTrainingProgramByUserId(userId: string): TrainingProgramRecord | undefined {
  return readDbShared().trainingPrograms.find((p) => p.userId === userId && (p.status === "active" || p.status === "paused"));
}

export function findAllTrainingPrograms(): TrainingProgramRecord[] {
  return [...readDbShared().trainingPrograms].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function saveTrainingProgram(program: TrainingProgramRecord): void {
  const db = readDb();
  const index = db.trainingPrograms.findIndex((p) => p.id === program.id);
  if (index === -1) db.trainingPrograms.push(program);
  else db.trainingPrograms[index] = program;
  writeDb(db);
}

/** Changes one programme inside a single datastore turn, from its CURRENT state (see updateSubscription). `change` returns the whole new record or null to leave it. */
export function updateTrainingProgram(
  id: string,
  change: (current: TrainingProgramRecord) => TrainingProgramRecord | null
): TrainingProgramRecord | undefined {
  const db = readDb();
  const index = db.trainingPrograms.findIndex((p) => p.id === id);
  if (index === -1) return undefined;
  const next = change(db.trainingPrograms[index]);
  if (!next) return db.trainingPrograms[index];
  db.trainingPrograms[index] = next;
  writeDb(db);
  return next;
}

/** Saves a programme only if it has not changed since the caller read it (compared by updatedAt). Returns false, writing nothing, if it changed meanwhile. */
export function saveTrainingProgramIfUnchanged(program: TrainingProgramRecord, expectedUpdatedAt: string): boolean {
  const db = readDb();
  const index = db.trainingPrograms.findIndex((p) => p.id === program.id);
  if (index === -1 || db.trainingPrograms[index].updatedAt !== expectedUpdatedAt) return false;
  db.trainingPrograms[index] = program;
  writeDb(db);
  return true;
}

export function deleteTrainingProgram(id: string): void {
  const db = readDb();
  db.trainingPrograms = db.trainingPrograms.filter((p) => p.id !== id);
  writeDb(db);
}

export function findWorkoutTemplateById(id: string): WorkoutTemplateRecord | undefined {
  return readDbShared().workoutTemplates.find((t) => t.id === id);
}

export function findWorkoutTemplatesByUserId(userId: string): WorkoutTemplateRecord[] {
  return readDbShared()
    .workoutTemplates.filter((t) => t.userId === userId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function saveWorkoutTemplate(template: WorkoutTemplateRecord): void {
  const db = readDb();
  const index = db.workoutTemplates.findIndex((t) => t.id === template.id);
  if (index === -1) db.workoutTemplates.push(template);
  else db.workoutTemplates[index] = template;
  writeDb(db);
}

export function deleteWorkoutTemplate(id: string): void {
  const db = readDb();
  db.workoutTemplates = db.workoutTemplates.filter((t) => t.id !== id);
  writeDb(db);
}

// ── Saved recipes ────────────────────────────────────────────────────────

export function findRecipeById(id: string): RecipeRecord | undefined {
  return readDbShared().recipes.find((r) => r.id === id);
}

export function findRecipesByUserId(userId: string): RecipeRecord[] {
  return readDbShared()
    .recipes.filter((r) => r.userId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function saveRecipe(recipe: RecipeRecord): void {
  const db = readDb();
  const index = db.recipes.findIndex((r) => r.id === recipe.id);
  if (index === -1) db.recipes.push(recipe);
  else db.recipes[index] = recipe;
  writeDb(db);
}

export function deleteRecipe(id: string): void {
  const db = readDb();
  db.recipes = db.recipes.filter((r) => r.id !== id);
  writeDb(db);
}

// ── Shopping list ────────────────────────────────────────────────────────

export function findShoppingListItemsByUserId(userId: string): ShoppingListItemRecord[] {
  return readDbShared()
    .shoppingListItems.filter((i) => i.userId === userId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function findShoppingListItemById(id: string): ShoppingListItemRecord | undefined {
  return readDbShared().shoppingListItems.find((i) => i.id === id);
}

// Case-insensitive match on normalizedName (falling back to displayText when
// normalizedName isn't set) — the same key "add ingredients from a recipe"
// uses to decide whether it's adding a genuinely new item or just touching
// one that's already on the list.
export function findShoppingListItemByName(userId: string, name: string): ShoppingListItemRecord | undefined {
  const key = name.trim().toLowerCase();
  if (!key) return undefined;
  return readDbShared().shoppingListItems.find(
    (i) => i.userId === userId && (i.normalizedName ?? i.displayText).trim().toLowerCase() === key
  );
}

export function saveShoppingListItem(item: ShoppingListItemRecord): void {
  const db = readDb();
  const index = db.shoppingListItems.findIndex((i) => i.id === item.id);
  if (index === -1) db.shoppingListItems.push(item);
  else db.shoppingListItems[index] = item;
  writeDb(db);
}

export function deleteShoppingListItem(id: string): void {
  const db = readDb();
  db.shoppingListItems = db.shoppingListItems.filter((i) => i.id !== id);
  writeDb(db);
}

// ── Dishes ───────────────────────────────────────────────────────────────

export function findDishesByUserId(userId: string): DishRecord[] {
  return readDbShared()
    .dishes.filter((d) => d.userId === userId)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function findDishById(id: string): DishRecord | undefined {
  return readDbShared().dishes.find((d) => d.id === id);
}

export function saveDish(dish: DishRecord): void {
  const db = readDb();
  const index = db.dishes.findIndex((d) => d.id === dish.id);
  if (index === -1) db.dishes.push(dish);
  else db.dishes[index] = dish;
  writeDb(db);
}

/** Removes a dish and its variants (a variant hangs under its default and is meaningless without it). */
export function deleteDish(id: string): void {
  const db = readDb();
  db.dishes = db.dishes.filter((d) => d.id !== id && d.variantOfId !== id);
  writeDb(db);
}

// ── Shared recipes ───────────────────────────────────────────────────────

export function findSharedRecipeById(id: string): SharedRecipeRecord | undefined {
  return readDbShared().sharedRecipes.find((r) => r.id === id);
}

export function findSharedRecipes(): SharedRecipeRecord[] {
  return readDbShared()
    .sharedRecipes.filter((r) => !r.removedAt)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function saveSharedRecipe(recipe: SharedRecipeRecord): void {
  const db = readDb();
  const index = db.sharedRecipes.findIndex((r) => r.id === recipe.id);
  if (index === -1) db.sharedRecipes.push(recipe);
  else db.sharedRecipes[index] = recipe;
  writeDb(db);
}

export function saveRecipeReport(report: RecipeReportRecord): void {
  const db = readDb();
  const index = db.recipeReports.findIndex((r) => r.id === report.id);
  if (index === -1) db.recipeReports.push(report);
  else db.recipeReports[index] = report;
  writeDb(db);
}

export function findRecipeReportsByRecipeId(recipeId: string): RecipeReportRecord[] {
  return readDbShared().recipeReports.filter((r) => r.recipeId === recipeId);
}

// ── Shared shopping lists ────────────────────────────────────────────────

export function findSharedListById(id: string): SharedListRecord | undefined {
  return readDbShared().sharedLists.find((l) => l.id === id && !l.closedAt);
}

export function findSharedListByInviteCode(code: string): SharedListRecord | undefined {
  const key = code.trim().toUpperCase();
  if (!key) return undefined;
  return readDbShared().sharedLists.find((l) => l.inviteCode === key && !l.closedAt);
}

export function findSharedListMembers(listId: string): SharedListMemberRecord[] {
  return readDbShared().sharedListMembers.filter((m) => m.listId === listId);
}

export function findSharedListsForUser(userId: string): SharedListRecord[] {
  const db = readDbShared();
  const ids = new Set(db.sharedListMembers.filter((m) => m.userId === userId).map((m) => m.listId));
  return db.sharedLists.filter((l) => !l.closedAt && ids.has(l.id)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function findSharedListItems(listId: string): SharedListItemRecord[] {
  return readDbShared()
    .sharedListItems.filter((i) => i.listId === listId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function findSharedListItemById(id: string): SharedListItemRecord | undefined {
  return readDbShared().sharedListItems.find((i) => i.id === id);
}

export function saveSharedList(list: SharedListRecord): void {
  const db = readDb();
  const index = db.sharedLists.findIndex((l) => l.id === list.id);
  if (index === -1) db.sharedLists.push(list);
  else db.sharedLists[index] = list;
  writeDb(db);
}

/** Adds a member only if there is room, checked inside the same write so two people joining at once cannot take the same last place. Returns false if the list is full or they are already on it. */
export function addSharedListMemberIfRoom(member: SharedListMemberRecord): boolean {
  const db = readDb();
  const current = db.sharedListMembers.filter((m) => m.listId === member.listId);
  if (current.some((m) => m.userId === member.userId)) return false;
  if (current.length >= SHARED_LIST_MAX_MEMBERS) return false;
  db.sharedListMembers.push(member);
  writeDb(db);
  return true;
}

export function removeSharedListMember(listId: string, userId: string): void {
  const db = readDb();
  db.sharedListMembers = db.sharedListMembers.filter((m) => !(m.listId === listId && m.userId === userId));
  writeDb(db);
}

/** The owner closes the list: the list, its members and its items all go. */
export function deleteSharedList(listId: string): void {
  const db = readDb();
  db.sharedLists = db.sharedLists.filter((l) => l.id !== listId);
  db.sharedListMembers = db.sharedListMembers.filter((m) => m.listId !== listId);
  db.sharedListItems = db.sharedListItems.filter((i) => i.listId !== listId);
  writeDb(db);
}

export function saveSharedListItem(item: SharedListItemRecord): void {
  const db = readDb();
  const index = db.sharedListItems.findIndex((i) => i.id === item.id);
  if (index === -1) db.sharedListItems.push(item);
  else db.sharedListItems[index] = item;
  writeDb(db);
}

export function deleteSharedListItem(id: string): void {
  const db = readDb();
  db.sharedListItems = db.sharedListItems.filter((i) => i.id !== id);
  writeDb(db);
}

// ── Gym profiles ("Equipment Available") ────────────────────────────────

export function listGymProfilesForUser(userId: string): GymProfileRecord[] {
  return readDbShared()
    .gymProfiles.filter((p) => p.userId === userId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function getGymProfileById(userId: string, gymProfileId: string): GymProfileRecord | undefined {
  return readDbShared().gymProfiles.find((p) => p.id === gymProfileId && p.userId === userId);
}

export function createGymProfile(
  userId: string,
  input: { name: string; icon: string | null; equipmentSlugs: string[]; presetSlug: string | null }
): GymProfileRecord {
  const db = readDb();
  const now = new Date().toISOString();
  const record: GymProfileRecord = {
    id: randomUUID(),
    userId,
    name: input.name,
    icon: input.icon,
    equipmentSlugs: input.equipmentSlugs,
    presetSlug: input.presetSlug,
    createdAt: now,
    updatedAt: now,
  };
  db.gymProfiles.push(record);
  writeDb(db);
  return record;
}

export function updateGymProfile(
  userId: string,
  gymProfileId: string,
  patch: Partial<Pick<GymProfileRecord, "name" | "icon" | "equipmentSlugs">>
): GymProfileRecord | undefined {
  const db = readDb();
  const existing = db.gymProfiles.find((p) => p.id === gymProfileId && p.userId === userId);
  if (!existing) return undefined;
  Object.assign(existing, patch, { updatedAt: new Date().toISOString() });
  writeDb(db);
  return existing;
}

export function deleteGymProfile(userId: string, gymProfileId: string): void {
  const db = readDb();
  db.gymProfiles = db.gymProfiles.filter((p) => !(p.id === gymProfileId && p.userId === userId));
  // Clear the active pointer if it pointed at the profile we just removed —
  // otherwise every filtered query would silently fall back to "not found"
  // for a member who never re-picks an active profile.
  const profile = db.profiles.find((pr) => pr.userId === userId);
  if (profile && profile.activeGymProfileId === gymProfileId) {
    profile.activeGymProfileId = null;
  }
  writeDb(db);
}

export function setActiveGymProfile(userId: string, gymProfileId: string | null): boolean {
  const db = readDb();
  if (gymProfileId !== null) {
    const exists = db.gymProfiles.some((p) => p.id === gymProfileId && p.userId === userId);
    if (!exists) return false;
  }
  const profile = db.profiles.find((p) => p.userId === userId);
  if (!profile) return false;
  profile.activeGymProfileId = gymProfileId;
  writeDb(db);
  return true;
}

export function getActiveGymProfile(userId: string): GymProfileRecord | null {
  const db = readDbShared();
  const activeId = db.profiles.find((p) => p.userId === userId)?.activeGymProfileId ?? null;
  if (!activeId) return null;
  return db.gymProfiles.find((p) => p.id === activeId && p.userId === userId) ?? null;
}

export function findNutritionTargetByUserId(userId: string): NutritionTargetRecord | undefined {
  return readDbShared().nutritionTargets.find((t) => t.userId === userId);
}

export function saveNutritionTarget(target: NutritionTargetRecord): void {
  const db = readDb();
  const index = db.nutritionTargets.findIndex((t) => t.userId === target.userId);
  if (index === -1) db.nutritionTargets.push(target);
  else db.nutritionTargets[index] = target;
  writeDb(db);
}

export function findNutritionDayStatusesByUserId(userId: string): NutritionDayStatusRecord[] {
  return readDbShared().nutritionDayStatuses.filter((s) => s.userId === userId);
}

// Sets or clears (status null) a member's mark on one diary day.
export function setNutritionDayStatus(userId: string, date: string, status: NutritionDayStatus | null): NutritionDayStatusRecord | null {
  const db = readDb();
  const index = db.nutritionDayStatuses.findIndex((s) => s.userId === userId && s.date === date);
  if (status === null) {
    if (index !== -1) {
      db.nutritionDayStatuses.splice(index, 1);
      writeDb(db);
    }
    return null;
  }
  const record: NutritionDayStatusRecord = {
    id: index === -1 ? randomUUID() : db.nutritionDayStatuses[index].id,
    userId,
    date,
    status,
    updatedAt: new Date().toISOString(),
  };
  if (index === -1) db.nutritionDayStatuses.push(record);
  else db.nutritionDayStatuses[index] = record;
  writeDb(db);
  return record;
}

export function findFoodEntriesByUserId(userId: string): FoodEntryRecord[] {
  return readDbShared()
    .foodEntries.filter((e) => e.userId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function findFoodEntryById(id: string): FoodEntryRecord | undefined {
  return readDbShared().foodEntries.find((e) => e.id === id);
}

export function saveFoodEntry(entry: FoodEntryRecord): void {
  const db = readDb();
  db.foodEntries.push(entry);
  writeDb(db);
}

export function updateFoodEntry(entry: FoodEntryRecord): void {
  const db = readDb();
  const index = db.foodEntries.findIndex((e) => e.id === entry.id);
  if (index === -1) return;
  db.foodEntries[index] = entry;
  writeDb(db);
}

export function deleteFoodEntry(id: string): void {
  const db = readDb();
  db.foodEntries = db.foodEntries.filter((e) => e.id !== id);
  writeDb(db);
}

// ── Food catalog CRUD — same shape across all three domains, so these are
// generic over the collection rather than duplicated per domain.
function foodCollection(db: Database, domain: FoodDomain): FoodRecord[] {
  if (domain === "custom") return db.customFoods;
  if (domain === "common") return db.commonFoods;
  return db.brandedFoods;
}

function setFoodCollection(db: Database, domain: FoodDomain, records: FoodRecord[]): void {
  if (domain === "custom") db.customFoods = records;
  else if (domain === "common") db.commonFoods = records;
  else db.brandedFoods = records;
}

export function findFoodById(domain: FoodDomain, id: string): FoodRecord | undefined {
  return foodCollection(readDbShared(), domain).find((f) => f.id === id);
}

export function findFoodByIdAnyDomain(id: string): FoodRecord | undefined {
  const db = readDbShared();
  return db.customFoods.find((f) => f.id === id) ?? db.commonFoods.find((f) => f.id === id) ?? db.brandedFoods.find((f) => f.id === id);
}

export function findCustomFoodsByUserId(userId: string): FoodRecord[] {
  return readDbShared().customFoods.filter((f) => f.ownerUserId === userId && !f.archivedAt);
}

export function findFoodByBarcode(domain: FoodDomain, barcode: string, ownerUserId?: string): FoodRecord | undefined {
  const records = foodCollection(readDbShared(), domain);
  return records.find((f) => f.barcode === barcode && !f.archivedAt && (domain !== "custom" || f.ownerUserId === ownerUserId));
}

export function findAllFoods(domain: FoodDomain): FoodRecord[] {
  return foodCollection(readDbShared(), domain).filter((f) => !f.archivedAt);
}

export function saveFood(record: FoodRecord): void {
  const db = readDb();
  const collection = foodCollection(db, record.domain);
  const index = collection.findIndex((f) => f.id === record.id);
  if (index === -1) collection.push(record);
  else collection[index] = record;
  setFoodCollection(db, record.domain, collection);
  writeDb(db);
}

export function deleteFood(domain: FoodDomain, id: string): void {
  const db = readDb();
  setFoodCollection(db, domain, foodCollection(db, domain).filter((f) => f.id !== id));
  writeDb(db);
}

export function findFoodIdentificationOverridesByUserId(userId: string): FoodIdentificationOverrideRecord[] {
  return readDbShared().foodIdentificationOverrides.filter((o) => o.userId === userId);
}

// Upsert keyed on (userId, triggerLabel) — one standing override per trigger
// per member, so re-saving "Always use this" for the same AI-identified name
// replaces the old preference rather than accumulating duplicates.
export function saveFoodIdentificationOverride(record: FoodIdentificationOverrideRecord): void {
  const db = readDb();
  const index = db.foodIdentificationOverrides.findIndex(
    (o) => o.userId === record.userId && o.triggerLabel === record.triggerLabel
  );
  if (index === -1) db.foodIdentificationOverrides.push(record);
  else db.foodIdentificationOverrides[index] = record;
  writeDb(db);
}

export function deleteFoodIdentificationOverride(id: string, userId: string): void {
  const db = readDb();
  db.foodIdentificationOverrides = db.foodIdentificationOverrides.filter((o) => !(o.id === id && o.userId === userId));
  writeDb(db);
}

export function findFoodFavoritesByUserId(userId: string): FoodFavoriteRecord[] {
  return readDbShared()
    .foodFavorites.filter((f) => f.userId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function findFoodFavoriteById(id: string): FoodFavoriteRecord | undefined {
  return readDbShared().foodFavorites.find((f) => f.id === id);
}

export function updateFoodFavorite(record: FoodFavoriteRecord): void {
  const db = readDb();
  const index = db.foodFavorites.findIndex((f) => f.id === record.id && f.userId === record.userId);
  if (index === -1) return;
  db.foodFavorites[index] = record;
  writeDb(db);
}

export function createFoodFavorite(record: FoodFavoriteRecord): void {
  const db = readDb();
  db.foodFavorites.push(record);
  writeDb(db);
}

export function deleteFoodFavorite(id: string, userId: string): void {
  const db = readDb();
  db.foodFavorites = db.foodFavorites.filter((f) => !(f.id === id && f.userId === userId));
  writeDb(db);
}

export function findTrainingTemplatesByUserId(userId: string): TrainingTemplateRecord[] {
  return readDbShared()
    .trainingTemplates.filter((t) => t.userId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Saving under a name the member already used replaces that one. */
export function saveTrainingTemplate(record: TrainingTemplateRecord): void {
  const db = readDb();
  const same = (t: TrainingTemplateRecord) => t.userId === record.userId && t.name.toLowerCase() === record.name.toLowerCase();
  db.trainingTemplates = [...db.trainingTemplates.filter((t) => !same(t)), record];
  writeDb(db);
}

export function deleteTrainingTemplate(id: string, userId: string): void {
  const db = readDb();
  db.trainingTemplates = db.trainingTemplates.filter((t) => !(t.id === id && t.userId === userId));
  writeDb(db);
}

export function findSavedMealsByUserId(userId: string): SavedMealRecord[] {
  return readDbShared()
    .savedMeals.filter((m) => m.userId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function createSavedMeal(record: SavedMealRecord): void {
  const db = readDb();
  db.savedMeals.push(record);
  writeDb(db);
}

export function deleteSavedMeal(id: string, userId: string): void {
  const db = readDb();
  db.savedMeals = db.savedMeals.filter((m) => !(m.id === id && m.userId === userId));
  writeDb(db);
}

/** Several diary entries in one write, so a meal is logged whole or not at all. */
export function saveFoodEntries(entries: FoodEntryRecord[]): void {
  const db = readDb();
  db.foodEntries.push(...entries);
  writeDb(db);
}

export function createFoodModerationRequest(request: FoodModerationRequest): void {
  const db = readDb();
  db.foodModerationRequests.push(request);
  writeDb(db);
}

export function findAllFoodModerationRequests(): FoodModerationRequest[] {
  return [...readDbShared().foodModerationRequests].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function findFoodModerationRequestById(id: string): FoodModerationRequest | undefined {
  return readDbShared().foodModerationRequests.find((r) => r.id === id);
}

export function saveFoodModerationRequest(request: FoodModerationRequest): void {
  const db = readDb();
  const index = db.foodModerationRequests.findIndex((r) => r.id === request.id);
  if (index !== -1) db.foodModerationRequests[index] = request;
  writeDb(db);
}

export function createFoodSubmission(record: FoodSubmissionRecord): void {
  const db = readDb();
  db.foodSubmissions.push(record);
  writeDb(db);
}

export function findFoodSubmissionById(id: string): FoodSubmissionRecord | undefined {
  return readDbShared().foodSubmissions.find((s) => s.id === id);
}

export function findFoodSubmissionsByUserId(userId: string): FoodSubmissionRecord[] {
  return readDbShared()
    .foodSubmissions.filter((s) => s.userId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function findFoodSubmissionByCustomFoodId(customFoodId: string): FoodSubmissionRecord | undefined {
  // A custom food can only have one active submission at a time — the
  // create route enforces this; callers use it to show "already submitted".
  return readDbShared()
    .foodSubmissions.filter((s) => s.customFoodId === customFoodId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

export function findAllFoodSubmissions(): FoodSubmissionRecord[] {
  return [...readDbShared().foodSubmissions].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function saveFoodSubmission(record: FoodSubmissionRecord): void {
  const db = readDb();
  const index = db.foodSubmissions.findIndex((s) => s.id === record.id);
  if (index !== -1) db.foodSubmissions[index] = record;
  writeDb(db);
}

/** Sets fields on one workout session from its CURRENT state inside a single datastore turn (see updateSubscription). */
export function updateWorkoutSession(
  id: string,
  change: (current: WorkoutSessionRecord) => Partial<WorkoutSessionRecord> | null
): WorkoutSessionRecord | undefined {
  const db = readDb();
  const index = db.workoutSessions.findIndex((s) => s.id === id);
  if (index === -1) return undefined;
  const current = db.workoutSessions[index];
  const patch = change(current);
  if (!patch) return current;
  db.workoutSessions[index] = { ...current, ...patch };
  writeDb(db);
  return db.workoutSessions[index];
}

export function findWorkoutSessionsByUserId(userId: string): WorkoutSessionRecord[] {
  const db = readDbShared();
  return db.workoutSessions
    .filter((session) => session.userId === userId)
    .sort((a, b) => b.date.localeCompare(a.date));
}

export function saveWorkoutSession(session: WorkoutSessionRecord) {
  const db = readDb();
  const index = db.workoutSessions.findIndex((s) => s.id === session.id);

  if (index === -1) {
    db.workoutSessions.push(session);
  } else {
    db.workoutSessions[index] = session;
  }

  writeDb(db);
}

export function deleteWorkoutSession(id: string): void {
  const db = readDb();
  db.workoutSessions = db.workoutSessions.filter((s) => s.id !== id);
  writeDb(db);
}

export function findClasses(): ClassRecord[] {
  const db = readDbShared();
  return db.classes.slice().sort(
    (a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime)
  );
}

export function findClassById(id: string): ClassRecord | undefined {
  const db = readDbShared();
  return db.classes.find((classRecord) => classRecord.id === id);
}

export function saveClass(classRecord: ClassRecord) {
  const db = readDb();
  const index = db.classes.findIndex((c) => c.id === classRecord.id);

  if (index === -1) {
    db.classes.push(classRecord);
  } else {
    db.classes[index] = classRecord;
  }

  writeDb(db);
}

export function findClassSeries(): ClassSeriesRecord[] {
  const db = readDbShared();
  return db.classSeries.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function findClassSeriesById(id: string): ClassSeriesRecord | undefined {
  const db = readDbShared();
  return db.classSeries.find((series) => series.id === id);
}

export function saveClassSeries(series: ClassSeriesRecord) {
  const db = readDb();
  const index = db.classSeries.findIndex((sr) => sr.id === series.id);
  if (index === -1) db.classSeries.push(series);
  else db.classSeries[index] = series;
  writeDb(db);
}

// Generation dedupe key: one occurrence per (series, date).
export function findClassBySeriesAndDate(seriesId: string, date: string): ClassRecord | undefined {
  const db = readDbShared();
  return db.classes.find((c) => c.seriesId === seriesId && c.date === date);
}

export function findClassesBySeriesId(seriesId: string): ClassRecord[] {
  const db = readDbShared();
  return db.classes.filter((c) => c.seriesId === seriesId);
}
// Physical deletion — callers are responsible for unwinding bookings and
// waitlist entries first (see /api/staff/classes/delete).
export function deleteClass(id: string) {
  const db = readDb();
  db.classes = db.classes.filter((classRecord) => classRecord.id !== id);
  writeDb(db);
}

export function findClassWorkoutByClassId(classId: string): ClassWorkoutRecord | undefined {
  const db = readDbShared();
  return db.classWorkouts.find((w) => w.classId === classId);
}

export function saveClassWorkout(workout: ClassWorkoutRecord) {
  const db = readDb();
  const index = db.classWorkouts.findIndex((w) => w.classId === workout.classId);
  if (index === -1) db.classWorkouts.push(workout);
  else db.classWorkouts[index] = workout;
  writeDb(db);
}

// Sync key for class-recorded results: one session per member per class.
export function findWorkoutSessionByUserAndClass(
  userId: string,
  classId: string
): WorkoutSessionRecord | undefined {
  const db = readDbShared();
  return db.workoutSessions.find((s) => s.userId === userId && s.classId === classId);
}

export function findWorkoutSessionById(id: string): WorkoutSessionRecord | undefined {
  const db = readDbShared();
  return db.workoutSessions.find((s) => s.id === id);
}

export function findClassCategories(): ClassCategoryRecord[] {
  const db = readDbShared();
  return db.classCategories.slice().sort((a, b) => a.name.localeCompare(b.name));
}

export function findClassCategoryById(id: string): ClassCategoryRecord | undefined {
  const db = readDbShared();
  return db.classCategories.find((c) => c.id === id);
}

export function findClassCategoryBySlug(slug: string): ClassCategoryRecord | undefined {
  const db = readDbShared();
  return db.classCategories.find((c) => c.slug === slug);
}

export function saveClassCategory(category: ClassCategoryRecord) {
  const db = readDb();
  const index = db.classCategories.findIndex((c) => c.id === category.id);
  if (index === -1) {
    db.classCategories.push(category);
  } else {
    db.classCategories[index] = category;
  }
  writeDb(db);
}

export function deleteClassCategory(id: string) {
  const db = readDb();
  const toDelete = db.classCategories.find((c) => c.id === id);
  if (toDelete) {
    db.deletedCategoryLabels = { ...db.deletedCategoryLabels, [toDelete.slug]: toDelete.name };
  }
  db.classCategories = db.classCategories.filter((c) => c.id !== id);
  writeDb(db);
}

export function findDeletedCategoryLabels(): Record<string, string> {
  const db = readDbShared();
  return db.deletedCategoryLabels;
}

// Reference counts behind a safe class-type delete. A class type is referenced
// by its SLUG on classes (ClassRecord.category) and on packages
// (MembershipPackageRecord.eligibleClassTypes) — deleting one that's still in
// use would orphan those references, so the route blocks it.
export function countClassesByCategorySlug(slug: string): number {
  return readDbShared().classes.filter((c) => c.category === slug).length;
}

export function countPackagesByEligibleClassType(slug: string): number {
  return readDbShared().membershipPackages.filter((p) => p.eligibleClassTypes.includes(slug)).length;
}

export function findBookingsByClassId(classId: string): BookingRecord[] {
  const db = readDbShared();
  return db.bookings.filter((booking) => booking.classId === classId);
}

export function findBookingsByUserId(userId: string): BookingRecord[] {
  const db = readDbShared();
  return db.bookings.filter((booking) => booking.userId === userId);
}

export function findBookingById(id: string): BookingRecord | undefined {
  const db = readDbShared();
  return db.bookings.find((booking) => booking.id === id);
}

export function deleteBooking(id: string) {
  const db = readDb();
  db.bookings = db.bookings.filter((booking) => booking.id !== id);
  writeDb(db);
}

export function updateBookingAttendance(id: string, attended: boolean): boolean {
  const db = readDb();
  const booking = db.bookings.find((b) => b.id === id);
  if (!booking) return false;

  booking.attendedAt = attended ? new Date().toISOString() : null;
  writeDb(db);
  return true;
}

export function createBooking(booking: BookingRecord) {
  const db = readDb();
  db.bookings.push(booking);
  writeDb(db);
}

export function markBookingNoShowProcessed(id: string): void {
  const db = readDb();
  const booking = db.bookings.find((b) => b.id === id);
  if (!booking) return;
  booking.noShowProcessedAt = new Date().toISOString();
  writeDb(db);
}

export function findNoShowsByUserId(userId: string): NoShowRecord[] {
  const db = readDbShared();
  return db.noShows.filter((n) => n.userId === userId);
}

export function findAllNoShows(): NoShowRecord[] {
  const db = readDbShared();
  return db.noShows;
}

export function createNoShow(record: NoShowRecord): void {
  const db = readDb();
  db.noShows.push(record);
  writeDb(db);
}

export function findAttendanceWatchlist(): WatchlistEntryRecord[] {
  const db = readDbShared();
  return db.attendanceWatchlist.sort((a, b) => b.addedAt.localeCompare(a.addedAt));
}

export function findWatchlistEntryByUserAndMonth(
  userId: string,
  monthKey: string
): WatchlistEntryRecord | undefined {
  const db = readDbShared();
  return db.attendanceWatchlist.find((e) => e.userId === userId && e.monthKey === monthKey);
}

export function saveWatchlistEntry(record: WatchlistEntryRecord): void {
  const db = readDb();
  const index = db.attendanceWatchlist.findIndex((e) => e.id === record.id);
  if (index === -1) db.attendanceWatchlist.push(record);
  else db.attendanceWatchlist[index] = record;
  writeDb(db);
}

export function deleteWatchlistEntry(id: string): void {
  const db = readDb();
  db.attendanceWatchlist = db.attendanceWatchlist.filter((e) => e.id !== id);
  writeDb(db);
}

export function findCoachNoteByUserId(userId: string): CoachNoteRecord | undefined {
  const db = readDbShared();
  return db.coachNotes.find((note) => note.userId === userId);
}

export function saveCoachNote(note: CoachNoteRecord) {
  const db = readDb();
  const index = db.coachNotes.findIndex((n) => n.userId === note.userId);

  if (index === -1) {
    db.coachNotes.push(note);
  } else {
    db.coachNotes[index] = note;
  }

  writeDb(db);
}

export function findStaffMemberStars(): StaffMemberStarRecord[] {
  return readDbShared().staffMemberStars;
}

/** Stars or unstars a member. Read and write in one turn, so concurrent stars cannot lose each other. */
export function setStaffMemberStar(userId: string, starred: boolean, staffUserId: string): void {
  const db = readDb();
  const index = db.staffMemberStars.findIndex((s) => s.userId === userId);
  if (starred && index === -1) db.staffMemberStars.push({ userId, starredByStaffId: staffUserId, starredAt: new Date().toISOString() });
  else if (!starred && index !== -1) db.staffMemberStars.splice(index, 1);
  else return;
  writeDb(db);
}

/** Records one staff change. Never throws into the caller's write: the change itself has already happened. */
export function appendStaffAction(input: Omit<StaffActionRecord, "id" | "at">): void {
  try {
    const db = readDb();
    const detail: StaffActionRecord["detail"] = {};
    for (const [k, v] of Object.entries(input.detail)) detail[k] = typeof v === "string" ? v.slice(0, 120) : v;
    db.staffActions.push({ ...input, detail, id: randomUUID(), at: new Date().toISOString() });
    if (db.staffActions.length > STAFF_ACTIONS_MAX) db.staffActions.splice(0, db.staffActions.length - STAFF_ACTIONS_MAX);
    writeDb(db);
  } catch (error) {
    console.error("[staff-actions] could not record", input.type, error);
  }
}

export function findStaffActions(): StaffActionRecord[] {
  return readDbShared().staffActions;
}

export function findSubscriptionByUserId(userId: string): SubscriptionRecord | undefined {
  const db = readDbShared();
  return db.subscriptions.find((subscription) => subscription.userId === userId);
}

export function findSubscriptionByProviderOrderId(
  providerOrderId: string
): SubscriptionRecord | undefined {
  const db = readDbShared();
  return db.subscriptions.find(
    (subscription) => subscription.providerSubscriptionId === providerOrderId
  );
}

export function saveSubscription(subscription: SubscriptionRecord) {
  const db = readDb();
  const index = db.subscriptions.findIndex((s) => s.userId === subscription.userId);

  if (index === -1) {
    db.subscriptions.push(subscription);
  } else {
    db.subscriptions[index] = subscription;
  }

  writeDb(db);
}

/**
 * Changes ONE subscription row inside a single datastore turn. `change` receives the row as it is NOW (re-read here, after any `await` the caller did) and returns
 * the fields to set, or null to leave it alone. Use this instead of `saveSubscription({ ...rowReadEarlier, ... })` whenever something slow (a payment-provider call, an
 * AI call) happened between reading the row and writing it: the stale copy would otherwise overwrite a webhook or another request's change to the same row.
 */
export function updateSubscription(
  userId: string,
  change: (current: SubscriptionRecord) => Partial<SubscriptionRecord> | null
): SubscriptionRecord | undefined {
  const db = readDb();
  const index = db.subscriptions.findIndex((s) => s.userId === userId);
  if (index === -1) return undefined;
  const current = db.subscriptions[index];
  const patch = change(current);
  if (!patch) return current;
  db.subscriptions[index] = { ...current, ...patch };
  writeDb(db);
  return db.subscriptions[index];
}

export function findGooglePlayPurchaseByToken(
  purchaseToken: string
): GooglePlayPurchaseRecord | undefined {
  const db = readDbShared();
  return db.googlePlayPurchases.find((p) => p.purchaseToken === purchaseToken);
}

export function findGooglePlayPurchasesByUserId(userId: string): GooglePlayPurchaseRecord[] {
  const db = readDbShared();
  return db.googlePlayPurchases
    .filter((p) => p.userId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function saveGooglePlayPurchase(purchase: GooglePlayPurchaseRecord) {
  const db = readDb();
  const index = db.googlePlayPurchases.findIndex((p) => p.purchaseToken === purchase.purchaseToken);

  if (index === -1) {
    db.googlePlayPurchases.push(purchase);
  } else {
    db.googlePlayPurchases[index] = purchase;
  }

  writeDb(db);
}

// ── Google Play purchase: atomic claim, snapshot ordering, audit, dedupe ──
//
// The datastore is one JSON file read and written synchronously inside a single Node process,
// so "atomic" here means: the check and the write happen inside ONE function with no await
// between them, so no other request can interleave. Each helper below does its check, its
// write and its audit event in one readDb/writeDb pair. Callers must not split them.

/** sha256 hex of a purchase token. The only form in which a token may appear in an audit row or log. */
export function hashPurchaseToken(purchaseToken: string): string {
  return createHash("sha256").update(purchaseToken).digest("hex");
}

const IAP_DETAIL_MAX_KEYS = 12;
const IAP_DETAIL_MAX_STRING = 120;
// A key that names a secret or personal field is dropped, never stored. purchaseTokenHash is the
// hashed form and is a top-level column, not a detail key.
const IAP_DETAIL_FORBIDDEN_KEY = /token|secret|password|authorization|email|name|phone|address/i;

export function sanitizeIapDetail(detail: Record<string, unknown> | undefined): IapEventRecord["detail"] {
  const out: IapEventRecord["detail"] = {};
  if (!detail) return out;
  for (const [key, value] of Object.entries(detail)) {
    if (Object.keys(out).length >= IAP_DETAIL_MAX_KEYS) break;
    if (!/^[A-Za-z0-9_]{1,40}$/.test(key) || IAP_DETAIL_FORBIDDEN_KEY.test(key)) continue;
    if (typeof value === "string") out[key] = value.slice(0, IAP_DETAIL_MAX_STRING);
    else if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
    else if (typeof value === "boolean" || value === null) out[key] = value;
  }
  return out;
}

export interface IapEventInput {
  /** Defaults to "google_play" (the original and still most common writer). */
  provider?: IapEventRecord["provider"];
  type: IapEventType;
  userId: string | null;
  /** The RAW purchase token is hashed here, never stored. Pass the token or null. */
  purchaseToken?: string | null;
  actor: IapEventRecord["actor"];
  detail?: Record<string, unknown>;
  at?: string;
}

function buildIapEvent(input: IapEventInput): IapEventRecord {
  return {
    id: randomUUID(),
    at: input.at ?? new Date().toISOString(),
    provider: input.provider ?? "google_play",
    type: input.type,
    userId: input.userId,
    purchaseTokenHash: input.purchaseToken ? hashPurchaseToken(input.purchaseToken) : null,
    actor: input.actor,
    detail: sanitizeIapDetail(input.detail),
  };
}

// Append-only: this is the only writer of iapEvents and nothing updates or deletes a row.
export function appendIapEvent(input: IapEventInput): IapEventRecord {
  const db = readDb();
  const event = buildIapEvent(input);
  db.iapEvents.push(event);
  writeDb(db);
  return event;
}

export function findIapEvents(filter: { userId?: string; purchaseTokenHash?: string; type?: IapEventType } = {}): IapEventRecord[] {
  return readDbShared()
    .iapEvents.filter(
      (e) =>
        (filter.userId === undefined || e.userId === filter.userId) &&
        (filter.purchaseTokenHash === undefined || e.purchaseTokenHash === filter.purchaseTokenHash) &&
        (filter.type === undefined || e.type === filter.type)
    )
    .sort((a, b) => a.at.localeCompare(b.at));
}

export type ClaimGooglePlayPurchaseInput = Omit<
  GooglePlayPurchaseRecord,
  "id" | "userId" | "createdAt" | "updatedAt" | "purchaseTokenHash" | "boundAt"
> & { id?: string };

export type ClaimGooglePlayPurchaseResult =
  | { status: "claimed"; purchase: GooglePlayPurchaseRecord }
  | { status: "existing"; purchase: GooglePlayPurchaseRecord }
  | { status: "owned_by_other" };

// FIRST VALID BINDING WINS. Check and insert in one synchronous step, so two concurrent claims
// for the same brand-new token cannot both succeed:
//  - no row for the token  -> insert it bound to userId, and write a purchase_claimed event
//  - a row for this user   -> return it unchanged (a duplicate submission is idempotent)
//  - a row for anyone else -> return owned_by_other, change nothing, write a claim_rejected_owner
//                             event. A token is NEVER reassigned automatically.
// The caller is responsible for having verified the account binding BEFORE calling this.
export function claimGooglePlayPurchase(input: ClaimGooglePlayPurchaseInput, userId: string): ClaimGooglePlayPurchaseResult {
  const db = readDb();
  const existing = db.googlePlayPurchases.find((p) => p.purchaseToken === input.purchaseToken);
  const at = new Date().toISOString();

  if (existing) {
    if (existing.userId === userId) return { status: "existing", purchase: existing };
    db.iapEvents.push(
      buildIapEvent({ type: "claim_rejected_owner", userId, purchaseToken: input.purchaseToken, actor: "user", at })
    );
    writeDb(db);
    return { status: "owned_by_other" };
  }

  const purchase: GooglePlayPurchaseRecord = {
    ...input,
    id: input.id ?? randomUUID(),
    userId,
    purchaseTokenHash: hashPurchaseToken(input.purchaseToken),
    boundAt: at,
    createdAt: at,
    updatedAt: at,
  };
  db.googlePlayPurchases.push(purchase);
  db.iapEvents.push(buildIapEvent({ type: "purchase_claimed", userId, purchaseToken: input.purchaseToken, actor: "user", at }));
  writeDb(db);
  return { status: "claimed", purchase };
}

export type ApplyGooglePlaySnapshotResult =
  | { status: "applied"; purchase: GooglePlayPurchaseRecord }
  | { status: "stale" }
  | { status: "unknown_token" };

// Snapshot ordering. `snapshotAt` is the time the provider call that produced `fields` was
// ISSUED (not when it returned). Two overlapping provider calls can return out of order; the one
// issued earlier carries the older state, so it must lose. A snapshot older than the newest one
// applied is stale and changes nothing except a notification_stale event. An equal timestamp is
// applied, which keeps a retry of the same snapshot idempotent.
// Only the lifecycle fields below can be written here: ownership (userId, purchaseToken,
// boundAt) is deliberately unreachable from this function.
const GOOGLE_PLAY_SNAPSHOT_KEYS = [
  "freeTrial",
  "offerPhase",
  "productId",
  "basePlanId",
  "orderId",
  "linkedPurchaseToken",
  "status",
  "acknowledged",
  "autoRenewing",
  "startTimeMillis",
  "expiryTimeMillis",
  "acknowledgementState",
  "acknowledgementAttempts",
  "acknowledgementLastAttemptAt",
  "acknowledgementError",
  "revokedAt",
  "revocationReason",
] as const;

export type GooglePlaySnapshotFields = Partial<Pick<GooglePlayPurchaseRecord, (typeof GOOGLE_PLAY_SNAPSHOT_KEYS)[number]>>;

export function applyGooglePlayPurchaseSnapshot(
  purchaseToken: string,
  fields: GooglePlaySnapshotFields,
  snapshotAt: string
): ApplyGooglePlaySnapshotResult {
  const db = readDb();
  const index = db.googlePlayPurchases.findIndex((p) => p.purchaseToken === purchaseToken);
  if (index === -1) return { status: "unknown_token" };

  const current = db.googlePlayPurchases[index];
  if (current.lastSnapshotAt && current.lastSnapshotAt > snapshotAt) {
    db.iapEvents.push(
      buildIapEvent({
        type: "notification_stale",
        userId: current.userId,
        purchaseToken,
        actor: "provider",
        detail: { snapshotAt, newestApplied: current.lastSnapshotAt },
      })
    );
    writeDb(db);
    return { status: "stale" };
  }

  // Copy ONLY the lifecycle keys, at runtime as well as in the type, so a caller that passes extra
  // properties (a cast, a spread of a larger object) can never reach ownership fields.
  const allowed: Partial<GooglePlayPurchaseRecord> = {};
  for (const key of GOOGLE_PLAY_SNAPSHOT_KEYS) {
    if (key in fields) (allowed as Record<string, unknown>)[key] = (fields as Record<string, unknown>)[key];
  }
  const next: GooglePlayPurchaseRecord = { ...current, ...allowed, lastSnapshotAt: snapshotAt, updatedAt: new Date().toISOString() };
  db.googlePlayPurchases[index] = next;
  writeDb(db);
  return { status: "applied", purchase: next };
}

export type GooglePlayAcknowledgementOutcome = { ok: true } | { ok: false; code: string };

// Records one acknowledgement attempt and its audit event in a single write. A failure stores only a
// short code (never a provider message). The purchase's own lifecycle state is not touched here.
export function recordGooglePlayAcknowledgement(
  purchaseToken: string,
  outcome: GooglePlayAcknowledgementOutcome,
  at: string = new Date().toISOString()
): GooglePlayPurchaseRecord | undefined {
  const db = readDb();
  const index = db.googlePlayPurchases.findIndex((p) => p.purchaseToken === purchaseToken);
  if (index === -1) return undefined;

  const current = db.googlePlayPurchases[index];
  const next: GooglePlayPurchaseRecord = {
    ...current,
    acknowledged: outcome.ok ? true : current.acknowledged,
    acknowledgementState: outcome.ok ? "acknowledged" : "failed",
    acknowledgementAttempts: (current.acknowledgementAttempts ?? 0) + 1,
    acknowledgementLastAttemptAt: at,
    acknowledgementError: outcome.ok ? null : outcome.code.slice(0, 40),
    updatedAt: at,
  };
  db.googlePlayPurchases[index] = next;
  db.iapEvents.push(
    buildIapEvent({
      type: outcome.ok ? "acknowledgement_succeeded" : "acknowledgement_failed",
      userId: current.userId,
      purchaseToken,
      actor: "system",
      detail: { attempt: next.acknowledgementAttempts ?? 1, ...(outcome.ok ? {} : { code: outcome.code }) },
      at,
    })
  );
  writeDb(db);
  return next;
}

// Every purchase row, oldest first. For background jobs, which must filter themselves.
export function findAllGooglePlayPurchases(): GooglePlayPurchaseRecord[] {
  return [...readDbShared().googlePlayPurchases].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}


// ── Digital entitlements ──

export function findDigitalEntitlementsByUserId(userId: string): DigitalEntitlementRecord[] {
  return readDbShared().digitalEntitlements.filter((e) => e.userId === userId);
}

export function findDigitalEntitlement(userId: string, source: DigitalEntitlementSource): DigitalEntitlementRecord | undefined {
  return readDbShared().digitalEntitlements.find((e) => e.userId === userId && e.source === source);
}

export function findAllDigitalEntitlements(): DigitalEntitlementRecord[] {
  return [...readDbShared().digitalEntitlements];
}

export function digitalEntitlementId(source: DigitalEntitlementSource, userId: string): string {
  return `${source}:${userId}`;
}

// Upsert by (user, source). Synchronous; callers that decide from a read must do so in the same synchronous section.
export function saveDigitalEntitlement(row: DigitalEntitlementRecord): DigitalEntitlementRecord {
  const db = readDb();
  const index = db.digitalEntitlements.findIndex((e) => e.id === row.id);
  if (index === -1) db.digitalEntitlements.push(row);
  else db.digitalEntitlements[index] = row;
  writeDb(db);
  return row;
}

// ── App Store purchases ──

export function findAppStorePurchaseByOriginalTransactionId(originalTransactionId: string): AppStorePurchaseRecord | undefined {
  return readDbShared().appStorePurchases.find((p) => p.originalTransactionId === originalTransactionId);
}

export function findAppStorePurchasesByUserId(userId: string): AppStorePurchaseRecord[] {
  return readDbShared()
    .appStorePurchases.filter((p) => p.userId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function findAllAppStorePurchases(): AppStorePurchaseRecord[] {
  return [...readDbShared().appStorePurchases].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export type ClaimAppStorePurchaseInput = Omit<
  AppStorePurchaseRecord,
  "id" | "userId" | "createdAt" | "updatedAt" | "originalTransactionIdHash" | "boundAt"
>;

export type ClaimAppStorePurchaseResult =
  | { status: "claimed"; purchase: AppStorePurchaseRecord }
  | { status: "existing"; purchase: AppStorePurchaseRecord }
  | { status: "owned_by_other" };

// FIRST VALID BINDING WINS, exactly as claimGooglePlayPurchase: check and insert in one synchronous step. An original
// transaction owned by another account is never reassigned. The caller has verified the account binding BEFORE calling.
export function claimAppStorePurchase(input: ClaimAppStorePurchaseInput, userId: string): ClaimAppStorePurchaseResult {
  const db = readDb();
  const existing = db.appStorePurchases.find((p) => p.originalTransactionId === input.originalTransactionId);
  const at = new Date().toISOString();

  if (existing) {
    if (existing.userId === userId) return { status: "existing", purchase: existing };
    db.iapEvents.push(
      buildIapEvent({ provider: "app_store", type: "claim_rejected_owner", userId, purchaseToken: input.originalTransactionId, actor: "user", at })
    );
    writeDb(db);
    return { status: "owned_by_other" };
  }

  const purchase: AppStorePurchaseRecord = {
    ...input,
    id: randomUUID(),
    userId,
    originalTransactionIdHash: hashPurchaseToken(input.originalTransactionId),
    boundAt: at,
    createdAt: at,
    updatedAt: at,
  };
  db.appStorePurchases.push(purchase);
  db.iapEvents.push(
    buildIapEvent({ provider: "app_store", type: "purchase_claimed", userId, purchaseToken: input.originalTransactionId, actor: "user", at })
  );
  writeDb(db);
  return { status: "claimed", purchase };
}

const APP_STORE_SNAPSHOT_KEYS = [
  "freeTrial",
  "latestTransactionId",
  "productId",
  "environment",
  "status",
  "autoRenewing",
  "purchaseDateMillis",
  "expiresDateMillis",
  "revokedAt",
  "revocationReason",
] as const;

export type AppStoreSnapshotFields = Partial<Pick<AppStorePurchaseRecord, (typeof APP_STORE_SNAPSHOT_KEYS)[number]>>;

export type ApplyAppStoreSnapshotResult =
  | { status: "applied"; purchase: AppStorePurchaseRecord }
  | { status: "stale" }
  | { status: "unknown_purchase" };

// Snapshot ordering, as applyGooglePlayPurchaseSnapshot: an answer issued earlier than the newest applied is stale and changes
// nothing but an audit event. Only lifecycle keys are writable; ownership (userId, originalTransactionId, appAccountToken,
// boundAt) is unreachable from here.
export function applyAppStoreSnapshot(originalTransactionId: string, fields: AppStoreSnapshotFields, snapshotAt: string): ApplyAppStoreSnapshotResult {
  const db = readDb();
  const index = db.appStorePurchases.findIndex((p) => p.originalTransactionId === originalTransactionId);
  if (index === -1) return { status: "unknown_purchase" };

  const current = db.appStorePurchases[index];
  if (current.lastSnapshotAt && current.lastSnapshotAt > snapshotAt) {
    db.iapEvents.push(
      buildIapEvent({
        provider: "app_store",
        type: "notification_stale",
        userId: current.userId,
        purchaseToken: originalTransactionId,
        actor: "provider",
        detail: { snapshotAt, newestApplied: current.lastSnapshotAt },
      })
    );
    writeDb(db);
    return { status: "stale" };
  }

  const allowed: Partial<AppStorePurchaseRecord> = {};
  for (const key of APP_STORE_SNAPSHOT_KEYS) {
    if (key in fields) (allowed as Record<string, unknown>)[key] = (fields as Record<string, unknown>)[key];
  }
  const next: AppStorePurchaseRecord = { ...current, ...allowed, lastSnapshotAt: snapshotAt, updatedAt: new Date().toISOString() };
  db.appStorePurchases[index] = next;
  writeDb(db);
  return { status: "applied", purchase: next };
}

const IAP_NOTIFICATION_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export type ClaimIapNotificationResult =
  | { status: "new"; attempts: 1 }
  | { status: "retry"; attempts: number }
  | { status: "duplicate" };

// Notification idempotency by Pub/Sub message id. "new": first delivery, process it.
// "retry": delivered before but never completed, process it again. "duplicate": already
// completed, acknowledge and skip. Processed rows older than 30 days are pruned here so the
// table stays bounded; Pub/Sub's own redelivery window is far shorter.
export function claimIapNotification(messageId: string, now: Date = new Date()): ClaimIapNotificationResult {
  const db = readDb();
  const cutoff = new Date(now.getTime() - IAP_NOTIFICATION_RETENTION_MS).toISOString();
  db.iapNotifications = db.iapNotifications.filter((n) => !n.processedAt || n.processedAt >= cutoff);

  const existing = db.iapNotifications.find((n) => n.messageId === messageId);
  if (existing?.processedAt) {
    writeDb(db);
    return { status: "duplicate" };
  }
  if (existing) {
    existing.attempts += 1;
    writeDb(db);
    return { status: "retry", attempts: existing.attempts };
  }
  db.iapNotifications.push({ messageId, receivedAt: now.toISOString(), processedAt: null, attempts: 1, outcome: null });
  writeDb(db);
  return { status: "new", attempts: 1 };
}

export function completeIapNotification(messageId: string, outcome: string, now: Date = new Date()): boolean {
  const db = readDb();
  const row = db.iapNotifications.find((n) => n.messageId === messageId);
  if (!row) return false;
  row.processedAt = now.toISOString();
  row.outcome = outcome.slice(0, 60);
  writeDb(db);
  return true;
}

export function findIapNotification(messageId: string): IapNotificationRecord | undefined {
  return readDbShared().iapNotifications.find((n) => n.messageId === messageId);
}

export function findRecoveryLogsByUserId(userId: string): RecoveryLogRecord[] {
  const db = readDbShared();
  return db.recoveryLogs
    .filter((log) => log.userId === userId)
    .sort((a, b) => b.date.localeCompare(a.date));
}

export function findRecoveryLogByUserIdAndDate(
  userId: string,
  date: string
): RecoveryLogRecord | undefined {
  const db = readDbShared();
  return db.recoveryLogs.find((log) => log.userId === userId && log.date === date);
}

export function saveRecoveryLog(log: RecoveryLogRecord) {
  const db = readDb();
  const index = db.recoveryLogs.findIndex(
    (l) => l.userId === log.userId && l.date === log.date
  );

  if (index === -1) {
    db.recoveryLogs.push(log);
  } else {
    db.recoveryLogs[index] = log;
  }

  writeDb(db);
}

export function findWaterLogByUserIdAndDate(userId: string, date: string): WaterLogRecord | undefined {
  const db = readDbShared();
  return db.waterLogs.find((log) => log.userId === userId && log.date === date);
}

export function saveWaterLog(log: WaterLogRecord) {
  const db = readDb();
  const index = db.waterLogs.findIndex((l) => l.userId === log.userId && l.date === log.date);

  if (index === -1) {
    db.waterLogs.push(log);
  } else {
    db.waterLogs[index] = log;
  }

  writeDb(db);
}

// The readiness trend chart only ever looks back 14 days, so anything older
// than that is dead weight with no UI that reads it — this keeps
// recoveryLogs from growing forever with rows nothing displays.
export function purgeOldRecoveryLogs(olderThanDays: number): number {
  const db = readDb();
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - olderThanDays);
  const cutoffISO = cutoff.toISOString().slice(0, 10);
  const before = db.recoveryLogs.length;

  db.recoveryLogs = db.recoveryLogs.filter((log) => log.date >= cutoffISO);

  writeDb(db);
  return before - db.recoveryLogs.length;
}

export function findMessagesByMemberId(memberId: string): MessageRecord[] {
  const db = readDbShared();
  return db.messages
    .filter((message) => message.memberId === memberId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function createMessage(message: MessageRecord) {
  const db = readDb();
  db.messages.push(message);
  writeDb(db);
}

// ─── Community (follow / feed / leaderboard) ────────────────────────────

export function followUser(followerId: string, followingId: string): void {
  const db = readDb();
  if (db.follows.some((f) => f.followerId === followerId && f.followingId === followingId)) return;
  db.follows.push({ id: randomUUID(), followerId, followingId, createdAt: new Date().toISOString() });
  writeDb(db);
}

export function unfollowUser(followerId: string, followingId: string): void {
  const db = readDb();
  db.follows = db.follows.filter((f) => !(f.followerId === followerId && f.followingId === followingId));
  writeDb(db);
}

/** Removes any follow between two members in both directions (used when one blocks the other). */
export function removeFollowsBetween(a: string, b: string): void {
  const db = readDb();
  db.follows = db.follows.filter(
    (f) => !((f.followerId === a && f.followingId === b) || (f.followerId === b && f.followingId === a))
  );
  writeDb(db);
}

/** Ids of members whose block list contains this user (they blocked this user). */
export function findUserIdsBlocking(userId: string): string[] {
  return readDbShared()
    .profiles.filter((p) => p.blockedUserIds?.includes(userId))
    .map((p) => p.userId);
}

export function isFollowing(followerId: string, followingId: string): boolean {
  return readDbShared().follows.some((f) => f.followerId === followerId && f.followingId === followingId);
}

export function findFollowingIds(userId: string): string[] {
  return readDbShared().follows.filter((f) => f.followerId === userId).map((f) => f.followingId);
}

export function findFollowerIds(userId: string): string[] {
  return readDbShared().follows.filter((f) => f.followingId === userId).map((f) => f.followerId);
}

export function findCommunityPrivacyByUserId(userId: string): CommunityPrivacyRecord | undefined {
  return readDbShared().communityPrivacy.find((p) => p.userId === userId);
}

export function saveCommunityPrivacy(prefs: CommunityPrivacyRecord): void {
  const db = readDb();
  const index = db.communityPrivacy.findIndex((p) => p.userId === prefs.userId);
  if (index === -1) db.communityPrivacy.push(prefs);
  else db.communityPrivacy[index] = prefs;
  writeDb(db);
}

// ─── Community groups ──────────────────────────────────────────────────────
// Limits live here so the check and the write happen in ONE read-modify-write (no window for two requests to both slip past a cap).
export const MAX_GROUPS_PER_ORGANISER = 5;
export const MAX_MEMBERS_PER_GROUP = 50;

export function findGroupById(id: string): GroupRecord | undefined {
  return readDbShared().groups.find((g) => g.id === id && !g.closedAt);
}

export function findGroupByInviteCode(code: string): GroupRecord | undefined {
  return readDbShared().groups.find((g) => g.inviteCode === code && !g.closedAt);
}

export function findOpenGroupsForUser(userId: string): GroupRecord[] {
  const db = readDbShared();
  const ids = new Set(db.groupMembers.filter((m) => m.userId === userId).map((m) => m.groupId));
  return db.groups.filter((g) => ids.has(g.id) && !g.closedAt).sort((a, b) => a.name.localeCompare(b.name));
}

export function findGroupMembers(groupId: string): GroupMemberRecord[] {
  return readDbShared()
    .groupMembers.filter((m) => m.groupId === groupId)
    .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt));
}

/** Creates a group (and the organiser's own member row) unless the organiser already has the maximum open groups. */
export function createGroupIfUnderLimit(group: GroupRecord): { ok: true } | { ok: false; reason: "limit" } {
  const db = readDb();
  if (db.groups.filter((g) => g.organiserId === group.organiserId && !g.closedAt).length >= MAX_GROUPS_PER_ORGANISER) {
    return { ok: false, reason: "limit" };
  }
  db.groups.push(group);
  db.groupMembers.push({ id: `${group.id}:${group.organiserId}`, groupId: group.id, userId: group.organiserId, joinedAt: group.createdAt });
  writeDb(db);
  return { ok: true };
}

/** Adds a member unless the group is closed, missing, or full. Joining twice is a no-op that still reports ok. */
export function addGroupMemberIfRoom(groupId: string, userId: string, now: string): { ok: true } | { ok: false; reason: "missing" | "full" } {
  const db = readDb();
  const group = db.groups.find((g) => g.id === groupId && !g.closedAt);
  if (!group) return { ok: false, reason: "missing" };
  if (db.groupMembers.some((m) => m.groupId === groupId && m.userId === userId)) return { ok: true };
  if (db.groupMembers.filter((m) => m.groupId === groupId).length >= MAX_MEMBERS_PER_GROUP) return { ok: false, reason: "full" };
  db.groupMembers.push({ id: `${groupId}:${userId}`, groupId, userId, joinedAt: now });
  writeDb(db);
  return { ok: true };
}

export function removeGroupMember(groupId: string, userId: string): boolean {
  const db = readDb();
  const before = db.groupMembers.length;
  db.groupMembers = db.groupMembers.filter((m) => !(m.groupId === groupId && m.userId === userId));
  if (db.groupMembers.length === before) return false;
  writeDb(db);
  return true;
}

// ─── Gym community ─────────────────────────────────────────────────────────
const sameGymId = (a: string | null | undefined, b: string | null | undefined) => (a ?? null) === (b ?? null);

/** Newest first, removed posts excluded. `before` is an ISO createdAt cursor for the next page. */
export function findGymPosts(gymId: string | null, limit: number, before?: string): GymPostRecord[] {
  return readDbShared()
    .gymPosts.filter((p) => sameGymId(p.gymId, gymId) && !p.removedAt && (!before || p.createdAt < before))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit);
}

export function findGymPostById(id: string): GymPostRecord | undefined {
  return readDbShared().gymPosts.find((p) => p.id === id);
}

export function createGymPost(post: GymPostRecord): void {
  const db = readDb();
  db.gymPosts.push(post);
  writeDb(db);
}

/** Posts by one author since an ISO time (for the daily posting limit), counting removed ones too. */
export function countGymPostsByAuthorSince(authorId: string, sinceISO: string): number {
  return readDbShared().gymPosts.filter((p) => p.authorId === authorId && p.createdAt >= sinceISO).length;
}

export function removeGymPost(id: string, byId: string, now: string): boolean {
  const db = readDb();
  const post = db.gymPosts.find((p) => p.id === id && !p.removedAt);
  if (!post) return false;
  post.removedAt = now;
  post.removedById = byId;
  writeDb(db);
  return true;
}

export function findGymCommentsByPostId(postId: string): GymCommentRecord[] {
  return readDbShared()
    .gymComments.filter((c) => c.postId === postId && !c.removedAt)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function findGymCommentById(id: string): GymCommentRecord | undefined {
  return readDbShared().gymComments.find((c) => c.id === id);
}

export function countGymComments(postId: string): number {
  return readDbShared().gymComments.filter((c) => c.postId === postId && !c.removedAt).length;
}

export function createGymComment(comment: GymCommentRecord): void {
  const db = readDb();
  db.gymComments.push(comment);
  writeDb(db);
}

export function removeGymComment(id: string, now: string): boolean {
  const db = readDb();
  const comment = db.gymComments.find((c) => c.id === id && !c.removedAt);
  if (!comment) return false;
  comment.removedAt = now;
  writeDb(db);
  return true;
}

export function createGymReport(report: GymReportRecord): void {
  const db = readDb();
  db.gymReports.push(report);
  writeDb(db);
}

export function findGymReports(gymId: string | null, status?: GymReportRecord["status"]): GymReportRecord[] {
  return readDbShared()
    .gymReports.filter((r) => sameGymId(r.gymId, gymId) && (!status || r.status === status))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function findGymReportById(id: string): GymReportRecord | undefined {
  return readDbShared().gymReports.find((r) => r.id === id);
}

/** True if this reporter already has an open report on the target (so a double tap doesn't queue two). */
export function hasOpenGymReport(reporterId: string, targetType: GymReportRecord["targetType"], targetId: string): boolean {
  return readDbShared().gymReports.some((r) => r.reporterId === reporterId && r.targetType === targetType && r.targetId === targetId && r.status === "open");
}

export function resolveGymReport(id: string, status: "resolved" | "dismissed", byId: string, now: string): boolean {
  const db = readDb();
  const report = db.gymReports.find((r) => r.id === id && r.status === "open");
  if (!report) return false;
  report.status = status;
  report.resolvedById = byId;
  report.resolvedAt = now;
  writeDb(db);
  return true;
}

// ─── Community challenges ──────────────────────────────────────────────────
export function findChallengesByScope(scopeType: ChallengeRecord["scopeType"], scopeId: string): ChallengeRecord[] {
  return readDbShared()
    .challenges.filter((c) => c.scopeType === scopeType && c.scopeId === scopeId)
    .sort((a, b) => b.startDate.localeCompare(a.startDate) || b.createdAt.localeCompare(a.createdAt));
}

/** Every challenge, newest start first (for the job that announces challenges starting and ending). */
export function findAllChallenges(): ChallengeRecord[] {
  return [...readDbShared().challenges].sort((a, b) => b.startDate.localeCompare(a.startDate));
}

/** Every live account in one gym, members and staff (null = the primary gym). */
export function findUsersInGym(gymId: string | null): StoredUser[] {
  return readDbShared().users.filter((u) => !u.archivedAt && sameGymId(u.gymId, gymId));
}

/** The live accounts of members in one gym (null = the primary gym). */
export function findMembersInGym(gymId: string | null): StoredUser[] {
  return readDbShared().users.filter((u) => u.role === "member" && !u.archivedAt && sameGymId(u.gymId, gymId));
}

export function findChallengeById(id: string): ChallengeRecord | undefined {
  return readDbShared().challenges.find((c) => c.id === id);
}

/** Creates a challenge unless the scope already has `maxOpen` open ones (not canceled, not yet over): check and write in one read-modify-write. */
export function createChallengeIfUnderLimit(challenge: ChallengeRecord, maxOpen: number, todayISO: string): { ok: true } | { ok: false; reason: "limit" } {
  const db = readDb();
  const open = db.challenges.filter(
    (c) => c.scopeType === challenge.scopeType && c.scopeId === challenge.scopeId && !c.canceledAt && c.endDate >= todayISO
  ).length;
  if (open >= maxOpen) return { ok: false, reason: "limit" };
  db.challenges.push(challenge);
  writeDb(db);
  return { ok: true };
}

export function cancelChallenge(id: string, now: string): boolean {
  const db = readDb();
  const challenge = db.challenges.find((c) => c.id === id && !c.canceledAt);
  if (!challenge) return false;
  challenge.canceledAt = now;
  writeDb(db);
  return true;
}

export function closeGroup(groupId: string, now: string): boolean {
  const db = readDb();
  const group = db.groups.find((g) => g.id === groupId && !g.closedAt);
  if (!group) return false;
  group.closedAt = now;
  writeDb(db);
  return true;
}

export function findCommentsByWorkoutSessionId(workoutSessionId: string): CommentRecord[] {
  return readDbShared()
    .workoutComments.filter((c) => c.workoutSessionId === workoutSessionId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function findCommentById(id: string): CommentRecord | undefined {
  return readDbShared().workoutComments.find((c) => c.id === id);
}

export function countCommentsByWorkoutSessionId(workoutSessionId: string): number {
  return readDbShared().workoutComments.filter((c) => c.workoutSessionId === workoutSessionId).length;
}

export function createComment(comment: CommentRecord): void {
  const db = readDb();
  db.workoutComments.push(comment);
  writeDb(db);
}

// Also removes any reports filed against this comment — a report pointing
// at a since-deleted comment has nothing left to review (see the staff
// resolve route, which calls this for the "remove the comment" action).
export function deleteComment(id: string): void {
  const db = readDb();
  db.workoutComments = db.workoutComments.filter((c) => c.id !== id);
  db.commentReports = db.commentReports.filter((r) => r.commentId !== id);
  writeDb(db);
}

export function countLikesByWorkoutSessionId(workoutSessionId: string): number {
  return readDbShared().workoutLikes.filter((l) => l.workoutSessionId === workoutSessionId).length;
}

export function hasLikedWorkoutSession(userId: string, workoutSessionId: string): boolean {
  return readDbShared().workoutLikes.some((l) => l.userId === userId && l.workoutSessionId === workoutSessionId);
}

// Returns the new state: true if this call added a like, false if it removed one.
export function toggleWorkoutLike(userId: string, workoutSessionId: string): boolean {
  const db = readDb();
  const index = db.workoutLikes.findIndex((l) => l.userId === userId && l.workoutSessionId === workoutSessionId);
  if (index === -1) {
    db.workoutLikes.push({ id: randomUUID(), userId, workoutSessionId, createdAt: new Date().toISOString() });
    writeDb(db);
    return true;
  }
  db.workoutLikes.splice(index, 1);
  writeDb(db);
  return false;
}

export function createCommentReport(report: CommentReportRecord): void {
  const db = readDb();
  db.commentReports.push(report);
  writeDb(db);
}

export function findAllCommentReports(): CommentReportRecord[] {
  return [...readDbShared().commentReports].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function findCommentReportById(id: string): CommentReportRecord | undefined {
  return readDbShared().commentReports.find((r) => r.id === id);
}

export function saveCommentReport(report: CommentReportRecord): void {
  const db = readDb();
  const index = db.commentReports.findIndex((r) => r.id === report.id);
  if (index !== -1) db.commentReports[index] = report;
  writeDb(db);
}

export interface MessageThreadSummary {
  memberId: string;
  lastMessage: MessageRecord;
  unreadFromMemberCount: number;
}

// One row per member who has ever messaged/been messaged, newest thread
// first — the staff-facing inbox (previously the only way to notice a new
// member message was to open that member's profile and scroll down).
export function findMessageThreadSummaries(): MessageThreadSummary[] {
  const db = readDbShared();
  const byMember = new Map<string, MessageRecord[]>();

  for (const message of db.messages) {
    const list = byMember.get(message.memberId);
    if (list) list.push(message);
    else byMember.set(message.memberId, [message]);
  }

  const summaries: MessageThreadSummary[] = [];
  for (const [memberId, thread] of byMember) {
    thread.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    summaries.push({
      memberId,
      lastMessage: thread[thread.length - 1],
      unreadFromMemberCount: thread.filter((m) => m.senderRole === "member" && m.readAt === null)
        .length,
    });
  }

  return summaries.sort((a, b) => b.lastMessage.createdAt.localeCompare(a.lastMessage.createdAt));
}

export function countUnreadMessagesForStaff(): number {
  const db = readDbShared();
  return db.messages.filter((m) => m.senderRole === "member" && m.readAt === null).length;
}

// Called when staff open a member's thread — mirrors markAllNotificationsRead.
export function markMemberMessagesReadByStaff(memberId: string) {
  const db = readDb();
  const now = new Date().toISOString();
  let changed = false;
  for (const m of db.messages) {
    if (m.memberId === memberId && m.senderRole === "member" && m.readAt === null) {
      m.readAt = now;
      changed = true;
    }
  }
  if (changed) writeDb(db);
}

// Active states — the entry is still relevant to capacity and queue position.
// Terminal states (accepted, rejected, expired, removed) are kept for audit
// and purged later by the cleanup job.
const ACTIVE_OFFER_STATES: WaitlistOfferState[] = ["queued", "offered"];

// FIFO order — first to join is first in line for a spot offer.
// Returns only active (queued | offered) entries; terminal entries are
// excluded so members can re-join after a rejection or expiry.
export function findWaitlistEntriesByClassId(classId: string): WaitlistEntryRecord[] {
  const db = readDbShared();
  return db.waitlistEntries
    .filter(
      (entry) => entry.classId === classId && ACTIVE_OFFER_STATES.includes(entry.offerState)
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

// Active entries for a user (queued or offered only).
export function findWaitlistEntriesByUserId(userId: string): WaitlistEntryRecord[] {
  const db = readDbShared();
  return db.waitlistEntries.filter(
    (entry) => entry.userId === userId && ACTIVE_OFFER_STATES.includes(entry.offerState)
  );
}

// Active entry for a specific class + user (excludes terminal states so
// members can re-join after a rejection or expiry).
export function findWaitlistEntryByClassAndUser(
  classId: string,
  userId: string
): WaitlistEntryRecord | undefined {
  const db = readDbShared();
  return db.waitlistEntries.find(
    (entry) =>
      entry.classId === classId &&
      entry.userId === userId &&
      ACTIVE_OFFER_STATES.includes(entry.offerState)
  );
}

// Look up any entry by id regardless of state (needed for the respond endpoint).
export function findWaitlistEntryById(id: string): WaitlistEntryRecord | undefined {
  const db = readDbShared();
  return db.waitlistEntries.find((entry) => entry.id === id);
}

export function createWaitlistEntry(entry: WaitlistEntryRecord) {
  const db = readDb();
  db.waitlistEntries.push(entry);
  writeDb(db);
}

// In-place update for state transitions (queued → offered → terminal).
export function saveWaitlistEntry(entry: WaitlistEntryRecord) {
  const db = readDb();
  const index = db.waitlistEntries.findIndex((e) => e.id === entry.id);
  if (index === -1) {
    db.waitlistEntries.push(entry);
  } else {
    db.waitlistEntries[index] = entry;
  }
  writeDb(db);
}

// Physical deletion — only used by the cleanup job to purge terminal records
// for classes that have already started.
export function deleteWaitlistEntry(id: string) {
  const db = readDb();
  db.waitlistEntries = db.waitlistEntries.filter((entry) => entry.id !== id);
  writeDb(db);
}

// Returns ALL entries across all states — used by the cleanup job so it can
// purge terminal records for past classes.
export function findAllWaitlistEntries(): WaitlistEntryRecord[] {
  const db = readDbShared();
  return db.waitlistEntries;
}

export function findAllSubscriptions(): SubscriptionRecord[] {
  const db = readDbShared();
  return db.subscriptions;
}

// Purges reset tokens past their expiry, independent of consumeResetToken's
// lazy on-read cleanup — useful as an explicit periodic housekeeping job.
// Returns the number removed.
export function purgeExpiredResetTokens(): number {
  const db = readDb();
  const now = new Date().toISOString();
  const before = db.resetTokens.length;

  db.resetTokens = db.resetTokens.filter((entry) => entry.expiresAt > now);

  writeDb(db);
  return before - db.resetTokens.length;
}

export function createContactInquiry(input: {
  name: string;
  email: string;
  phone: string | null;
  message: string;
}): ContactInquiryRecord {
  const db = readDb();
  const record: ContactInquiryRecord = {
    id: randomUUID(),
    ...input,
    createdAt: new Date().toISOString(),
  };

  db.contactInquiries.push(record);
  writeDb(db);

  return record;
}

export function findContactInquiries(): ContactInquiryRecord[] {
  const db = readDbShared();
  return db.contactInquiries.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function createResetToken(userId: string): { token: string; expiresAt: string } {
  const db = readDb();
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS).toISOString();

  db.resetTokens.push({
    tokenHash: hashToken(token),
    userId,
    expiresAt,
    createdAt: new Date().toISOString(),
  });

  writeDb(db);

  return { token, expiresAt };
}

export function consumeResetToken(token: string): string | undefined {
  const db = readDb();
  const now = new Date().toISOString();

  // Drop expired tokens before checking the submitted one.
  db.resetTokens = db.resetTokens.filter((entry) => entry.expiresAt > now);

  const tokenHash = hashToken(token);
  const match = db.resetTokens.find((entry) => entry.tokenHash === tokenHash);

  if (!match) {
    writeDb(db);
    return undefined;
  }

  const { userId } = match;

  // A successful reset invalidates every other outstanding token for this user.
  db.resetTokens = db.resetTokens.filter((entry) => entry.userId !== userId);

  writeDb(db);

  return userId;
}

// ─── Mobile → web session handoff ───────────────────────────────────────
// See MobileHandoffTokenRecord above — same shape as the reset-token pair
// just above, minted fresh for every handoff rather than reused.

export function createMobileHandoffToken(userId: string): { token: string; expiresAt: string } {
  const db = readDb();
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + MOBILE_HANDOFF_TOKEN_TTL_MS).toISOString();

  db.mobileHandoffTokens.push({
    tokenHash: hashToken(token),
    userId,
    expiresAt,
    createdAt: new Date().toISOString(),
  });

  writeDb(db);

  return { token, expiresAt };
}

export function consumeMobileHandoffToken(token: string): string | undefined {
  const db = readDb();
  const now = new Date().toISOString();

  // Drop expired tokens before checking the submitted one.
  db.mobileHandoffTokens = db.mobileHandoffTokens.filter((entry) => entry.expiresAt > now);

  const tokenHash = hashToken(token);
  const match = db.mobileHandoffTokens.find((entry) => entry.tokenHash === tokenHash);

  if (!match) {
    writeDb(db);
    return undefined;
  }

  // Single-use — remove just this entry (unlike a reset token, there's no
  // reason another outstanding handoff token for the same user would be
  // stale/dangerous, so siblings are left alone).
  db.mobileHandoffTokens = db.mobileHandoffTokens.filter((entry) => entry.tokenHash !== tokenHash);

  writeDb(db);

  return match.userId;
}

// ─── Email change ───────────────────────────────────────────────────────

export function createEmailChangeToken(userId: string, newEmail: string): { token: string; expiresAt: string } {
  const db = readDb();
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + EMAIL_CHANGE_TOKEN_TTL_MS).toISOString();

  // Requesting again supersedes any earlier outstanding request for this
  // user — only the most recent link should ever work.
  db.emailChangeRequests = db.emailChangeRequests.filter((entry) => entry.userId !== userId);

  db.emailChangeRequests.push({
    tokenHash: hashToken(token),
    userId,
    newEmail: newEmail.toLowerCase(),
    expiresAt,
    createdAt: new Date().toISOString(),
  });

  writeDb(db);

  return { token, expiresAt };
}

// Validates the token and, if it's still live, swaps the account's email in
// the same write — returns the new email on success so the caller can
// confirm it back to the client without a second read.
export function consumeEmailChangeToken(token: string): string | undefined {
  const db = readDb();
  const now = new Date().toISOString();

  db.emailChangeRequests = db.emailChangeRequests.filter((entry) => entry.expiresAt > now);

  const tokenHash = hashToken(token);
  const match = db.emailChangeRequests.find((entry) => entry.tokenHash === tokenHash);

  if (!match) {
    writeDb(db);
    return undefined;
  }

  const { userId, newEmail } = match;
  db.emailChangeRequests = db.emailChangeRequests.filter((entry) => entry.userId !== userId);

  const user = db.users.find((u) => u.id === userId);
  if (!user) {
    writeDb(db);
    return undefined;
  }

  user.email = newEmail;
  user.updatedAt = now;

  const profile = db.profiles.find((p) => p.userId === userId);
  if (profile) profile.email = newEmail;

  writeDb(db);

  return newEmail;
}

// ─── Tier invites ───────────────────────────────────────────────────────

export function createInvite(input: {
  email: string;
  tier: "app_subscription" | "membership";
  invitedByStaffId: string;
}): { invite: InviteRecord; token: string } {
  const db = readDb();
  const token = randomBytes(32).toString("hex");
  const now = new Date().toISOString();

  const invite: InviteRecord = {
    id: randomUUID(),
    email: input.email.toLowerCase(),
    tier: input.tier,
    tokenHash: hashToken(token),
    status: "pending",
    invitedByStaffId: input.invitedByStaffId,
    createdAt: now,
    expiresAt: new Date(Date.now() + INVITE_TOKEN_TTL_MS).toISOString(),
    redeemedAt: null,
    redeemedByUserId: null,
  };

  db.invites.push(invite);
  writeDb(db);

  return { invite, token };
}

export function findInvites(): InviteRecord[] {
  return readDbShared().invites.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function findInviteById(id: string): InviteRecord | undefined {
  return readDbShared().invites.find((i) => i.id === id);
}

// Marks any pending invite past its expiry as "expired" — lazy, on-read
// cleanup, same shape as consumeResetToken. Returns the number changed.
function expireStaleInvites(db: Database): boolean {
  const now = new Date().toISOString();
  let changed = false;
  db.invites = db.invites.map((invite) => {
    if (invite.status === "pending" && invite.expiresAt <= now) {
      changed = true;
      return { ...invite, status: "expired" as const };
    }
    return invite;
  });
  return changed;
}

// Looks up an invite by its raw (unhashed) token — used on the redemption
// page before the member has necessarily signed in/up. Returns the invite
// regardless of status, so the caller can show a clear "expired"/"already
// used" message rather than a generic not-found.
export function findInviteByToken(token: string): InviteRecord | undefined {
  const db = readDb();
  if (expireStaleInvites(db)) writeDb(db);
  return db.invites.find((invite) => invite.tokenHash === hashToken(token));
}

export function redeemInvite(inviteId: string, redeemedByUserId: string): InviteRecord | undefined {
  const db = readDb();
  expireStaleInvites(db);

  const invite = db.invites.find((i) => i.id === inviteId);
  if (!invite || invite.status !== "pending") {
    writeDb(db);
    return undefined;
  }

  invite.status = "redeemed";
  invite.redeemedAt = new Date().toISOString();
  invite.redeemedByUserId = redeemedByUserId;
  writeDb(db);

  return invite;
}

export function revokeInvite(inviteId: string): boolean {
  const db = readDb();
  const invite = db.invites.find((i) => i.id === inviteId);
  if (!invite || invite.status !== "pending") return false;

  invite.status = "revoked";
  writeDb(db);
  return true;
}

const MAX_STORED_JOB_RUNS = 200;

export function createJobRun(run: JobRunRecord) {
  const db = readDb();
  db.jobRuns.push(run);

  // Keep storage bounded — this is operational history, not an audit log.
  if (db.jobRuns.length > MAX_STORED_JOB_RUNS) {
    db.jobRuns = db.jobRuns.slice(db.jobRuns.length - MAX_STORED_JOB_RUNS);
  }

  writeDb(db);
}

export function findRecentJobRuns(limit: number): JobRunRecord[] {
  const db = readDbShared();
  return [...db.jobRuns].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, limit);
}

// AI coach-routing redirect events — same append-only, capped-array shape as
// jobRuns above. Deliberately minimal (see AiRedirectEventRecord) and
// deliberately not an audit log: only the direction and a timestamp, kept
// bounded, for later aggregate review (see scripts/ai-redirect-summary.mjs).
const MAX_STORED_AI_REDIRECT_EVENTS = 1000;

export function createAiRedirectEvent(event: AiRedirectEventRecord): void {
  const db = readDb();
  db.aiRedirectEvents.push(event);

  if (db.aiRedirectEvents.length > MAX_STORED_AI_REDIRECT_EVENTS) {
    db.aiRedirectEvents = db.aiRedirectEvents.slice(
      db.aiRedirectEvents.length - MAX_STORED_AI_REDIRECT_EVENTS
    );
  }

  writeDb(db);
}

export function findAllAiRedirectEvents(): AiRedirectEventRecord[] {
  return readDbShared().aiRedirectEvents;
}

// Revenue ledger — deliberately append-only with NO cap (see
// RevenueEventRecord). createRevenueEvent is idempotent per (provider,
// providerRef): callers should check findRevenueEventByProviderRef first so
// a webhook retry, or a second event type for the same charge, can't
// double-record the same payment.
export function createRevenueEvent(event: RevenueEventRecord): void {
  const db = readDb();
  db.revenueEvents.push(event);
  writeDb(db);
}

export function findRevenueEventByProviderRef(
  provider: BillingProvider,
  providerRef: string
): RevenueEventRecord | undefined {
  return readDbShared().revenueEvents.find(
    (e) => e.provider === provider && e.providerRef === providerRef
  );
}

export function findAllRevenueEvents(): RevenueEventRecord[] {
  return readDbShared().revenueEvents;
}

// AI usage ledger — append-only, uncapped (see AiUsageLogRecord). One entry
// per real API call, written right after the response comes back so the
// logged tokens are exactly what was billed, never an estimate.
export function createAiUsageLog(log: AiUsageLogRecord): void {
  const db = readDb();
  db.aiUsageLogs.push(log);
  writeDb(db);
}

// What a member has spent against one allowance. A trial's total is for the whole trial (windowMs null): nothing replenishes it. The others are a rolling window.
// A row with no tag (written before allowances existed) counts toward every allowance except the trial's.
export function aiSpendUsd(logs: readonly AiUsageLogRecord[], userId: string, kind: AiAllowanceKind, windowMs: number | null, nowMs: number): number {
  const since = windowMs === null ? -Infinity : nowMs - windowMs;
  let total = 0;
  for (const l of logs) {
    if (l.userId !== userId) continue;
    if (l.allowanceKind !== kind && !(l.allowanceKind === undefined && kind !== "trial")) continue;
    if (new Date(l.createdAt).getTime() < since) continue;
    total += l.costUsd;
  }
  return total;
}

// The shared pool for one kind (the staff features): every user's use of that kind counts together.
export function aiPoolSpendUsd(logs: readonly AiUsageLogRecord[], kind: AiAllowanceKind, windowMs: number | null, nowMs: number): number {
  const since = windowMs === null ? -Infinity : nowMs - windowMs;
  let total = 0;
  for (const l of logs) {
    if (l.allowanceKind !== kind) continue;
    if (new Date(l.createdAt).getTime() < since) continue;
    total += l.costUsd;
  }
  return total;
}

// "budget": the member's own cap (or the staff pool); "pool": this kind's shared class pool; "ceiling": the app-wide emergency ceiling, counting the paid
// pool's unused remainder when the caller is not a paid subscriber.
export type ReserveAiBudgetResult = { ok: true; id: string } | { ok: false; limit: "budget" | "daily" | "pool" | "ceiling"; spentUsd: number; heldUsd: number };

const AI_POOL_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

// Spent (rolling window) plus currently held, for a set of kinds, across ALL users. The one measure the class pools, the paid reserve and the ceiling share.
function aiClassTotalsUsd(
  logs: readonly AiUsageLogRecord[],
  holds: readonly AiReservationRecord[],
  kinds: readonly AiAllowanceKind[] | null,
  nowMs: number,
  windowMs: number = AI_POOL_WINDOW_MS
): { spentUsd: number; heldUsd: number } {
  const since = nowMs - windowMs;
  const inKinds = (k: AiAllowanceKind | undefined) => kinds === null || (k !== undefined && kinds.includes(k));
  const spentUsd = logs.filter((l) => inKinds(l.allowanceKind) && new Date(l.createdAt).getTime() >= since).reduce((s, l) => s + l.costUsd, 0);
  const heldUsd = holds.filter((r) => inKinds(r.kind)).reduce((s, r) => s + r.reservedUsd, 0);
  return { spentUsd, heldUsd };
}

export interface TrialHeadroomConfig {
  /** One trial's whole AI allowance (AI_ALLOWANCE_TRIAL_USD). */
  perTrialUsd: number;
  trialPoolUsd: number;
  paidPoolUsd: number;
  ceilingUsd: number;
  /** Whether a digital entitlement is live right now (lib/digital-entitlement.ts isDigitalEntitlementLive): passed in so this module does not import it. */
  isLiveEntitlement: (e: DigitalEntitlementRecord, nowMs: number) => boolean;
}

export type TrialHeadroom = { ok: true } | { ok: false; reason: "pool_full" | "ceiling_reached" };

// Whether ONE MORE full trial allowance fits, counting everything already owed: what each live trial is still entitled to, and every live slot of someone who does
// not yet hold a trial. Pure over a datastore snapshot, so reserveTrialSlot can run it inside its one atomic turn.
function trialHeadroomIn(
  db: Pick<Database, "aiUsageLogs" | "aiReservations" | "aiTrialSlots" | "digitalEntitlements">,
  cfg: TrialHeadroomConfig,
  nowMs: number,
  forUserId: string | null
): TrialHeadroom {
  const live = db.aiReservations.filter((r) => new Date(r.expiresAt).getTime() > nowMs);
  const expired = db.aiReservations.filter((r) => new Date(r.expiresAt).getTime() <= nowMs).map(abandonedCharge);
  const logs = [...db.aiUsageLogs, ...expired];

  const trialUsers = new Set<string>();
  let committed = 0;
  for (const e of db.digitalEntitlements) {
    if (e.trial !== true || e.source === "staff_grant" || !cfg.isLiveEntitlement(e, nowMs) || trialUsers.has(e.userId)) continue;
    trialUsers.add(e.userId);
    committed += Math.max(0, cfg.perTrialUsd - aiSpendUsd(logs, e.userId, "trial", null, nowMs));
  }
  const slotUsers = new Set<string>();
  for (const s of db.aiTrialSlots) {
    if (new Date(s.expiresAt).getTime() <= nowMs || s.userId === forUserId || trialUsers.has(s.userId) || slotUsers.has(s.userId)) continue;
    slotUsers.add(s.userId);
    committed += cfg.perTrialUsd;
  }

  const trialClass = aiClassTotalsUsd(logs, live, ["trial", "free"], nowMs);
  if (cfg.trialPoolUsd - trialClass.spentUsd - trialClass.heldUsd - committed + 1e-9 < cfg.perTrialUsd) return { ok: false, reason: "pool_full" };
  const all = aiClassTotalsUsd(logs, live, null, nowMs);
  const paid = aiClassTotalsUsd(logs, live, ["paid"], nowMs);
  const paidRemainder = Math.max(0, cfg.paidPoolUsd - paid.spentUsd - paid.heldUsd);
  if (cfg.ceilingUsd - all.spentUsd - all.heldUsd - paidRemainder - committed + 1e-9 < cfg.perTrialUsd) return { ok: false, reason: "ceiling_reached" };
  return { ok: true };
}

/** Advisory: could one more trial be honoured right now? (The catalog uses this; reserveTrialSlot is the guarantee.) */
export function aiTrialHeadroom(cfg: TrialHeadroomConfig, nowMs: number = Date.now()): TrialHeadroom {
  return trialHeadroomIn(readDbShared(), cfg, nowMs, null);
}

export type ReserveTrialSlotResult = { ok: true; slotId: string; expiresAt: string } | { ok: false; reason: "pool_full" | "ceiling_reached" };

// ATOMIC, across processes, and the datastore lock is held only for this one synchronous turn (no store or network call happens inside it; the member's store
// sheet opens AFTERWARDS). Two simultaneous starts cannot both be granted the last place. Idempotent per member: asking again while a live slot exists returns
// it. An abandoned checkout needs no cleanup: the slot simply expires.
export function reserveTrialSlot(input: TrialHeadroomConfig & { userId: string; ttlMs: number; nowMs?: number }): ReserveTrialSlotResult {
  const now = input.nowMs ?? Date.now();
  const db = readDb();
  const mine = db.aiTrialSlots.find((s) => s.userId === input.userId && new Date(s.expiresAt).getTime() > now);
  if (mine) return { ok: true, slotId: mine.id, expiresAt: mine.expiresAt };

  const headroom = trialHeadroomIn(db, input, now, input.userId);
  if (!headroom.ok) return headroom;

  const slot: AiTrialSlotRecord = { id: randomUUID(), userId: input.userId, createdAt: new Date(now).toISOString(), expiresAt: new Date(now + input.ttlMs).toISOString() };
  db.aiTrialSlots = [...db.aiTrialSlots.filter((s) => new Date(s.expiresAt).getTime() > now && s.userId !== input.userId), slot];
  writeDb(db);
  return { ok: true, slotId: slot.id, expiresAt: slot.expiresAt };
}

// Advisory view of the shared capacity (NOT a reservation): what each class has used over the rolling 30 days, holds included. Used to say whether a new trial
// could be honoured, and in diagnostics.
export function aiCapacitySnapshot(nowMs: number = Date.now()): {
  trialClass: { spentUsd: number; heldUsd: number };
  paid: { spentUsd: number; heldUsd: number };
  all: { spentUsd: number; heldUsd: number };
} {
  const db = readDbShared();
  const live = db.aiReservations.filter((r) => new Date(r.expiresAt).getTime() > nowMs);
  // Expired holds count as spent at their reserved maximum, exactly as reserveAiBudget will charge them.
  const logs = [...db.aiUsageLogs, ...db.aiReservations.filter((r) => new Date(r.expiresAt).getTime() <= nowMs).map(abandonedCharge)];
  return {
    trialClass: aiClassTotalsUsd(logs, live, ["trial", "free"], nowMs),
    paid: aiClassTotalsUsd(logs, live, ["paid"], nowMs),
    all: aiClassTotalsUsd(logs, live, null, nowMs),
  };
}

// A reservation that expired without being settled. The provider may still have completed that call, so it is charged at its reserved MAXIMUM (never released
// as if nothing happened), flagged as an estimate, and corrected by a late settle if one arrives.
function abandonedCharge(r: AiReservationRecord): AiUsageLogRecord {
  return {
    id: `abandoned:${r.id}`,
    userId: r.userId,
    feature: r.feature,
    model: "unknown (abandoned reservation)",
    inputTokens: 0,
    cacheWriteTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    costUsd: r.reservedUsd,
    allowanceKind: r.kind,
    estimated: true,
    abandonedReservationId: r.id,
    createdAt: r.createdAt,
  };
}

// ATOMIC, across processes: the check of what is spent and held and the insertion of the new hold are ONE datastore turn (one read, one write, no await between,
// the lock held for that turn only). Two requests, in one process or many, can never both be granted the same remaining budget. No network call happens
// inside it: the provider is called AFTER this returns and BEFORE settleAiReservation, with nothing held.
export function reserveAiBudget(input: {
  userId: string | null;
  feature: AiFeature;
  kind: AiAllowanceKind;
  reserveUsd: number;
  budgetUsd: number;
  windowMs: number | null;
  /** True for a shared pool (the staff features): every user's use of this kind counts together against the one budget. */
  pool?: boolean;
  /** A shared pool for a CLASS of kinds (all users together, rolling 30 days): e.g. trial+free, paid, complimentary. Null/absent: none. */
  classPool?: { kinds: readonly AiAllowanceKind[]; usd: number } | null;
  /** A tenant gym's own ceiling (lib/ai-gym-cap.ts): everything its users (members and staff) spend or hold over the rolling 30 days, together. Null/absent: none. */
  gymPool?: { gymId: string; usd: number; topUp?: { usdPerEur: number } } | null;
  /** The paid subscribers' pool. When set and this call is not a paid call, the pool's UNUSED remainder is kept out of reach: it is counted against the ceiling,
      so trials, staff, complimentary and free use can never consume capacity allocated to paid subscribers. Null/absent: no reserve. */
  protectPaidPoolUsd?: number | null;
  /** An app-wide EMERGENCY ceiling on ALL AI spending (every user, every kind) over ceilingWindowMs. Null/absent: none. Reaching it stops AI for everyone. */
  ceilingUsd?: number | null;
  ceilingWindowMs?: number;
  /** A member's cap over any rolling 24 hours (a share of their 30-day allowance), so nobody can use a month's AI in a day. Null/absent: none. */
  dailyBudgetUsd?: number | null;
  ttlMs: number;
  nowMs?: number;
}): ReserveAiBudgetResult {
  const now = input.nowMs ?? Date.now();
  const db = readDb();
  // Holds past their time limit are not released: each becomes a charge at its reserved maximum (see abandonedCharge), so a slow or lost call can never
  // free budget the provider may still bill.
  const live: AiReservationRecord[] = [];
  let changed = false;
  for (const r of db.aiReservations) {
    if (new Date(r.expiresAt).getTime() > now) live.push(r);
    else {
      db.aiUsageLogs.push(abandonedCharge(r));
      changed = true;
    }
  }
  db.aiReservations = live;

  const spentUsd = input.pool
    ? aiPoolSpendUsd(db.aiUsageLogs, input.kind, input.windowMs, now)
    : aiSpendUsd(db.aiUsageLogs, input.userId ?? "", input.kind, input.windowMs, now);
  const heldUsd = live.filter((r) => r.kind === input.kind && (input.pool || r.userId === input.userId)).reduce((s, r) => s + r.reservedUsd, 0);

  if (spentUsd + heldUsd + input.reserveUsd > input.budgetUsd + 1e-9) {
    if (changed) writeDb(db);
    return { ok: false, limit: "budget", spentUsd, heldUsd };
  }

  if (input.dailyBudgetUsd !== undefined && input.dailyBudgetUsd !== null && !input.pool) {
    const daySpent = aiSpendUsd(db.aiUsageLogs, input.userId ?? "", input.kind, 24 * 60 * 60 * 1000, now);
    if (daySpent + heldUsd + input.reserveUsd > input.dailyBudgetUsd + 1e-9) {
      if (changed) writeDb(db);
      return { ok: false, limit: "daily", spentUsd: daySpent, heldUsd };
    }
  }

  if (input.gymPool) {
    const gymUserIds = new Set(db.users.filter((u) => u.gymId === input.gymPool!.gymId).map((u) => u.id));
    const since = now - AI_POOL_WINDOW_MS;
    const gymSpent = db.aiUsageLogs.reduce((s, l) => (l.userId && gymUserIds.has(l.userId) && new Date(l.createdAt).getTime() >= since ? s + l.costUsd : s), 0);
    const gymHeld = live.reduce((s, r) => (r.userId && gymUserIds.has(r.userId) ? s + r.reservedUsd : s), 0);
    // Top-up credit (lib/ai-topup.ts) raises the gym's ceiling by what is still available plus what has already been used within the window (that use is still in gymSpent).
    const credit = input.gymPool.topUp
      ? creditState(db.aiTopUps.filter((t) => t.gymId === input.gymPool!.gymId), db.aiTopUpDraws.filter((d) => d.gymId === input.gymPool!.gymId), now, input.gymPool.topUp.usdPerEur, AI_POOL_WINDOW_MS)
      : null;
    const gymCeiling = input.gymPool.usd + (credit ? credit.availableUsd + credit.usedInWindowUsd : 0);
    if (gymSpent + gymHeld + input.reserveUsd > gymCeiling + 1e-9) {
      if (changed) writeDb(db);
      return { ok: false, limit: "pool", spentUsd: gymSpent, heldUsd: gymHeld };
    }
  }

  if (input.classPool) {
    const c = aiClassTotalsUsd(db.aiUsageLogs, live, input.classPool.kinds, now);
    if (c.spentUsd + c.heldUsd + input.reserveUsd > input.classPool.usd + 1e-9) {
      if (changed) writeDb(db);
      return { ok: false, limit: "pool", spentUsd: c.spentUsd, heldUsd: c.heldUsd };
    }
  }

  if (input.ceilingUsd !== undefined && input.ceilingUsd !== null) {
    const all = aiClassTotalsUsd(db.aiUsageLogs, live, null, now, input.ceilingWindowMs ?? AI_POOL_WINDOW_MS);
    let paidReserve = 0;
    if (input.protectPaidPoolUsd !== undefined && input.protectPaidPoolUsd !== null && input.kind !== "paid") {
      const paid = aiClassTotalsUsd(db.aiUsageLogs, live, ["paid"], now);
      paidReserve = Math.max(0, input.protectPaidPoolUsd - paid.spentUsd - paid.heldUsd);
    }
    if (all.spentUsd + all.heldUsd + paidReserve + input.reserveUsd > input.ceilingUsd + 1e-9) {
      if (changed) writeDb(db);
      return { ok: false, limit: "ceiling", spentUsd: all.spentUsd, heldUsd: all.heldUsd };
    }
  }

  const id = randomUUID();
  live.push({
    id,
    userId: input.userId,
    feature: input.feature,
    kind: input.kind,
    reservedUsd: input.reserveUsd,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + input.ttlMs).toISOString(),
  });
  db.aiReservations = live;
  writeDb(db);
  return { ok: true, id };
}

// Ends a hold and, in the SAME write, records what the call really cost (or an estimate when its outcome is unknown). Passing no log releases the hold with
// nothing recorded (the provider answered with an error, so nothing was billed). Safe to call twice.
// LATE settle: if the hold already expired it was charged at its reserved maximum (abandonedCharge); the real usage then REPLACES that charge (a call that
// finishes late is corrected to what it really cost; one the provider rejected is removed). Safe to call twice.
export function settleAiReservation(
  reservationId: string | null,
  log: AiUsageLogRecord | null,
  /** A tenant gym that can hold top-up credit: when this call takes the gym past its base allowance, the excess is recorded as drawn from credit (lib/ai-topup.ts). */
  gymCredit?: { gymId: string; baseUsd: number } | null
): void {
  const db = readDb();
  let hadHold = false;
  if (reservationId) {
    const before = db.aiReservations.length;
    db.aiReservations = db.aiReservations.filter((r) => r.id !== reservationId);
    hadHold = db.aiReservations.length !== before;
  }
  const abandoned = reservationId && !hadHold ? db.aiUsageLogs.findIndex((l) => l.abandonedReservationId === reservationId) : -1;
  if (abandoned >= 0) {
    if (log) db.aiUsageLogs[abandoned] = log;
    else db.aiUsageLogs.splice(abandoned, 1);
  } else if (log) {
    if (gymCredit && log.userId && db.aiTopUps.some((t) => t.gymId === gymCredit.gymId)) {
      // The gym's use over the rolling window BEFORE this call, then how much of this call goes beyond the base allowance: that part is paid from credit.
      const gymUserIds = new Set(db.users.filter((u) => u.gymId === gymCredit.gymId).map((u) => u.id));
      if (gymUserIds.has(log.userId)) {
        const at = new Date(log.createdAt).getTime();
        const since = at - AI_POOL_WINDOW_MS;
        const before = db.aiUsageLogs.reduce((s, l) => (l.userId && gymUserIds.has(l.userId) && new Date(l.createdAt).getTime() >= since ? s + l.costUsd : s), 0);
        const draw = overflowDrawUsd(before, log.costUsd, gymCredit.baseUsd);
        if (draw > 1e-12) db.aiTopUpDraws.push({ id: randomUUID(), gymId: gymCredit.gymId, usd: draw, createdAt: log.createdAt });
      }
    }
    db.aiUsageLogs.push(log);
  } else if (!hadHold) {
    return;
  }
  writeDb(db);
}

// AI allowance top-ups (lib/ai-topup.ts). Credit is added only when a payment is confirmed, once per payment (paymentRef), and is never edited afterwards.
export function addAiTopUp(topUp: AiTopUp): { created: boolean } {
  const db = readDb();
  if (db.aiTopUps.some((t) => t.paymentRef === topUp.paymentRef)) return { created: false };
  db.aiTopUps.push(topUp);
  writeDb(db);
  return { created: true };
}

export function findAiTopUpsByGymId(gymId: string): AiTopUp[] {
  return readDbShared().aiTopUps.filter((t) => t.gymId === gymId);
}

export function findAiTopUpDrawsByGymId(gymId: string): AiTopUpDraw[] {
  return readDbShared().aiTopUpDraws.filter((d) => d.gymId === gymId);
}

// The holds currently recorded (live and not yet pruned). For tests and diagnostics.
export function listAiReservations(): AiReservationRecord[] {
  return readDbShared().aiReservations;
}

export function findAiUsageLogsByUserId(userId: string): AiUsageLogRecord[] {
  return readDbShared().aiUsageLogs.filter((l) => l.userId === userId);
}

export function findAllAiUsageLogs(): AiUsageLogRecord[] {
  return readDbShared().aiUsageLogs;
}

export function getFinanceSettings(): FinanceSettings {
  return readDbShared().financeSettings;
}

export function saveFinanceSettings(settings: FinanceSettings): void {
  const db = readDb();
  db.financeSettings = settings;
  writeDb(db);
}

// Finance ledger — manual-entry rows (expenses, fees, and income sources
// with no webhook — see FinanceLedgerEntryRecord). Unlike the append-only
// revenue ledger above, these are staff-editable/deletable: a mistyped
// expense or a corrected date needs to be fixable, not compensated for with
// a reversing entry.
export function findAllFinanceLedgerEntries(): FinanceLedgerEntryRecord[] {
  return readDbShared().financeLedgerEntries;
}

export function findFinanceLedgerEntryById(id: string): FinanceLedgerEntryRecord | undefined {
  return readDbShared().financeLedgerEntries.find((e) => e.id === id);
}

export function saveFinanceLedgerEntry(entry: FinanceLedgerEntryRecord): void {
  const db = readDb();
  const i = db.financeLedgerEntries.findIndex((e) => e.id === entry.id);
  if (i === -1) db.financeLedgerEntries.push(entry);
  else db.financeLedgerEntries[i] = entry;
  writeDb(db);
}

export function deleteFinanceLedgerEntry(id: string): void {
  const db = readDb();
  db.financeLedgerEntries = db.financeLedgerEntries.filter((e) => e.id !== id);
  writeDb(db);
}

export function getReadinessAlertSettings(): ReadinessAlertSettings {
  return readDbShared().readinessAlertSettings;
}

export function saveReadinessAlertSettings(settings: ReadinessAlertSettings): void {
  const db = readDb();
  db.readinessAlertSettings = settings;
  writeDb(db);
}

// ── Homepage campaigns (lib/campaigns.ts) ─────────────────────────────
/** The stored campaigns, or undefined when they have never been edited. */
export function findStoredCampaigns(): CampaignRecord[] | undefined {
  return readDbShared().campaigns;
}

/** Read-modify-write on the campaign list. `change` receives the list as it is now (or the defaults to start from) and returns the new one. */
export function updateCampaigns(seed: CampaignRecord[], change: (current: CampaignRecord[]) => CampaignRecord[]): CampaignRecord[] {
  const db = readDb();
  db.campaigns = change(db.campaigns ?? seed);
  writeDb(db);
  return db.campaigns;
}

// ── Social planner (lib/social-planner.ts) ────────────────────────────
/** The stored planner items, or undefined when they have never been edited. */
export function findStoredPlanner(): PlannerItemRecord[] | undefined {
  return readDbShared().socialPlanner;
}

/** Read-modify-write on the planner list. `change` receives the list as it is now (or the starting list to begin from) and returns the new one. */
export function updatePlanner(seed: PlannerItemRecord[], change: (current: PlannerItemRecord[]) => PlannerItemRecord[]): PlannerItemRecord[] {
  const db = readDb();
  db.socialPlanner = change(db.socialPlanner ?? seed);
  writeDb(db);
  return db.socialPlanner;
}

// ── Gym social updates for the monthly email (lib/social-update.ts) ───
/** One gym's social figures for a month, or undefined when none were entered. */
export function findSocialUpdate(gymId: string | null, month: string): SocialUpdateRecord | undefined {
  return (readDbShared().socialUpdates ?? []).find((u) => u.gymId === gymId && u.month === month);
}

/** Saves (or replaces) one gym's figures for one month. With `record` null it removes that month's entry. Other gyms and months are never touched. */
export function saveSocialUpdate(gymId: string | null, month: string, record: SocialUpdateRecord | null): void {
  const db = readDb();
  const rest = (db.socialUpdates ?? []).filter((u) => !(u.gymId === gymId && u.month === month));
  db.socialUpdates = record ? [...rest, record] : rest;
  writeDb(db);
}

// ── TRIAL-ONLY: bug reports — see docs/bug-reports.md ──────────────────
const MAX_STORED_BUG_REPORTS = 300;

export function createBugReport(report: BugReportRecord): void {
  const db = readDb();
  db.bugReports.push(report);
  if (db.bugReports.length > MAX_STORED_BUG_REPORTS) {
    db.bugReports = db.bugReports.slice(db.bugReports.length - MAX_STORED_BUG_REPORTS);
  }
  writeDb(db);
}

export function findAllBugReports(): BugReportRecord[] {
  return [...readDbShared().bugReports].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function findBugReportById(id: string): BugReportRecord | undefined {
  return readDbShared().bugReports.find((r) => r.id === id);
}

export function saveBugReport(report: BugReportRecord): void {
  const db = readDb();
  const index = db.bugReports.findIndex((r) => r.id === report.id);
  if (index !== -1) db.bugReports[index] = report;
  writeDb(db);
}

export function deleteBugReport(id: string): void {
  const db = readDb();
  db.bugReports = db.bugReports.filter((r) => r.id !== id);
  writeDb(db);
}

export function findCycleSettingsByUserId(userId: string): CycleSettingsRecord | undefined {
  const db = readDbShared();
  return db.cycleSettings.find((s) => s.userId === userId);
}

export function saveCycleSettings(settings: CycleSettingsRecord) {
  const db = readDb();
  const index = db.cycleSettings.findIndex((s) => s.userId === settings.userId);
  if (index === -1) {
    db.cycleSettings.push(settings);
  } else {
    db.cycleSettings[index] = settings;
  }
  writeDb(db);
}

export function findWeeklyTrainingScheduleByUserId(userId: string): WeeklyTrainingScheduleRecord | undefined {
  const db = readDbShared();
  return db.weeklyTrainingSchedules.find((s) => s.userId === userId);
}

export function saveWeeklyTrainingSchedule(schedule: WeeklyTrainingScheduleRecord) {
  const db = readDb();
  const index = db.weeklyTrainingSchedules.findIndex((s) => s.userId === schedule.userId);
  if (index === -1) {
    db.weeklyTrainingSchedules.push(schedule);
  } else {
    db.weeklyTrainingSchedules[index] = schedule;
  }
  writeDb(db);
}

export function findCyclePrivacyByUserId(userId: string): CyclePrivacyPreferencesRecord | undefined {
  const db = readDbShared();
  return db.cyclePrivacyPreferences.find((p) => p.userId === userId);
}

export function saveCyclePrivacy(prefs: CyclePrivacyPreferencesRecord) {
  const db = readDb();
  const index = db.cyclePrivacyPreferences.findIndex((p) => p.userId === prefs.userId);
  if (index === -1) {
    db.cyclePrivacyPreferences.push(prefs);
  } else {
    db.cyclePrivacyPreferences[index] = prefs;
  }
  writeDb(db);
}

export function findPregnancyStatusByUserId(userId: string): PregnancyStatusRecord | undefined {
  const db = readDbShared();
  return db.pregnancyStatus.find((p) => p.userId === userId);
}

export function findAllPregnancyStatuses(): PregnancyStatusRecord[] {
  return readDbShared().pregnancyStatus;
}

export function savePregnancyStatus(status: PregnancyStatusRecord) {
  const db = readDb();
  const index = db.pregnancyStatus.findIndex((p) => p.userId === status.userId);
  if (index === -1) {
    db.pregnancyStatus.push(status);
  } else {
    db.pregnancyStatus[index] = status;
  }
  writeDb(db);
}

// Exercise library

export function findExercises(): ExerciseRecord[] {
  const db = readDbShared();
  return [...db.exercises].sort(
    (a, b) => a.section.localeCompare(b.section) || a.name.localeCompare(b.name)
  );
}

export function findExerciseById(id: string): ExerciseRecord | undefined {
  const db = readDbShared();
  return db.exercises.find((e) => e.id === id);
}

export function saveExercise(exercise: ExerciseRecord) {
  const db = readDb();
  const index = db.exercises.findIndex((e) => e.id === exercise.id);
  if (index === -1) {
    db.exercises.push(exercise);
  } else {
    db.exercises[index] = exercise;
  }
  writeDb(db);
}

// Historical workout rows store their own exerciseId+name snapshot, so
// there is no integrity risk from hard-deleting a library exercise.
export function deleteExercise(id: string) {
  const db = readDb();
  db.exercises = db.exercises.filter((e) => e.id !== id);
  writeDb(db);
}

// A reusable class workout — built once, assigned to one or more class
// categories, and loaded into a specific class's ClassWorkoutRecord from
// there (see /api/staff/classes/[classId]/workout). Distinct from
// ClassWorkoutRecord itself, which is the actual content for one dated
// class occurrence.
export interface ClassWorkoutTemplateExercise {
  exerciseId: string | null;
  name: string;
  weight: string;
  reps: number | null;
  sets: number | null;
  /** "ST1", "ST2", etc — exercises sharing a label are a superset, done
      back-to-back as one station. null = not part of one. */
  supersetGroup: string | null;
  /** True when reps differ per side (unilateral) — repsRight/repsLeft hold
      the split target and reps is null. */
  perSide: boolean;
  repsRight: number | null;
  repsLeft: number | null;
}

export interface ClassWorkoutTemplateRecord {
  id: string;
  name: string;
  categories: ClassCategory[];
  exercises: ClassWorkoutTemplateExercise[];
  notes: string | null;
  createdByStaffId: string;
  createdAt: string;
  updatedAt: string;
}

export function findClassWorkoutTemplates(): ClassWorkoutTemplateRecord[] {
  const db = readDbShared();
  return [...db.classWorkoutTemplates].sort((a, b) => a.name.localeCompare(b.name));
}

export function findClassWorkoutTemplateById(id: string): ClassWorkoutTemplateRecord | undefined {
  const db = readDbShared();
  return db.classWorkoutTemplates.find((t) => t.id === id);
}

export function saveClassWorkoutTemplate(template: ClassWorkoutTemplateRecord) {
  const db = readDb();
  const index = db.classWorkoutTemplates.findIndex((t) => t.id === template.id);
  if (index === -1) {
    db.classWorkoutTemplates.push(template);
  } else {
    db.classWorkoutTemplates[index] = template;
  }
  writeDb(db);
}

export function deleteClassWorkoutTemplate(id: string) {
  const db = readDb();
  db.classWorkoutTemplates = db.classWorkoutTemplates.filter((t) => t.id !== id);
  writeDb(db);
}

// AI chat messages (member-facing, deferred to Slice 3)

export function findAiMessagesByUserId(
  userId: string,
  channel: "coach" | "nutrition" = "coach"
): AiMessageRecord[] {
  const db = readDbShared();
  return db.aiMessages
    .filter((m) => m.userId === userId && (m.channel ?? "coach") === channel)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function createAiMessage(message: AiMessageRecord) {
  const db = readDb();
  db.aiMessages.push(message);
  writeDb(db);
}

// Bodyweight logs (member-facing, deferred to Slice 7)

export function findBodyWeightLogsByUserId(userId: string): BodyWeightLogRecord[] {
  const db = readDbShared();
  return db.bodyWeightLogs
    .filter((l) => l.userId === userId)
    .sort((a, b) => b.date.localeCompare(a.date));
}

export function saveBodyWeightLog(log: BodyWeightLogRecord) {
  const db = readDb();
  const index = db.bodyWeightLogs.findIndex((l) => l.id === log.id);
  if (index === -1) {
    db.bodyWeightLogs.push(log);
  } else {
    db.bodyWeightLogs[index] = log;
  }
  writeDb(db);
}

// Body fat logs — mirrors the bodyWeightLogs functions above exactly.

export function findBodyFatLogsByUserId(userId: string): BodyFatLogRecord[] {
  const db = readDbShared();
  return db.bodyFatLogs
    .filter((l) => l.userId === userId)
    .sort((a, b) => b.date.localeCompare(a.date));
}

export function saveBodyFatLog(log: BodyFatLogRecord) {
  const db = readDb();
  const index = db.bodyFatLogs.findIndex((l) => l.id === log.id);
  if (index === -1) {
    db.bodyFatLogs.push(log);
  } else {
    db.bodyFatLogs[index] = log;
  }
  writeDb(db);
}

// Each member keeps their newest 50 notifications; older ones are dropped
// when a new one arrives. Per member, so one busy account can't push
// everyone else's notices out.
export const MAX_NOTIFICATIONS_PER_USER = 50;

export function findNotificationsByUserId(userId: string): NotificationRecord[] {
  const db = readDbShared();
  return db.notifications
    .filter((n) => n.userId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function findUnreadNotificationCount(userId: string): number {
  const db = readDbShared();
  return db.notifications.filter((n) => n.userId === userId && n.readAt === null).length;
}

export function createNotification(notification: NotificationRecord) {
  const db = readDb();
  db.notifications.push(notification);

  const mine = db.notifications.filter((n) => n.userId === notification.userId);
  if (mine.length > MAX_NOTIFICATIONS_PER_USER) {
    const keep = new Set(
      mine
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, MAX_NOTIFICATIONS_PER_USER)
        .map((n) => n.id)
    );
    db.notifications = db.notifications.filter((n) => n.userId !== notification.userId || keep.has(n.id));
  }

  writeDb(db);
}

export function markNotificationRead(id: string, userId: string): boolean {
  const db = readDb();
  const n = db.notifications.find((x) => x.id === id && x.userId === userId);
  if (!n) return false;
  n.readAt = new Date().toISOString();
  writeDb(db);
  return true;
}

export function markAllNotificationsRead(userId: string) {
  const db = readDb();
  const now = new Date().toISOString();
  db.notifications.forEach((n) => {
    if (n.userId === userId && n.readAt === null) {
      n.readAt = now;
    }
  });
  writeDb(db);
}

export function findNotificationByDedupeKey(
  userId: string,
  dedupeKey: string
): NotificationRecord | undefined {
  const db = readDbShared();
  return db.notifications.find((n) => n.userId === userId && n.dedupeKey === dedupeKey);
}

export function findAllBookings(): BookingRecord[] {
  const db = readDbShared();
  return db.bookings;
}

// ─── Push subscriptions ────────────────────────────────────────────────────────

// Upsert by (userId, endpoint): updates keys + updatedAt for an existing
// endpoint instead of inserting a duplicate row.
export function savePushSubscription(sub: PushSubscriptionRecord): void {
  const db = readDb();
  const existing = db.pushSubscriptions.find(
    (s) => s.userId === sub.userId && s.endpoint === sub.endpoint
  );
  if (existing) {
    existing.p256dh = sub.p256dh;
    existing.auth = sub.auth;
    existing.userAgent = sub.userAgent;
    existing.updatedAt = sub.updatedAt;
  } else {
    db.pushSubscriptions.push(sub);
  }
  writeDb(db);
}

export function findPushSubscriptionsByUserId(userId: string): PushSubscriptionRecord[] {
  const db = readDbShared();
  return db.pushSubscriptions.filter((s) => s.userId === userId);
}

// Scoped to userId so a user can only remove their own subscriptions.
export function deletePushSubscriptionByEndpoint(userId: string, endpoint: string): void {
  const db = readDb();
  db.pushSubscriptions = db.pushSubscriptions.filter(
    (s) => !(s.userId === userId && s.endpoint === endpoint)
  );
  writeDb(db);
}

// ─── Expo (native) push tokens ─────────────────────────────────────────────

// Upsert by (userId, token): a device re-registering (e.g. after reinstall)
// just refreshes updatedAt rather than inserting a duplicate row.
export function saveExpoPushToken(record: ExpoPushTokenRecord): void {
  const db = readDb();
  const existing = db.expoPushTokens.find(
    (t) => t.userId === record.userId && t.token === record.token
  );
  if (existing) {
    existing.deviceInfo = record.deviceInfo;
    existing.androidChannel = record.androidChannel ?? null;
    existing.updatedAt = record.updatedAt;
  } else {
    db.expoPushTokens.push(record);
  }
  writeDb(db);
}

export function findExpoPushTokensByUserId(userId: string): ExpoPushTokenRecord[] {
  const db = readDbShared();
  return db.expoPushTokens.filter((t) => t.userId === userId);
}

// Scoped to userId so a user can only remove their own tokens (used by the
// unregister-on-logout API route).
export function deleteExpoPushToken(userId: string, token: string): void {
  const db = readDb();
  db.expoPushTokens = db.expoPushTokens.filter(
    (t) => !(t.userId === userId && t.token === token)
  );
  writeDb(db);
}

// Unscoped — called from the send path when Expo reports a token as no
// longer valid (DeviceNotRegistered), regardless of which user owns it.
export function deleteExpoPushTokenByToken(token: string): void {
  const db = readDb();
  db.expoPushTokens = db.expoPushTokens.filter((t) => t.token !== token);
  writeDb(db);
}

// ── Catalog helpers ───────────────────────────────────────────────────
export function findMembershipCategories(): MembershipCategoryRecord[] {
  return readDbShared().membershipCategories.slice().sort((a, b) => a.sortOrder - b.sortOrder);
}

export function findMembershipCategoryById(id: string): MembershipCategoryRecord | undefined {
  return readDbShared().membershipCategories.find((c) => c.id === id);
}

export function saveMembershipCategory(category: MembershipCategoryRecord) {
  const db = readDb();
  const i = db.membershipCategories.findIndex((c) => c.id === category.id);
  if (i === -1) db.membershipCategories.push(category);
  else db.membershipCategories[i] = category;
  writeDb(db);
}

export function deleteMembershipCategory(id: string) {
  const db = readDb();
  db.membershipCategories = db.membershipCategories.filter((c) => c.id !== id);
  writeDb(db);
}

export function findMembershipPackages(): MembershipPackageRecord[] {
  return readDbShared().membershipPackages.slice().sort((a, b) => a.sortOrder - b.sortOrder);
}

export function findMembershipPackagesByCategoryId(categoryId: string): MembershipPackageRecord[] {
  return findMembershipPackages().filter((p) => p.categoryId === categoryId);
}

export function findMembershipPackageById(id: string): MembershipPackageRecord | undefined {
  return readDbShared().membershipPackages.find((p) => p.id === id);
}

export function saveMembershipPackage(pkg: MembershipPackageRecord) {
  const db = readDb();
  const i = db.membershipPackages.findIndex((p) => p.id === pkg.id);
  if (i === -1) db.membershipPackages.push(pkg);
  else db.membershipPackages[i] = pkg;
  writeDb(db);
}

export function deleteMembershipPackage(id: string) {
  const db = readDb();
  db.membershipPackages = db.membershipPackages.filter((p) => p.id !== id);
  writeDb(db);
}

export function findGyms(): GymRecord[] {
  return readDbShared().gyms.slice();
}

export function findGymById(id: string): GymRecord | undefined {
  return readDbShared().gyms.find((g) => g.id === id);
}

export function findGymBySlug(slug: string): GymRecord | undefined {
  return readDbShared().gyms.find((g) => g.slug === slug);
}

export function createGym(gym: GymRecord) {
  const db = readDb();
  db.gyms.push(gym);
  writeDb(db);
}

export function saveGym(gym: GymRecord) {
  const db = readDb();
  const i = db.gyms.findIndex((g) => g.id === gym.id);
  if (i === -1) db.gyms.push(gym);
  else db.gyms[i] = gym;
  writeDb(db);
}

export function findMembershipBillingOptions(): MembershipBillingOptionRecord[] {
  return readDbShared().membershipBillingOptions.slice().sort((a, b) => a.sortOrder - b.sortOrder);
}

export function findMembershipBillingOptionsByPackageId(
  packageId: string
): MembershipBillingOptionRecord[] {
  return findMembershipBillingOptions().filter((o) => o.packageId === packageId);
}

export function findMembershipBillingOptionById(
  id: string
): MembershipBillingOptionRecord | undefined {
  return readDbShared().membershipBillingOptions.find((o) => o.id === id);
}

export function saveMembershipBillingOption(option: MembershipBillingOptionRecord) {
  const db = readDb();
  const i = db.membershipBillingOptions.findIndex((o) => o.id === option.id);
  if (i === -1) db.membershipBillingOptions.push(option);
  else db.membershipBillingOptions[i] = option;
  writeDb(db);
}

// Deletes an unpaid new gym's saved setup in one write: its classes (with their workouts), repeating classes, class types, membership categories (with their packages and billing options),
// invites its staff sent, and the gym record itself. NOT the accounts: the caller deletes those with deleteUserAndOwnedRecords afterwards. Refuses (changes nothing) when the gym has paid or
// been put on billing, or still has a member, so it can only ever remove a gym nobody has used. Returns what was removed.
/** Every account id of one gym, archived ones included (the unpaid-gym cleanup removes them all). */
export function findAllUserIdsOfGym(gymId: string): string[] {
  return readDbShared().users.filter((u) => u.gymId === gymId).map((u) => u.id);
}

export function deleteUnpaidGymSetup(gymId: string): Record<string, number> | null {
  const db = readDb();
  const gym = db.gyms.find((g) => g.id === gymId);
  if (!gym) return null;
  if (gym.platformBilling) return null;
  const staffIds = db.users.filter((u) => u.gymId === gymId).map((u) => u.id);
  if (db.users.some((u) => u.gymId === gymId && u.role === "member")) return null;

  const summary: Record<string, number> = {};
  const count = <T>(before: T[], after: T[], key: string) => {
    if (before.length !== after.length) summary[key] = before.length - after.length;
    return after;
  };
  const classIds = new Set(db.classes.filter((c) => c.gymId === gymId).map((c) => c.id));
  db.classes = count(db.classes, db.classes.filter((c) => c.gymId !== gymId), "classes");
  db.classWorkouts = count(db.classWorkouts, db.classWorkouts.filter((w) => !classIds.has(w.classId)), "classWorkouts");
  db.classSeries = count(db.classSeries, db.classSeries.filter((s) => s.gymId !== gymId), "classSeries");
  db.classCategories = count(db.classCategories, db.classCategories.filter((c) => c.gymId !== gymId), "classCategories");
  const catIds = new Set(db.membershipCategories.filter((c) => c.gymId === gymId).map((c) => c.id));
  const pkgIds = new Set(db.membershipPackages.filter((p) => catIds.has(p.categoryId)).map((p) => p.id));
  db.membershipBillingOptions = count(db.membershipBillingOptions, db.membershipBillingOptions.filter((o) => !pkgIds.has(o.packageId)), "billingOptions");
  db.membershipPackages = count(db.membershipPackages, db.membershipPackages.filter((p) => !catIds.has(p.categoryId)), "packages");
  db.membershipCategories = count(db.membershipCategories, db.membershipCategories.filter((c) => c.gymId !== gymId), "membershipCategories");
  db.workplaceMembers = count(db.workplaceMembers, db.workplaceMembers.filter((w) => w.gymId !== gymId), "workplaceMembers");
  db.treatments = count(db.treatments, db.treatments.filter((t) => t.gymId !== gymId), "treatments");
  db.treatmentBookings = count(db.treatmentBookings, db.treatmentBookings.filter((b) => b.gymId !== gymId), "treatmentBookings");
  db.invites = count(db.invites, db.invites.filter((i) => !staffIds.includes(i.invitedByStaffId)), "invites");
  db.gyms = count(db.gyms, db.gyms.filter((g) => g.id !== gymId), "gyms");
  summary.staffAccounts = staffIds.length;
  writeDb(db);
  return summary;
}

// Removes a whole gym's setup in one write (or only counts it, with dryRun): classes with their workouts, repeating classes, class types, membership categories with their packages and billing
// options, invites its staff sent, its AI top-up credit and usage records, and the gym record. NOT the accounts (the caller removes those with deleteUserAndOwnedRecords afterwards) and not
// the exercises the gym added (they are shared and may sit in members' histories). Used only by the platform operator's "Remove this gym" (lib/gym-removal.ts), which does all the safety checks.
export function removeGymSetup(gymId: string, options: { dryRun?: boolean } = {}): Record<string, number> | null {
  const db = readDb();
  if (!db.gyms.some((g) => g.id === gymId)) return null;
  const gymUsers = db.users.filter((u) => u.gymId === gymId);
  const staffIds = gymUsers.map((u) => u.id);

  const summary: Record<string, number> = {};
  const count = <T>(before: T[], after: T[], key: string) => {
    if (before.length !== after.length) summary[key] = before.length - after.length;
    return after;
  };
  const classIds = new Set(db.classes.filter((c) => c.gymId === gymId).map((c) => c.id));
  db.classes = count(db.classes, db.classes.filter((c) => c.gymId !== gymId), "classes");
  db.classWorkouts = count(db.classWorkouts, db.classWorkouts.filter((w) => !classIds.has(w.classId)), "classWorkouts");
  db.classSeries = count(db.classSeries, db.classSeries.filter((s) => s.gymId !== gymId), "classSeries");
  db.classCategories = count(db.classCategories, db.classCategories.filter((c) => c.gymId !== gymId), "classTypes");
  const catIds = new Set(db.membershipCategories.filter((c) => c.gymId === gymId).map((c) => c.id));
  const pkgIds = new Set(db.membershipPackages.filter((p) => catIds.has(p.categoryId)).map((p) => p.id));
  db.membershipBillingOptions = count(db.membershipBillingOptions, db.membershipBillingOptions.filter((o) => !pkgIds.has(o.packageId)), "billingOptions");
  db.membershipPackages = count(db.membershipPackages, db.membershipPackages.filter((p) => !catIds.has(p.categoryId)), "packages");
  db.membershipCategories = count(db.membershipCategories, db.membershipCategories.filter((c) => c.gymId !== gymId), "membershipCategories");
  db.invites = count(db.invites, db.invites.filter((i) => !staffIds.includes(i.invitedByStaffId)), "invites");
  db.aiTopUps = count(db.aiTopUps, db.aiTopUps.filter((t) => t.gymId !== gymId), "aiTopUps");
  db.aiTopUpDraws = count(db.aiTopUpDraws, db.aiTopUpDraws.filter((d) => d.gymId !== gymId), "aiTopUpDraws");
  db.gyms = count(db.gyms, db.gyms.filter((g) => g.id !== gymId), "gyms");
  summary.staffAccounts = gymUsers.filter((u) => u.role !== "member").length;
  summary.memberAccounts = gymUsers.filter((u) => u.role === "member").length;
  if (!options.dryRun) writeDb(db);
  return summary;
}

export function deleteMembershipBillingOption(id: string) {
  const db = readDb();
  db.membershipBillingOptions = db.membershipBillingOptions.filter((o) => o.id !== id);
  writeDb(db);
}

// Reference guards for safe deletes.
export function countPackagesByCategoryId(categoryId: string): number {
  return readDbShared().membershipPackages.filter((p) => p.categoryId === categoryId).length;
}

export function countBillingOptionsByPackageId(packageId: string): number {
  return readDbShared().membershipBillingOptions.filter((o) => o.packageId === packageId).length;
}

export function countSubscriptionsByPackageId(packageId: string): number {
  return readDbShared().subscriptions.filter((s) => s.packageId === packageId).length;
}

// How many purchases (any status, incl. pending/failed) reference this
// catalog package. Any reference means the package's name/pricing is
// load-bearing for purchase history, so it must be hidden rather than deleted.
export function countPurchasesByProductId(productId: string): number {
  return readDbShared().purchases.filter((p) => p.productId === productId).length;
}

export function findPurchaseById(id: string): PurchaseRecord | undefined {
  return readDbShared().purchases.find((p) => p.id === id);
}

export function findPurchaseByProviderOrderId(orderId: string): PurchaseRecord | undefined {
  return readDbShared().purchases.find((p) => p.providerOrderId === orderId);
}

export function findPurchaseByIdempotencyKey(key: string): PurchaseRecord | undefined {
  return readDbShared().purchases.find((p) => p.idempotencyKey === key);
}

export function findPurchasesByUserId(userId: string): PurchaseRecord[] {
  return readDbShared()
    .purchases.filter((p) => p.userId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function findAllPurchases(): PurchaseRecord[] {
  return readDbShared().purchases;
}

export function savePurchase(purchase: PurchaseRecord) {
  const db = readDb();
  const index = db.purchases.findIndex((p) => p.id === purchase.id);
  if (index === -1) db.purchases.push(purchase);
  else db.purchases[index] = purchase;
  writeDb(db);
}

// ── Email delivery events and suppression (Resend webhook, app/api/webhooks/resend) ──
export interface EmailEventRecord {
  /** The webhook delivery id (svix-id): a redelivery of the same event is ignored. */
  id: string;
  /** Resend's id for the email, from the send response. */
  emailId: string | null;
  /** email.delivered, email.bounced, email.complained, email.delivery_delayed, email.failed, ... */
  type: string;
  /** The recipient address, lower-cased. */
  to: string | null;
  receivedAt: string;
  /** Short, non-sensitive detail (bounce type and reason). Never the email body. */
  detail: string | null;
}

export interface EmailSuppressionRecord {
  /** Lower-cased address. */
  email: string;
  reason: "bounced" | "complained";
  emailId: string | null;
  at: string;
}

export interface EmailSendRecord {
  id: string;
  /** ISO time we handed it to Resend. */
  at: string;
  /** Lower-cased recipient. */
  to: string;
  /** What kind of email ("booking-confirmation", "owner-alert", "other"...). Never the subject or body. */
  kind: string;
  /** Set for an email that must go once only (for example "welcome:<userId>"). Null otherwise. */
  dedupeKey: string | null;
  resendId: string | null;
}

const MAX_EMAIL_SEND_LOG = 20000;

export function recordEmailSend(entry: EmailSendRecord) {
  const db = readDb();
  db.emailSendLog.push({ ...entry, to: entry.to.trim().toLowerCase() });
  if (db.emailSendLog.length > MAX_EMAIL_SEND_LOG) db.emailSendLog.splice(0, db.emailSendLog.length - MAX_EMAIL_SEND_LOG);
  writeDb(db);
}

export function hasEmailSend(dedupeKey: string): boolean {
  return readDbShared().emailSendLog.some((e) => e.dedupeKey === dedupeKey);
}

/** How many emails were handed to Resend at or after the given ISO time. */
export function countEmailSendsSince(sinceISO: string): number {
  return readDbShared().emailSendLog.filter((e) => e.at >= sinceISO).length;
}

const MAX_EMAIL_EVENTS = 5000;

export function recordEmailEvent(event: EmailEventRecord) {
  const db = readDb();
  if (db.emailEvents.some((e) => e.id === event.id)) return;
  db.emailEvents.push(event);
  if (db.emailEvents.length > MAX_EMAIL_EVENTS) db.emailEvents.splice(0, db.emailEvents.length - MAX_EMAIL_EVENTS);
  writeDb(db);
}

export function addEmailSuppression(entry: EmailSuppressionRecord) {
  const db = readDb();
  const email = entry.email.trim().toLowerCase();
  if (!email || db.emailSuppressions.some((s) => s.email === email)) return;
  db.emailSuppressions.push({ ...entry, email });
  writeDb(db);
}

export function isEmailSuppressed(email: string): boolean {
  const lower = email.trim().toLowerCase();
  return readDbShared().emailSuppressions.some((s) => s.email === lower);
}

// Webhook replay protection: true if this logical event was already applied.
export function hasPaymentEvent(key: string): boolean {
  return readDbShared().paymentEvents.some((e) => e.key === key);
}

export function recordPaymentEvent(event: PaymentEventRecord) {
  const db = readDb();
  if (db.paymentEvents.some((e) => e.key === event.key)) return;
  db.paymentEvents.push(event);
  writeDb(db);
}

export function appendPassLedgerEntry(entry: PassLedgerEntryRecord) {
  const db = readDb();
  db.passLedger.push(entry);
  writeDb(db);
}

export function findPassLedgerByUserId(userId: string): PassLedgerEntryRecord[] {
  return readDbShared().passLedger.filter((e) => e.userId === userId);
}

export function findPassLedgerByPurchaseId(purchaseId: string): PassLedgerEntryRecord[] {
  return readDbShared().passLedger.filter((e) => e.purchaseId === purchaseId);
}

export function findPassLedgerByBookingId(bookingId: string): PassLedgerEntryRecord[] {
  return readDbShared().passLedger.filter((e) => e.bookingId === bookingId);
}

export function createPendingCancellationCredit(record: PendingCancellationCreditRecord): void {
  const db = readDb();
  db.pendingCancellationCredits.push(record);
  writeDb(db);
}

// Oldest-first, "pending" only — FIFO matches how the waitlist/booking queue
// itself is ordered, so the earliest unresolved late cancellation for a
// class is the one credited when a spot for it gets filled.
export function findPendingCancellationCreditsByClassId(classId: string): PendingCancellationCreditRecord[] {
  return readDbShared()
    .pendingCancellationCredits.filter((r) => r.classId === classId && r.status === "pending")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function savePendingCancellationCredit(record: PendingCancellationCreditRecord): void {
  const db = readDb();
  const index = db.pendingCancellationCredits.findIndex((r) => r.id === record.id);
  if (index === -1) db.pendingCancellationCredits.push(record);
  else db.pendingCancellationCredits[index] = record;
  writeDb(db);
}

export function findPurchaseByProviderPaymentRef(ref: string): PurchaseRecord | undefined {
  return readDbShared().purchases.find((p) => p.providerPaymentRef === ref);
}

export function findSubscriptionBySetupOrderId(
  setupOrderId: string
): SubscriptionRecord | undefined {
  return readDbShared().subscriptions.find(
    (subscription) => subscription.providerSetupOrderId === setupOrderId
  );
}

// A subscription with an in-flight switch whose checkout session matches —
// how the webhook promotes a confirmed switch onto the active membership.
// A subscription whose abandoned (but possibly still payable) checkout matches a LATE completion. Settled entries are ignored.
export function findSubscriptionByAbandonedCheckout(
  sessionId: string
): { subscription: SubscriptionRecord; checkout: AbandonedCheckout } | undefined {
  for (const subscription of readDbShared().subscriptions) {
    const checkout = subscription.abandonedCheckouts?.find((c) => c.sessionId === sessionId && !c.settledAt);
    if (checkout) return { subscription, checkout };
  }
  return undefined;
}

export function findSubscriptionByPendingSetupOrderId(
  sessionId: string
): SubscriptionRecord | undefined {
  return readDbShared().subscriptions.find((subscription) => subscription.pendingSetupOrderId === sessionId);
}

// ── Workplace sign-up details (lib/workplace.ts) ─────────────────────────

export function findWorkplaceMember(userId: string): WorkplaceMemberRecord | undefined {
  return readDbShared().workplaceMembers.find((w) => w.userId === userId);
}

export function findWorkplaceMembersByGym(gymId: string): WorkplaceMemberRecord[] {
  return readDbShared().workplaceMembers.filter((w) => w.gymId === gymId);
}

export function saveWorkplaceMember(record: WorkplaceMemberRecord) {
  const db = readDb();
  const i = db.workplaceMembers.findIndex((w) => w.userId === record.userId);
  if (i === -1) db.workplaceMembers.push(record);
  else db.workplaceMembers[i] = record;
  writeDb(db);
}

/** Changes the record as it is NOW, so nothing written during an await is lost. */
export function updateWorkplaceMember(userId: string, change: (current: WorkplaceMemberRecord) => Partial<WorkplaceMemberRecord> | null): WorkplaceMemberRecord | undefined {
  const db = readDb();
  const i = db.workplaceMembers.findIndex((w) => w.userId === userId);
  if (i === -1) return undefined;
  const patch = change(db.workplaceMembers[i]);
  if (!patch) return db.workplaceMembers[i];
  db.workplaceMembers[i] = { ...db.workplaceMembers[i], ...patch };
  writeDb(db);
  return db.workplaceMembers[i];
}

export function deleteWorkplaceMember(userId: string) {
  const db = readDb();
  db.workplaceMembers = db.workplaceMembers.filter((w) => w.userId !== userId);
  writeDb(db);
}

// ── Treatments (lib/treatments.ts) ───────────────────────────────────────

export function findTreatment(id: string): TreatmentRecord | undefined {
  return readDbShared().treatments.find((t) => t.id === id);
}

export function findTreatmentsByGym(gymId: string): TreatmentRecord[] {
  return readDbShared().treatments.filter((t) => t.gymId === gymId);
}

export function saveTreatment(record: TreatmentRecord) {
  const db = readDb();
  const i = db.treatments.findIndex((t) => t.id === record.id);
  if (i === -1) db.treatments.push(record);
  else db.treatments[i] = record;
  writeDb(db);
}

export function deleteTreatment(id: string) {
  const db = readDb();
  db.treatments = db.treatments.filter((t) => t.id !== id);
  writeDb(db);
}

export function findTreatmentBooking(id: string): TreatmentBookingRecord | undefined {
  return readDbShared().treatmentBookings.find((b) => b.id === id);
}

export function findTreatmentBookings(): readonly TreatmentBookingRecord[] {
  return readDbShared().treatmentBookings;
}

export function findTreatmentBookingsByGym(gymId: string): TreatmentBookingRecord[] {
  return readDbShared().treatmentBookings.filter((b) => b.gymId === gymId);
}

export function findTreatmentBookingsByUser(userId: string): TreatmentBookingRecord[] {
  return readDbShared().treatmentBookings.filter((b) => b.userId === userId);
}

export function createTreatmentBooking(record: TreatmentBookingRecord) {
  const db = readDb();
  db.treatmentBookings.push(record);
  writeDb(db);
}

/** Changes the booking as it is NOW, so nothing written during an await is lost. */
export function updateTreatmentBooking(id: string, change: (current: TreatmentBookingRecord) => Partial<TreatmentBookingRecord> | null): TreatmentBookingRecord | undefined {
  const db = readDb();
  const i = db.treatmentBookings.findIndex((b) => b.id === id);
  if (i === -1) return undefined;
  const patch = change(db.treatmentBookings[i]);
  if (!patch) return db.treatmentBookings[i];
  db.treatmentBookings[i] = { ...db.treatmentBookings[i], ...patch };
  writeDb(db);
  return db.treatmentBookings[i];
}
