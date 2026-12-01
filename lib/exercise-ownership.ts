// Who may change an exercise. The exercise library is shared: every gym and every member can see and use every exercise. An exercise a gym added can be changed or deleted only by
// that gym (and by S&C's own staff and the platform operator, who can change any of them). An exercise with no gym is S&C's own (owner decision 2026-12-01).
import { isPlatformLevelStaff } from "@/lib/gym-scope";

export const EXERCISE_NOT_YOURS_MESSAGE = "That exercise was added by another gym, so only that gym (and S&C) can change it. You can add your own version.";
export const SHARED_LIBRARY_MESSAGE = "The shared exercise library is managed by S&C. You can add your own exercises on the Exercises page.";

export function canEditExercise(staff: { role?: string | null; gymId?: string | null }, exercise: { gymId?: string | null }): boolean {
  if (isPlatformLevelStaff(staff)) return true;
  return !!staff.gymId && exercise.gymId === staff.gymId;
}

/** For the list: who added it, in words a person recognises. */
export function exerciseOwnerLabel(staff: { gymId?: string | null }, exercise: { gymId?: string | null }): "S&C" | "Your gym" | "Another gym" {
  if (!exercise.gymId) return "S&C";
  return exercise.gymId === (staff.gymId ?? null) ? "Your gym" : "Another gym";
}
