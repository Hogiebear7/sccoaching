// What to call the coach on a class: their name, and their email only when no name is on file. The class lists send it in a field still
// called coachEmail, because installed app builds read that key.
import { findProfileByUserId, findUserById } from "@/lib/db";

export function coachLabel(userId: string): string {
  return findProfileByUserId(userId)?.fullName?.trim() || findUserById(userId)?.email || "Unknown coach";
}
