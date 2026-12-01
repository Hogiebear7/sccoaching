import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  findExerciseById,
  findExercises,
  saveExercise,
  findUserById,
  type ExerciseRecord,
  type ExerciseSection,
} from "@/lib/db";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { canEditExercise, EXERCISE_NOT_YOURS_MESSAGE } from "@/lib/exercise-ownership";
import { can } from "@/lib/permissions";

const VALID_SECTIONS: ExerciseSection[] = ["upper_push", "upper_pull", "lower_push", "lower_pull", "core", "cardio"];

export async function POST(request: NextRequest) {
  const sessionUserId = verifyRequestSession(request)?.userId ?? null;

  if (!sessionUserId) {
    return NextResponse.json(
      { success: false, message: "You must be signed in to manage exercises." },
      { status: 401 }
    );
  }

  const staffUser = findUserById(sessionUserId);

  if (!staffUser || !can(staffUser.role, "exercises.manage")) {
    return NextResponse.json(
      { success: false, message: "Only staff can manage exercises." },
      { status: 403 }
    );
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, message: "Invalid JSON body." },
      { status: 400 }
    );
  }

  const { id, name, section, description, cues } = (body ?? {}) as Record<string, unknown>;

  if (typeof name !== "string" || !name.trim()) {
    return NextResponse.json(
      { success: false, message: "Exercise name is required." },
      { status: 400 }
    );
  }

  if (typeof section !== "string" || !VALID_SECTIONS.includes(section as ExerciseSection)) {
    return NextResponse.json(
      { success: false, message: "A valid section is required." },
      { status: 400 }
    );
  }

  // Optional instructional content, length-capped so the library stays a
  // quick reference rather than hosting essays.
  if (typeof description === "string" && description.length > 1000) {
    return NextResponse.json(
      { success: false, message: "Description must be 1000 characters or fewer." },
      { status: 400 }
    );
  }
  if (typeof cues === "string" && cues.length > 600) {
    return NextResponse.json(
      { success: false, message: "Coaching cues must be 600 characters or fewer." },
      { status: 400 }
    );
  }

  const cleanName = name.trim();
  const existing = typeof id === "string" && id.trim() ? findExerciseById(id) : undefined;
  // Everyone can see every exercise, but a gym can change only the ones it added (S&C can change any).
  if (existing && !canEditExercise(staffUser, existing)) {
    return NextResponse.json({ success: false, message: EXERCISE_NOT_YOURS_MESSAGE }, { status: 403 });
  }

  // Prevent duplicate names within the same section (ignoring case).
  const duplicate = findExercises().find(
    (e) =>
      e.id !== (existing?.id ?? "") &&
      e.section === section &&
      e.name.toLowerCase() === cleanName.toLowerCase()
  );
  if (duplicate) {
    return NextResponse.json(
      { success: false, message: `An exercise named "${cleanName}" already exists in that section.` },
      { status: 400 }
    );
  }

  const now = new Date().toISOString();

  const exercise: ExerciseRecord = {
    id: existing?.id ?? randomUUID(),
    name: cleanName,
    section: section as ExerciseSection,
    description:
      typeof description === "string" && description.trim() ? description.trim() : null,
    cues: typeof cues === "string" && cues.trim() ? cues.trim() : null,
    // Added by the gym of the staff member who creates it; an edit never changes who owns it.
    gymId: existing ? existing.gymId ?? null : staffUser.gymId ?? null,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  saveExercise(exercise);

  return NextResponse.json(
    { success: true, message: existing ? "Exercise updated." : "Exercise added." },
    { status: 200 }
  );
}
