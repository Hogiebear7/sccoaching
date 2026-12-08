import { randomUUID } from "crypto";

import { classStartMs } from "@/lib/class-time";
import {
  findBookingsByClassId,
  findClassById,
  findClassWorkoutByClassId,
  findWorkoutSessionByUserAndClass,
  saveWorkoutSession,
  type WorkoutSessionRecord,
} from "@/lib/db";

// Prepopulates a booked member's Workouts tab with the class's staff-set
// workout as soon as either side of the link exists: the member books a
// class that already has a workout, or staff save/edit a workout for a
// class that already has bookings. Either path lands here.
//
// Before the class starts the coach's workout is the whole truth: members cannot
// edit a class workout until the class has begun (see app/api/workouts/update),
// so every sync replaces what the member has with the coach's latest version.
// Exercises the coach removed disappear, new ones appear, and the order follows
// the coach's. From the class start time on, the member's copy is theirs: a sync
// never touches an existing session again (it still creates one for a member who
// has none, such as someone who books after the class has begun).
export function classHasStarted(classRecord: { date: string; startTime: string }, nowMs: number = Date.now()): boolean {
  return nowMs >= classStartMs(classRecord.date, classRecord.startTime);
}

// Upserts ONE member's session for a class workout template. No-op if the
// class has no template yet.
export function syncClassWorkoutToMember(classId: string, userId: string): void {
  const template = findClassWorkoutByClassId(classId);
  if (!template) return;

  const classRecord = findClassById(classId);
  if (!classRecord) return;

  const existing = findWorkoutSessionByUserAndClass(userId, classId);
  if (existing && classHasStarted(classRecord)) return;
  const now = new Date().toISOString();

  const session: WorkoutSessionRecord = {
    id: existing?.id ?? randomUUID(),
    userId,
    date: classRecord.date,
    title: classRecord.title,
    durationMins: classRecord.durationMins,
    notes: template.notes,
    exercises: template.exercises,
    runs: template.runs ?? [],
    classId,
    recordedByStaffId: existing?.recordedByStaffId ?? template.updatedByStaffId,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  saveWorkoutSession(session);
}

// Syncs every currently booked member for a class — used right after staff
// save/edit the class workout template, so anyone already booked gets it
// (or its edits) without staff having to check them in first.
export function syncClassWorkoutToAllBooked(classId: string): number {
  const template = findClassWorkoutByClassId(classId);
  if (!template) return 0;

  const bookings = findBookingsByClassId(classId);
  for (const booking of bookings) {
    syncClassWorkoutToMember(classId, booking.userId);
  }
  return bookings.length;
}
