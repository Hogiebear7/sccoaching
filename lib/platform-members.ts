// How many members a gym pays S&C for (its price band, lib/tenant-pricing.ts). SERVER-ONLY.
//
// Ordinary gyms: every member account that isn't archived. Workplace gyms (owner decision 2026-12-03): staff can register just to book events and
// treatments, so only people with a paid gym Membership count. When the company pays for everyone to have the full app, everyone counts.
import { findGymById, findMembersInGym } from "./db";
import { resolveMemberAccessForUser } from "./membership-entitlement";

export function countsOnlyPaidMembers(gymId: string): boolean {
  const gym = findGymById(gymId);
  return gym?.workplaceAllowed === true && gym.fullAppForAll !== true;
}

export function platformMemberCount(gymId: string): number {
  const members = findMembersInGym(gymId);
  return countsOnlyPaidMembers(gymId) ? members.filter((m) => resolveMemberAccessForUser(m.id).gymMembership).length : members.length;
}
