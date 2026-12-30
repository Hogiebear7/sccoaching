// Who gets which extra paragraph in the welcome emails (owner decision 2026-12-30). Everyone gets the standard email; on top of it:
//   - one goal line, from the goal they chose in their profile (and their sport, if they named one);
//   - at most ONE health line: pregnancy or a baby under 12 months, else menopause, else (gender Female, neither of those) an invitation to the cycle tracker.
// Men get the standard email plus the goal line. The health lines are worded as questions or offers, never as a statement about the person, so nothing private
// is read out in an inbox other people may see. They only describe what the app offers and carry the usual "general guidance only" line. The footer's one-click
// unsubscribe stops them. Pure: lib/comms-copy.ts turns an EmailAudience into blocks; this file only decides the audience from the profile.
import { findProfileByUserId, findPregnancyStatusByUserId } from "@/lib/db";
import type { PrimaryGoal } from "@/lib/profile-schema";

export type HealthLine = "pregnancy" | "menopause" | "cycle" | null;

export interface EmailAudience {
  goal: PrimaryGoal | null;
  sport: string | null;
  health: HealthLine;
}

const POSTNATAL_MONTHS = 12;

export function chooseHealthLine(input: {
  gender: string;
  pregnant: boolean;
  birthDateISO: string | null;
  menopause: boolean;
  cycleTrackingEnabled: boolean;
  now?: Date;
}): HealthLine {
  const now = input.now ?? new Date();
  const recentBirth = (() => {
    if (!input.birthDateISO) return false;
    const born = Date.parse(input.birthDateISO);
    return Number.isFinite(born) && now.getTime() - born <= POSTNATAL_MONTHS * 30.5 * 86_400_000;
  })();
  if (input.pregnant || recentBirth) return "pregnancy";
  if (input.menopause) return "menopause";
  if (input.gender === "Female" && !input.cycleTrackingEnabled) return "cycle";
  return null;
}

export function audienceFor(userId: string, now: Date = new Date()): EmailAudience {
  const profile = findProfileByUserId(userId);
  if (!profile) return { goal: null, sport: null, health: null };
  const pregnancy = findPregnancyStatusByUserId(userId);
  const health = chooseHealthLine({
    gender: profile.gender,
    pregnant: pregnancy?.isPregnant === true,
    birthDateISO: pregnancy?.birthDate ?? null,
    menopause: profile.menopauseSupportEnabled === true || !!profile.menopauseStage,
    cycleTrackingEnabled: profile.cycleTrackingEnabled === true,
    now,
  });
  return { goal: profile.primaryGoal || null, sport: profile.sportPlayed?.trim() || null, health };
}
