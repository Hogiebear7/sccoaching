// Adaptive daily calorie/macro target engine — MacroFactor-inspired.
//
// Two regimes, chosen automatically per member:
//  - "adaptive": once there's enough weight-log + food-diary history, the
//    calorie target is anchored to a TDEE estimated by back-calculating
//    energy balance from real weight-trend change vs logged intake.
//  - "estimated": cold start (not enough history yet) — a bodyweight x
//    training-load multiplier, in the same spirit as the fuel-band macro
//    system in lib/nutrition.ts (which this module builds on rather than
//    replaces).
// Both regimes feed the same goal-bias, training-day, and yesterday's-
// compliance adjustments, so the target behaves consistently whichever
// regime produced its base calorie number.
//
// Pure and deterministic — no DB access here. See lib/nutrition-target-data.ts
// for the orchestration layer that pulls in a member's actual records.

import {
  fuelBandForLoad,
  type Exertion,
  type FuelBand,
  type FuelDay,
  type WeightGoalBias,
} from "./nutrition";
import type { ActivityLevel, CalorieDistribution, Gender, TrainingActivityType, TrainingDayOfWeek, TrainingIntensity, WeeklyTrainingSession } from "./profile-schema";
import type { PhaseName } from "./cycle-phase";

// ─── Date helpers ───────────────────────────────────────────────────────

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

// ─── Trend weight (least-squares regression over logged weigh-ins) ─────

export interface WeightPoint {
  date: string; // YYYY-MM-DD
  weightKg: number;
}

export interface IntakePoint {
  date: string;
  calories: number;
}

export interface WeightTrend {
  slopeKgPerDay: number;
  firstDate: string;
  lastDate: string;
  points: number;
}

// Same-date duplicate logs are averaged rather than last-write-wins, since
// a regression should treat "today" as one data point regardless of how
// many times the member weighed in.
export function computeWeightTrend(logs: WeightPoint[]): WeightTrend | null {
  const byDate = new Map<string, number[]>();
  for (const p of logs) {
    const arr = byDate.get(p.date) ?? [];
    arr.push(p.weightKg);
    byDate.set(p.date, arr);
  }

  const daily = [...byDate.entries()]
    .map(([date, ws]) => ({ date, weightKg: ws.reduce((a, b) => a + b, 0) / ws.length }))
    .sort((a, b) => a.date.localeCompare(b.date));

  if (daily.length < 2) return null;

  const first = daily[0].date;
  const xs = daily.map((p) => daysBetween(first, p.date));
  const ys = daily.map((p) => p.weightKg);
  const n = xs.length;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;

  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - meanX) * (ys[i] - meanY);
    den += (xs[i] - meanX) ** 2;
  }
  if (den === 0) return null; // every log fell on the same day — no trend to fit

  const slope = num / den;

  return { slopeKgPerDay: slope, firstDate: first, lastDate: daily[daily.length - 1].date, points: n };
}

// ─── Adaptive TDEE (energy-balance back-calculation) ────────────────────

export const KCAL_PER_KG_FAT = 7700;
const TDEE_WINDOW_DAYS = 28;
const MIN_WEIGHT_DAYS = 10;
const MIN_INTAKE_DAYS = 10;
const MIN_SPAN_DAYS = 14;
const MIN_PLAUSIBLE_TDEE = 1200;
const MAX_PLAUSIBLE_TDEE = 6000;

export interface TdeeEstimate {
  kcal: number;
  confidence: "adaptive";
  weightChangeKg: number;
  avgIntakeKcal: number;
  windowDays: number;
}

