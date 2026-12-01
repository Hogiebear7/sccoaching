import { findExercises } from "@/lib/db";
import { canEditExercise, exerciseOwnerLabel } from "@/lib/exercise-ownership";
import { requireStaffPage } from "@/lib/staff-auth";
import { ExercisesView } from "./ExercisesView";

export default async function StaffExercisesPage() {
  const staff = await requireStaffPage("exercises.manage");
  // Everyone sees every exercise; each row says who added it, and only the ones this gym may change can be edited or deleted.
  const exercises = findExercises().map((e) => ({ ...e, editable: canEditExercise(staff, e), owner: exerciseOwnerLabel(staff, e) }));
  return <ExercisesView exercises={exercises} />;
}
