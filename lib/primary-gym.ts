// S&C Performance Coaching's own slug in the gyms table (see
// lib/gyms-schema.ts) — used wherever app code needs to single out "the
// gym this app itself belongs to" from the rest of the directory, e.g. the
// nearby-search route's "recommended" pin.
//
// Duplicated (not imported) in scripts/seed-primary-gym.mjs, matching the
// existing APP_SUBSCRIPTION_PACKAGE_SLUG precedent between
// lib/tier-grant.ts and scripts/seed-app-subscription-package.mjs — plain
// .mjs scripts here run directly via node, not through the Next.js/TS
// build, so they can't import a .ts module. Keep both in sync if this ever
// changes.
export const PRIMARY_GYM_SLUG = "sc-performance-coaching";

// S&C's own gym has no record in the live datastore (the seed script was never run there), so without this S&C would have no gym code and would not appear in the app's gym search.
// This stands in for it, built from the public contact details, only for those two jobs (the gym code and the gym search). It is never saved, and a real record with the primary slug
// always wins. Liscarton, Navan: 53.6714, -6.7441.
import { CONTACT_INFO } from "./content";
import type { GymRecord } from "./gyms-schema";

export const PRIMARY_GYM_FALLBACK: GymRecord = {
  id: "primary-gym",
  slug: PRIMARY_GYM_SLUG,
  name: "S&C Performance Coaching",
  tagline: "Small-group strength and conditioning in Navan",
  description: null,
  ownerUserId: "",
  contactEmail: CONTACT_INFO.email,
  contactPhone: CONTACT_INFO.phone,
  addressLine: CONTACT_INFO.location,
  latitude: 53.6714,
  longitude: -6.7441,
  status: "active",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

/** The gyms, plus S&C's stand-in when the datastore has no record for S&C. */
export function withPrimaryGym(gyms: readonly GymRecord[]): GymRecord[] {
  return gyms.some((g) => g.slug === PRIMARY_GYM_SLUG) ? [...gyms] : [...gyms, PRIMARY_GYM_FALLBACK];
}