function isoDaysBefore(dateISO: string, days: number): string {
  const d = new Date(`${dateISO}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

// Returns null (not just a low-confidence guess) when there isn't enough
// real history yet — callers fall back to coldStartMaintenanceKcal. This
// mirrors how MacroFactor withholds an expenditure number for new users
// rather than fabricating one from day one.
export function estimateAdaptiveTdee(
  weightLogs: WeightPoint[],
  diaryTotals: IntakePoint[],
  asOfDate: string
): TdeeEstimate | null {
  const cutoff = isoDaysBefore(asOfDate, TDEE_WINDOW_DAYS);
  const weightWindow = weightLogs.filter((p) => p.date >= cutoff && p.date <= asOfDate);
  const intakeWindow = diaryTotals.filter((p) => p.date >= cutoff && p.date <= asOfDate && p.calories > 0);

  const distinctWeightDays = new Set(weightWindow.map((p) => p.date)).size;
  const distinctIntakeDays = new Set(intakeWindow.map((p) => p.date)).size;
  if (distinctWeightDays < MIN_WEIGHT_DAYS || distinctIntakeDays < MIN_INTAKE_DAYS) return null;

  const trend = computeWeightTrend(weightWindow);
  if (!trend) return null;

  const spanDays = daysBetween(trend.firstDate, trend.lastDate);
  if (spanDays < MIN_SPAN_DAYS) return null;

  const weightChangeKg = trend.slopeKgPerDay * spanDays;
  const avgIntakeKcal = intakeWindow.reduce((sum, p) => sum + p.calories, 0) / intakeWindow.length;
  const tdee = avgIntakeKcal - (weightChangeKg * KCAL_PER_KG_FAT) / spanDays;

  if (!Number.isFinite(tdee) || tdee < MIN_PLAUSIBLE_TDEE || tdee > MAX_PLAUSIBLE_TDEE) return null;

  return {
    kcal: Math.round(tdee),
    confidence: "adaptive",
    weightChangeKg: Math.round(weightChangeKg * 100) / 100,
    avgIntakeKcal: Math.round(avgIntakeKcal),
    windowDays: spanDays,
  };
}

// ─── Cold-start estimate (no adaptive history yet) ──────────────────────

const BAND_KCAL_PER_KG: Record<FuelDay, number> = {
  reduced: 24,
  standard: 27,
  full: 30,
  match: 33,
};

const GENDER_MULTIPLIER: Record<Gender, number> = {
  Male: 1.0,
  Female: 0.94,
  Other: 0.97,
};

// Activity multipliers for the height-aware BMR path, derived from the
// same BAND_KCAL_PER_KG ratios as the bodyweight heuristic above (anchored
// at a standard-day multiplier of 1.5) so the two paths agree on how much
// harder a "full" or "match" day should scale maintenance, whichever one a
// given member ends up using.
const BMR_STANDARD_ACTIVITY_MULTIPLIER = 1.5;
const BMR_ACTIVITY_MULTIPLIER: Record<FuelDay, number> = {
  reduced: BMR_STANDARD_ACTIVITY_MULTIPLIER * (BAND_KCAL_PER_KG.reduced / BAND_KCAL_PER_KG.standard),
  standard: BMR_STANDARD_ACTIVITY_MULTIPLIER,
  full: BMR_STANDARD_ACTIVITY_MULTIPLIER * (BAND_KCAL_PER_KG.full / BAND_KCAL_PER_KG.standard),
  match: BMR_STANDARD_ACTIVITY_MULTIPLIER * (BAND_KCAL_PER_KG.match / BAND_KCAL_PER_KG.standard),
};

// Mifflin-St Jeor gender constant — the formula is only defined for a
// male/female binary; "Other" takes the midpoint rather than silently
// picking one.
const MIFFLIN_GENDER_CONSTANT: Record<Gender, number> = {
  Male: 5,
  Female: -161,
  Other: -78,
};

function ageFromDob(dateOfBirth: string | null, asOfDate: string): number | null {
  if (!dateOfBirth) return null;
  const dob = new Date(`${dateOfBirth}T00:00:00Z`);
  const now = new Date(`${asOfDate}T00:00:00Z`);
  if (Number.isNaN(dob.getTime())) return null;

  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - dob.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < dob.getUTCDate())) age -= 1;
  return age;
}

// When height AND a real age (from date of birth) are both on file, this
// uses an actual BMR equation (Mifflin-St Jeor) scaled by a training-load
// activity multiplier — a real improvement over the fallback below, which
// exists only because height isn't collected from every member. Age is
// already inside the Mifflin-St Jeor formula itself, so the fallback's
// separate "40+ knocks a bit off" adjustment doesn't apply here — applying
// both would double-count age.
function heightAwareMaintenanceKcal(bodyWeightKg: number, heightCm: number, age: number, fuelDay: FuelDay, gender: Gender): number {
  const bmr = 10 * bodyWeightKg + 6.25 * heightCm - 5 * age + MIFFLIN_GENDER_CONSTANT[gender];
  return Math.round(bmr * BMR_ACTIVITY_MULTIPLIER[fuelDay]);
}

// Bodyweight x training-load multiplier — used when height isn't on file
// (not every member has entered it), grounded the same way the rest of the
// app's nutrition maths already is. Gender and age nudge the multiplier
// gently; neither is a medical model, just enough to avoid a flat number
// for everyone.
function bodyweightHeuristicMaintenanceKcal(bodyWeightKg: number, fuelDay: FuelDay, gender: Gender, age: number | null): number {
  let perKg = BAND_KCAL_PER_KG[fuelDay] * GENDER_MULTIPLIER[gender];

  if (age !== null && age >= 40) {
    const decades = Math.min(3, Math.floor((age - 40) / 10) + 1);
    perKg *= 1 - decades * 0.02;
  }

  return Math.round(bodyWeightKg * perKg);
}

export function coldStartMaintenanceKcal(
  bodyWeightKg: number,
  fuelDay: FuelDay,
  gender: Gender,
  dateOfBirth: string | null,
  asOfDate: string,
  heightCm: number | null = null
): number {
  const age = ageFromDob(dateOfBirth, asOfDate);

  if (heightCm !== null && age !== null) {
    return heightAwareMaintenanceKcal(bodyWeightKg, heightCm, age, fuelDay, gender);
  }

  return bodyweightHeuristicMaintenanceKcal(bodyWeightKg, fuelDay, gender, age);
}

// ─── Weekly training pattern -> a day's exertion (for projecting days ──
// ─── that have no logged Recovery check-in yet, incl. every future day) ─

export function exertionFromWeeklySessions(sessions: WeeklyTrainingSession[], day: TrainingDayOfWeek): Exertion {
  const daySessions = sessions.filter((s) => s.dayOfWeek === day && s.activityType !== "rest");
  if (daySessions.length === 0) return "low";

  const scoreFor = (activityType: TrainingActivityType, intensity: TrainingIntensity | null): number => {
    if (activityType === "match") return 4;
    if (activityType === "sport" && intensity === "heavy") return 4; // match-like demand
    if (intensity === "heavy") return 3;
    if (intensity === "moderate" || intensity === null) return 2;
    return 1; // light
  };

  const maxScore = Math.max(...daySessions.map((s) => scoreFor(s.activityType, s.intensity)));
  if (maxScore >= 4) return "match";
  if (maxScore === 3) return "high";
  if (maxScore === 2) return "medium";
  return "low";
}

// ─── Yesterday's compliance -> a bounded nudge to today's target ───────

const COMPLIANCE_CATCH_UP_FRACTION = 0.3;
const COMPLIANCE_MAX_ADJUST_KCAL = 250;

// Ate over target yesterday -> nudge today down; ate under -> nudge today
// up. Damped to 30% of the miss and capped at +-250 kcal so one bad (or
// very good) day never causes a shock to today's number.
export function complianceAdjustmentKcal(
  yesterdayTargetKcal: number | null,
  yesterdayActualKcal: number | null
): number {
  if (yesterdayTargetKcal === null || yesterdayActualKcal === null || yesterdayActualKcal <= 0) return 0;
  const miss = yesterdayActualKcal - yesterdayTargetKcal;
  const raw = -miss * COMPLIANCE_CATCH_UP_FRACTION;
  return Math.max(-COMPLIANCE_MAX_ADJUST_KCAL, Math.min(COMPLIANCE_MAX_ADJUST_KCAL, Math.round(raw)));
}

// ─── Luteal-phase nudge for members with cycle tracking enabled ────────

// Progesterone rises through the luteal phase, which raises resting energy
// expenditure a modest amount for many people — small next to the other
// adjustments here, so it's a flat bump rather than another multiplier.
const LUTEAL_PHASE_ADJUST_KCAL = 120;

export function cyclePhaseAdjustmentKcal(phase: PhaseName | null): number {
  return phase === "Luteal" ? LUTEAL_PHASE_ADJUST_KCAL : 0;
}

// ─── Goal adjustment + safety floor ─────────────────────────────────────

const GOAL_ADJUSTMENT: Record<WeightGoalBias, number> = {
  maintain: 1.0,
  lose: 0.8,
  gain: 1.1,
};

const SAFETY_FLOOR_KCAL_PER_KG = 18;

export function applyGoalAdjustment(baseKcal: number, bias: WeightGoalBias, bodyWeightKg: number): number {
  const adjusted = baseKcal * GOAL_ADJUSTMENT[bias];
  const floor = bodyWeightKg * SAFETY_FLOOR_KCAL_PER_KG;
  return Math.round(Math.max(adjusted, floor));
}

// ─── Macro split for a calorie target ───────────────────────────────────
//
// Protein and fat come from the same g/kg fuel-band table the rest of the
// app already uses; carbs fill whatever's left so protein+carbs+fat always
// sums to exactly the calorie target (the old per-kg-table approach could
// silently disagree with a separately-set calorie number — this can't).

const MIN_FAT_GKG = 0.5;
const MIN_CARB_G = 50;

export interface DailyMacros {
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
}

export function macrosForCalorieTarget(calories: number, bodyWeightKg: number, band: FuelBand): DailyMacros {
  const proteinG = Math.round(bodyWeightKg * band.proteinGkg);
  let fatG = Math.round(bodyWeightKg * band.fatGkg);

  let remainingKcal = calories - proteinG * 4 - fatG * 9;
  if (remainingKcal < MIN_CARB_G * 4) {
    // Relax fat toward its floor to protect protein and a minimum carb
    // intake — happens only at aggressive deficits on a low bodyweight.
    const minFatG = Math.round(bodyWeightKg * MIN_FAT_GKG);
    fatG = Math.max(minFatG, Math.round((calories - proteinG * 4 - MIN_CARB_G * 4) / 9));
    remainingKcal = calories - proteinG * 4 - fatG * 9;
  }

  const carbsG = Math.max(0, Math.round(remainingKcal / 4));

  return { calories, proteinG, carbsG, fatG };
}

// ─── Top-level: one day's target ─────────────────────────────────────────

export interface DailyTargetInput {
  bodyWeightKg: number;
  gender: Gender;
  dateOfBirth: string | null;
  goalBias: WeightGoalBias;
  /** Precompute once per member per request and reuse across every day of
      a week projection — it doesn't vary day to day. */
  tdee: TdeeEstimate | null;
  /** Weighted 3-day load for this specific date (see weightedThreeDayLoad). */
  load: number;
  /** This day's ISO date — used for the cold-start age calculation. */
  date: string;
  /** Only meaningful when this day is the real "today". Omit for any other
      day (past days keep whatever they showed; future days can't know). */
  yesterdayComplianceKcal?: number;
  /** Enables the height-aware BMR path in coldStartMaintenanceKcal when
      set; falls back to the bodyweight heuristic when null/omitted. Has no
      effect once a member is on the adaptive TDEE regime. */
  heightCm?: number | null;
  /** This day's estimated cycle phase (see lib/cycle-phase.ts), when the
      member has cycle tracking enabled — applies independently of the
      adaptive/estimated regime, same as the compliance nudge. */
  cyclePhase?: PhaseName | null;
  /** Pre-clamped daily kcal adjustment from a member's weight/body-fat goal
      timeline (see lib/body-composition-goal.ts's goalTimelineAdjustKcal),
      computed by the orchestration layer from their goal fields + logged
      trend. When set (including 0, e.g. a "maintain" direction), this
      REPLACES the flat goalBias multiplier below — a real rate beats a
      generic ±10-20% bias. Leave null/omitted for members with no goal
      timeline set, which keeps the original goalBias behavior. */
  goalTimelineAdjustKcal?: number | null;
}

export interface DailyTarget extends DailyMacros {
  fuelDay: FuelDay;
  fuelDayLabel: string;
  source: "adaptive" | "estimated";
  /** Which inputs actually influenced this specific number — surfaced so a
      member-facing "why this number" explanation can be built without
      re-deriving it (see buildTargetRationale below). */
  usedHeightBasedBmr: boolean;
  goalBias: WeightGoalBias;
  cyclePhaseAdjustKcal: number;
  complianceAdjustKcal: number;
  /** Non-null exactly when a goal-timeline adjustment was applied (see
      DailyTargetInput.goalTimelineAdjustKcal) — the actual kcal/day used. */
  goalTimelineAdjustKcal: number | null;
  hitSafetyFloor: boolean;
}

export function computeDailyTarget(input: DailyTargetInput): DailyTarget {
  const band = fuelBandForLoad(input.load);
  const usedHeightBasedBmr = input.tdee === null && input.heightCm != null && ageFromDob(input.dateOfBirth, input.date) !== null;

  const baseKcal =
    input.tdee !== null
      ? input.tdee.kcal
      : coldStartMaintenanceKcal(
          input.bodyWeightKg,
          band.day,
          input.gender,
          input.dateOfBirth,
          input.date,
          input.heightCm ?? null
        );

  const hasGoalTimeline = input.goalTimelineAdjustKcal != null;
  const goalAdjusted = hasGoalTimeline
    ? baseKcal + input.goalTimelineAdjustKcal!
    : applyGoalAdjustment(baseKcal, input.goalBias, input.bodyWeightKg);
  const cycleAdjustKcal = cyclePhaseAdjustmentKcal(input.cyclePhase ?? null);
  const complianceAdjustKcal = input.yesterdayComplianceKcal ?? 0;
  const withAdjustments = Math.round(goalAdjusted + complianceAdjustKcal + cycleAdjustKcal);
  const floorKcal = Math.round(input.bodyWeightKg * SAFETY_FLOOR_KCAL_PER_KG);
  const finalKcal = Math.max(floorKcal, withAdjustments);

  const macros = macrosForCalorieTarget(finalKcal, input.bodyWeightKg, band);

  return {
    ...macros,
    fuelDay: band.day,
    fuelDayLabel: band.label,
    source: input.tdee !== null ? "adaptive" : "estimated",
    usedHeightBasedBmr,
    goalBias: input.goalBias,
    cyclePhaseAdjustKcal: cycleAdjustKcal,
    complianceAdjustKcal,
    goalTimelineAdjustKcal: hasGoalTimeline ? input.goalTimelineAdjustKcal! : null,
    hitSafetyFloor: finalKcal === floorKcal && withAdjustments < floorKcal,
  };
}

// Member-facing "why this number" lines, in display order — built from
// exactly the inputs computeDailyTarget actually used (see DailyTarget's
// tracked fields above), not re-derived or guessed. Deterministic and
// cheap: no AI call, safe to render every time the Nutrition tab opens.
export function buildTargetRationale(target: DailyTarget): string[] {
  const lines: string[] = [];

  lines.push(
    target.source === "adaptive"
      ? "Your base number comes from your own logged weight and food trend, not a formula — it's learned from what's actually happened to your weight given what you've eaten."
      : target.usedHeightBasedBmr
        ? "Your base number uses a standard BMR formula (weight, height, age) scaled for today's training, since there isn't enough logged history yet to learn your real trend."
        : "Your base number is estimated from your bodyweight and today's training load — add your height in Profile for a more precise starting point, or keep logging weight and food to unlock a trend-based number."
  );

  lines.push(`Today is a "${target.fuelDayLabel}" — your calories and carbs scale with how much you're training around today.`);

  if (target.goalTimelineAdjustKcal !== null) {
    if (target.goalTimelineAdjustKcal !== 0) {
      lines.push(
        `${target.goalTimelineAdjustKcal > 0 ? "+" : ""}${target.goalTimelineAdjustKcal} kcal to hit the pace your weight/body-fat goal timeline needs, capped at a safe rate for your bodyweight.`
      );
    }
  } else if (target.goalBias !== "maintain") {
    lines.push(
      target.goalBias === "lose"
        ? "Adjusted down for your weight-loss goal."
        : "Adjusted up for your muscle-gain goal."
    );
  }

  if (target.cyclePhaseAdjustKcal > 0) {
    lines.push(`+${target.cyclePhaseAdjustKcal} kcal for the luteal phase of your cycle, when energy needs tend to run a little higher.`);
  }

  if (target.complianceAdjustKcal !== 0) {
    lines.push(
      target.complianceAdjustKcal > 0
        ? `+${target.complianceAdjustKcal} kcal today since you ate under target yesterday.`
        : `${target.complianceAdjustKcal} kcal today since you ate over target yesterday.`
    );
  }

  if (target.hitSafetyFloor) {
    lines.push("This is held at a safe minimum for your bodyweight rather than going lower, regardless of the adjustments above.");
  }

  return lines;
}

// ─── Member-initiated override bounds (AI chat "Apply this target") ────
//
// A member can set their own manual target from the AI Nutrition Coach
// chat (see app/api/mobile/nutrition/target/member-override/route.ts).
// SAFETY_FLOOR_KCAL_PER_KG is still the hard floor; this adds the
// corresponding ceiling so a member can't self-set something extreme
// without it being flagged. 45 kcal/kg comfortably covers a legitimate
// high-demand day (match day + muscle-gain goal + full compliance
// catch-up all stacked) without functioning as a second calorie formula.
const MEMBER_OVERRIDE_MAX_KCAL_PER_KG = 45;
const MACRO_KCAL_TOLERANCE = 60;

export interface MemberTargetOverrideInput {
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
}

export function validateMemberTargetOverride(
  bodyWeightKg: number,
  input: MemberTargetOverrideInput
): { ok: true } | { ok: false; message: string } {
  const { calories, proteinG, carbsG, fatG } = input;

  if (![calories, proteinG, carbsG, fatG].every((n) => Number.isFinite(n) && n >= 0)) {
    return { ok: false, message: "Calories and macros must be non-negative numbers." };
  }

  const floorKcal = Math.round(bodyWeightKg * SAFETY_FLOOR_KCAL_PER_KG);
  if (calories < floorKcal) {
    return { ok: false, message: `That's below a safe minimum (${floorKcal} kcal) for your bodyweight.` };
  }

  const maxKcal = Math.round(bodyWeightKg * MEMBER_OVERRIDE_MAX_KCAL_PER_KG);
  if (calories > maxKcal) {
    return {
      ok: false,
      message: `That's above what can be set directly here (${maxKcal} kcal max) — talk to your coach for anything higher.`,
    };
  }

  const macroKcal = proteinG * 4 + carbsG * 4 + fatG * 9;
  if (Math.abs(macroKcal - calories) > MACRO_KCAL_TOLERANCE) {
    return { ok: false, message: "Those macros don't add up to that calorie total." };
  }

  return { ok: true };
}

// ═══ v2: weekly targets ═══════════════════════════════════════════════════
//
// See docs/nutrition-targets-v2-plan-2026-10.md. MacroFactor-style: only
// complete food days teach expenditure, the learned number moves gradually
// at a Monday check-in, the week gets one budget, and that budget is spread
// evenly or by training. Everything below is pure; the resolver in
// lib/nutrition-target-data.ts feeds it records.

export type { CalorieDistribution };
export type DayLogStatus = "complete" | "incomplete";

function isoDaysFrom(dateISO: string, days: number): string {
  const d = new Date(`${dateISO}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function mondayOf(dateISO: string): string {
  const day = new Date(`${dateISO}T00:00:00Z`).getUTCDay();
  return isoDaysFrom(dateISO, day === 0 ? -6 : 1 - day);
}

// ─── Complete days ──────────────────────────────────────────────────────

export interface DiaryDay {
  date: string;
  calories: number;
  /** How many of breakfast/lunch/dinner/snack have at least one entry. */
  mealSlotsLogged: number;
  status: DayLogStatus | null;
}

const COMPLETE_MIN_MEAL_SLOTS = 3;
const COMPLETE_MIN_SHARE_OF_TARGET = 0.6;

// A day teaches expenditure only when it is complete: marked complete, or it
// looks complete (3+ meal slots and 60%+ of what that day's target would
// have been). Marked incomplete or empty never counts.
export function isCompleteDay(day: DiaryDay, referenceTargetKcal: number | null): boolean {
  if (day.status === "incomplete" || day.calories <= 0) return false;
  if (day.status === "complete") return true;
  return (
    day.mealSlotsLogged >= COMPLETE_MIN_MEAL_SLOTS &&
    referenceTargetKcal !== null &&
    day.calories >= referenceTargetKcal * COMPLETE_MIN_SHARE_OF_TARGET
  );
}

// ─── Trend weight ───────────────────────────────────────────────────────

const TREND_ALPHA = 0.1;

// Exponentially smoothed scale weight, one value per calendar day from the
// first weigh-in to throughDate. Gaps between weigh-ins are linearly
// interpolated (so a weekly weigher's trend still moves), the last value is
// carried forward, and same-day weigh-ins are averaged.
export function trendWeightByDate(logs: WeightPoint[], throughDate: string): Map<string, number> {
  const byDate = new Map<string, number[]>();
  for (const p of logs) {
    if (p.date > throughDate) continue;
    const arr = byDate.get(p.date) ?? [];
    arr.push(p.weightKg);
    byDate.set(p.date, arr);
  }
  const daily = [...byDate.entries()]
    .map(([date, ws]) => ({ date, w: ws.reduce((a, b) => a + b, 0) / ws.length }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const out = new Map<string, number>();
  if (daily.length === 0) return out;

  let trend = daily[0].w;
  let next = 0;
  for (let date = daily[0].date; date <= throughDate; date = isoDaysFrom(date, 1)) {
    while (next + 1 < daily.length && daily[next + 1].date <= date) next++;
    const prev = daily[next];
    const after = daily[next + 1];
    const scale =
      prev.date === date || !after
        ? prev.w
        : prev.w + ((after.w - prev.w) * daysBetween(prev.date, date)) / daysBetween(prev.date, after.date);
    trend = date === daily[0].date ? scale : trend + TREND_ALPHA * (scale - trend);
    out.set(date, trend);
  }
  return out;
}

// ─── Learned expenditure ────────────────────────────────────────────────

const LEARN_WINDOW_DAYS = 14;
const LEARN_MIN_COMPLETE_DAYS = 7;
const LEARN_MIN_WEIGH_INS = 4;
const LEARN_RATE = 0.25;
const LEARN_MAX_STEP_KCAL = 150;

export interface ExpenditureInput {
  /** Formula estimate (see formulaExpenditureKcal) — the starting point. */
  formulaKcal: number;
  weightLogs: WeightPoint[];
  diaryDays: DiaryDay[];
  /** Daily goal adjustment in force, used only to judge "looks complete". */
  goalAdjustKcal: number;
  /** Dates whose weigh-ins and food days must not teach the estimate
      (pregnancy, the weeks after a birth, breastfeeding). `to` null = still
      running. A week whose 14-day window touches the span is skipped. */
  pause?: { from: string; to: string | null } | null;
  /** The Monday check-in this estimate is for; data up to the day before counts. */
  checkInDate: string;
}

export interface ExpenditureEstimate {
  kcal: number;
  source: "formula" | "learned";
  learnedWeeks: number;
  completeDaysLast14: number;
}

// Walks every Monday from the first data up to checkInDate. At each one,
// if the last 14 days had enough complete food days and weigh-ins, the
// estimate moves 25% of the way to what those days imply, capped at
// ±150 kcal a week. Deterministic: the same records give the same number,
// so nothing has to be stored.
export function learnExpenditure(input: ExpenditureInput): ExpenditureEstimate {
  const { formulaKcal, weightLogs, diaryDays, goalAdjustKcal, checkInDate, pause } = input;
  const trend = trendWeightByDate(weightLogs, isoDaysFrom(checkInDate, -1));
  const weighInDates = new Set(weightLogs.map((p) => p.date));
  const diaryByDate = new Map(diaryDays.map((d) => [d.date, d]));

  const allDates = [...weighInDates, ...diaryDays.map((d) => d.date)].sort();
  let estimate = formulaKcal;
  let learnedWeeks = 0;
  let completeDaysLast14 = 0;
  if (allDates.length === 0) return { kcal: Math.round(estimate), source: "formula", learnedWeeks, completeDaysLast14 };

  for (let monday = isoDaysFrom(mondayOf(allDates[0]), 7); monday <= checkInDate; monday = isoDaysFrom(monday, 7)) {
    const windowStart = isoDaysFrom(monday, -LEARN_WINDOW_DAYS);
    const windowEnd = isoDaysFrom(monday, -1);
    const reference = estimate + goalAdjustKcal;
    if (pause && windowEnd >= pause.from && (pause.to === null || windowStart <= pause.to)) continue;

    const intake: number[] = [];
    let weighIns = 0;
    for (let d = windowStart; d <= windowEnd; d = isoDaysFrom(d, 1)) {
      const day = diaryByDate.get(d);
      if (day && isCompleteDay(day, reference)) intake.push(day.calories);
      if (weighInDates.has(d)) weighIns++;
    }
    if (monday === checkInDate) completeDaysLast14 = intake.length;
    if (intake.length < LEARN_MIN_COMPLETE_DAYS || weighIns < LEARN_MIN_WEIGH_INS) continue;

    const beforeWindow = isoDaysFrom(windowStart, -1);
    const startTrend = trend.get(beforeWindow) ?? trend.get(windowStart);
    const endTrend = trend.get(windowEnd);
    if (startTrend === undefined || endTrend === undefined) continue;
    const span = trend.has(beforeWindow) ? LEARN_WINDOW_DAYS : LEARN_WINDOW_DAYS - 1;

    const avgIntake = intake.reduce((a, b) => a + b, 0) / intake.length;
    const observed = avgIntake - ((endTrend - startTrend) * KCAL_PER_KG_FAT) / span;
    if (!Number.isFinite(observed) || observed < MIN_PLAUSIBLE_TDEE || observed > MAX_PLAUSIBLE_TDEE) continue;

    estimate += Math.max(-LEARN_MAX_STEP_KCAL, Math.min(LEARN_MAX_STEP_KCAL, LEARN_RATE * (observed - estimate)));
    learnedWeeks++;
  }

  return { kcal: Math.round(estimate), source: learnedWeeks > 0 ? "learned" : "formula", learnedWeeks, completeDaysLast14 };
}

// ─── Formula expenditure + resting burn ─────────────────────────────────

const RESTING_KCAL_PER_KG_FALLBACK = 22;

// Mifflin-St Jeor when height and age are known, otherwise a bodyweight
// approximation nudged by the same gender multiplier as the cold-start path.
export function restingKcal(
  bodyWeightKg: number,
  gender: Gender,
  dateOfBirth: string | null,
  asOfDate: string,
  heightCm: number | null
): number {
  const age = ageFromDob(dateOfBirth, asOfDate);
  if (heightCm !== null && age !== null) {
    return Math.round(10 * bodyWeightKg + 6.25 * heightCm - 5 * age + MIFFLIN_GENDER_CONSTANT[gender]);
  }
  return Math.round(bodyWeightKg * RESTING_KCAL_PER_KG_FALLBACK * GENDER_MULTIPLIER[gender]);
}

// The starting expenditure: the cold-start maintenance number averaged over
// the week's planned fuel days, so one heavy day doesn't set the baseline.
export function formulaExpenditureKcal(
  bodyWeightKg: number,
  gender: Gender,
  dateOfBirth: string | null,
  asOfDate: string,
  heightCm: number | null,
  weekFuelDays: FuelDay[]
): number {
  const days: FuelDay[] = weekFuelDays.length > 0 ? weekFuelDays : ["standard"];
  const total = days.reduce(
    (sum, day) => sum + coldStartMaintenanceKcal(bodyWeightKg, day, gender, dateOfBirth, asOfDate, heightCm),
    0
  );
  return Math.round(total / days.length);
}

// Standard activity factors (the Harris-Benedict / Mifflin convention):
// mostly sitting, lightly active, moderately active, very active.
export const ACTIVITY_FACTOR: Record<ActivityLevel, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  very: 1.725,
};

// The starting expenditure when the member has told us how active they are:
// resting burn x the matching factor. Preferred over formulaExpenditureKcal,
// whose fuel bands are tuned for carb periodisation and read moderate
// training as a light week.
export function activityExpenditureKcal(restingBurnKcal: number, level: ActivityLevel): number {
  return Math.round(restingBurnKcal * ACTIVITY_FACTOR[level]);
}

// The activity question is about life OUTSIDE training (desk job, walking),
// and its factors are the textbook ones for people who don't exercise, so
// planned training is added on top. Net MET (gross minus the resting 1 MET
// already in the resting burn) x bodyweight x hours, per planned session.
const TRAINING_NET_MET: Record<TrainingIntensity, number> = { light: 2.5, moderate: 4, heavy: 5.5 };
const DEFAULT_SESSION_MINS = 60;

export interface TrainingBurn {
  /** Average extra kcal a day from the week's planned training. */
  kcalPerDay: number;
  sessionsPerWeek: number;
}

/**
 * Planned training from the member's weekly plan; when they have no plan,
 * the training days a week they gave at sign-up, as moderate hour-long
 * sessions. Rest entries count for nothing.
 */
export function trainingBurnKcal(
  sessions: WeeklyTrainingSession[],
  bodyWeightKg: number,
  fallbackDaysPerWeek: number | null
): TrainingBurn {
  const training = sessions.filter((s) => s.activityType !== "rest");
  if (training.length > 0) {
    const weekly = training.reduce(
      (sum, s) =>
        sum + TRAINING_NET_MET[s.intensity ?? "moderate"] * bodyWeightKg * ((s.estimatedDurationMins ?? DEFAULT_SESSION_MINS) / 60),
      0
    );
    return { kcalPerDay: Math.round(weekly / 7), sessionsPerWeek: training.length };
  }
  const days = Math.max(0, Math.min(7, Math.round(fallbackDaysPerWeek ?? 0)));
  const weekly = days * TRAINING_NET_MET.moderate * bodyWeightKg * (DEFAULT_SESSION_MINS / 60);
  return { kcalPerDay: Math.round(weekly / 7), sessionsPerWeek: days };
}

// ─── Goal pace ──────────────────────────────────────────────────────────

/** Offered paces, % of bodyweight per week. */
export const PACE_OPTIONS = {
  lose: [-0.25, -0.5, -0.75, -1.0],
  gain: [0.25, 0.5],
} as const;
const MIN_PACE_PCT = -1.0;
const MAX_PACE_PCT = 0.5;

export function defaultPaceForGoal(primaryGoal: string): number {
  if (primaryGoal === "Weight Loss") return -0.5;
  if (primaryGoal === "Build Muscle") return 0.25;
  return 0;
}

export function clampPace(pacePctPerWeek: number): number {
  return Math.max(MIN_PACE_PCT, Math.min(MAX_PACE_PCT, pacePctPerWeek));
}

// % of bodyweight per week -> kcal per day.
export function paceAdjustKcal(pacePctPerWeek: number, bodyWeightKg: number): number {
  return Math.round(((clampPace(pacePctPerWeek) / 100) * bodyWeightKg * KCAL_PER_KG_FAT) / 7);
}

// ─── Minimum + weekly budget ────────────────────────────────────────────

export const SEX_FLOOR_KCAL: Record<Gender, number> = {
  Female: 1200,
  Male: 1500,
  Other: 1350,
};
const MAX_DEFICIT_SHARE = 0.25;

export function minimumDailyAverageKcal(gender: Gender, restingBurnKcal: number, expenditureKcal: number): number {
  return Math.round(Math.max(SEX_FLOOR_KCAL[gender], restingBurnKcal, expenditureKcal * (1 - MAX_DEFICIT_SHARE)));
}

export interface WeeklyBudget {
  weekBudgetKcal: number;
  dailyAverageKcal: number;
  /** The goal adjustment actually applied after the minimum (kcal/day). */
  appliedAdjustKcal: number;
  minimumApplied: boolean;
  /** A loss pace had to be slowed to respect the minimum. */
  paceLimited: boolean;
}

export function weeklyBudget(expenditureKcal: number, goalAdjustKcal: number, minimumAverageKcal: number): WeeklyBudget {
  const wanted = Math.round(expenditureKcal + goalAdjustKcal);
  const minimumApplied = wanted < minimumAverageKcal;
  const dailyAverageKcal = minimumApplied ? minimumAverageKcal : wanted;
  return {
    weekBudgetKcal: dailyAverageKcal * 7,
    dailyAverageKcal,
    appliedAdjustKcal: dailyAverageKcal - Math.round(expenditureKcal),
    minimumApplied,
    paceLimited: minimumApplied && goalAdjustKcal < 0,
  };
}

// ─── Spreading the week ─────────────────────────────────────────────────

const FUEL_DAY_WEIGHT: Record<FuelDay, number> = {
  reduced: 0.9,
  standard: 1.0,
  full: 1.1,
  match: 1.2,
};
const DAY_SHARE_MIN = 0.8;
const DAY_SHARE_MAX = 1.2;

// Seven daily kcal figures (Mon..Sun) that always sum to the weekly budget.
// "training" weights days by planned fuel day, clamped to ±20% of the
// average; luteal days get +120 taken evenly from the rest; no day falls
// below the floor.
export function distributeWeek(input: {
  weekBudgetKcal: number;
  distribution: CalorieDistribution;
  fuelDays: FuelDay[];
  lutealDays?: boolean[];
  dayFloorKcal: number;
}): number[] {
  const { weekBudgetKcal, distribution, fuelDays, dayFloorKcal } = input;
  const n = 7;
  const luteal = input.lutealDays ?? Array<boolean>(n).fill(false);
  const avg = weekBudgetKcal / n;

  let shares: number[] = distribution === "training" ? fuelDays.map((d) => FUEL_DAY_WEIGHT[d]) : Array<number>(n).fill(1);
  for (let i = 0; i < 20; i++) {
    const mean = shares.reduce((a, b) => a + b, 0) / n;
    shares = shares.map((s) => Math.max(DAY_SHARE_MIN, Math.min(DAY_SHARE_MAX, s / mean)));
  }
  // Clamping leaves the shares a little off a mean of 1; hand the remainder
  // to the days that aren't pinned at a limit, so no day breaks the ±20%.
  const isFree = (s: number) => s > DAY_SHARE_MIN + 1e-9 && s < DAY_SHARE_MAX - 1e-9;
  const residual = n - shares.reduce((a, b) => a + b, 0);
  const freeTotal = shares.filter(isFree).reduce((a, b) => a + b, 0);
  if (freeTotal > 0) shares = shares.map((s) => (isFree(s) ? s + (residual * s) / freeTotal : s));
  let days = shares.map((s) => s * avg);

  const lutealCount = luteal.filter(Boolean).length;
  if (lutealCount > 0 && lutealCount < n) {
    const take = (LUTEAL_PHASE_ADJUST_KCAL * lutealCount) / (n - lutealCount);
    days = days.map((k, i) => (luteal[i] ? k + LUTEAL_PHASE_ADJUST_KCAL : k - take));
  }

  // Lift any day under the floor, paid for by the days above it.
  for (let i = 0; i < 5; i++) {
    const shortfall = days.reduce((s, k) => s + Math.max(0, dayFloorKcal - k), 0);
    if (shortfall <= 0) break;
    const spare = days.reduce((s, k) => s + Math.max(0, k - dayFloorKcal), 0);
    days = days.map((k) => (k < dayFloorKcal ? dayFloorKcal : k - (spare > 0 ? ((k - dayFloorKcal) / spare) * shortfall : 0)));
  }

  const rounded = days.map((k) => Math.round(k));
  const drift = weekBudgetKcal - rounded.reduce((a, b) => a + b, 0);
  if (drift !== 0) {
    // Rounding drift (a few kcal) goes to the day nearest the average, which
    // is never one pinned at a limit or the floor.
    let nearest = 0;
    for (let i = 1; i < n; i++) if (Math.abs(rounded[i] - avg) < Math.abs(rounded[nearest] - avg)) nearest = i;
    rounded[nearest] += drift;
  }
  return rounded;
}

// ─── Who decides the distribution ───────────────────────────────────────

export type DistributionSource = "coach-locked" | "member" | "coach" | "default";

export function resolveDistribution(input: {
  coachDistribution: CalorieDistribution | null;
  coachLocked: boolean;
  memberDistribution: CalorieDistribution | null;
  isMembershipTier: boolean;
}): { distribution: CalorieDistribution; source: DistributionSource } {
  if (input.coachLocked && input.coachDistribution) return { distribution: input.coachDistribution, source: "coach-locked" };
  if (input.memberDistribution) return { distribution: input.memberDistribution, source: "member" };
  if (input.coachDistribution) return { distribution: input.coachDistribution, source: "coach" };
  return { distribution: input.isMembershipTier ? "training" : "even", source: "default" };
}
