// A gym/business listed in the app's directory — see the Phase 2 plan
// (multi-tenant gym marketplace). S&C Performance Coaching is gym #1
// (seeded by scripts/seed-primary-gym.mjs from the constants that used to
// live only in lib/content.ts), and every other gym gets its own row here
// via the eventual self-serve signup flow.
//
// Kept in its own file rather than inline in lib/db.ts, mirroring
// profile-schema.ts's precedent — this is genuinely new, separately-evolving
// surface area (moderation status, geo, ownership) rather than a small
// addition to an existing collection.
import type { WorkplaceSettings } from "./workplace-shared";

export type GymStatus = "pending" | "active" | "suspended";

/** What the gym owes S&C for the platform (see lib/tenant-billing.ts). Absent = not billed = never restricted (the primary gym, and any gym not yet on a plan). */
export interface GymPlatformBilling {
  /** The last paid day, YYYY-MM-DD. The day after is the first day of the grace period. */
  paidThrough: string;
  /** Days of grace after paidThrough before the lockout. Absent = the platform default. */
  graceDays?: number;
  /** Where the gym pays S&C (a payment link S&C hosts, https only). Shown to the gym's own staff while they are in grace or locked. */
  payUrl?: string;
  /** The gym's customer id in S&C's own Stripe account. The platform-payment webhook finds the gym by this stored value, never by anything in the event. */
  stripeCustomerId?: string;
  /** When the gym first paid (ISO timestamp). The 14-day money-back window runs from here. */
  firstPaidAt?: string;
  /** Size-based pricing (lib/tenant-pricing.ts): the price band the gym pays for now, the billing interval, and the highest member count seen since the last renewal. */
  band?: "b50" | "b100" | "b150" | "b300" | "b500" | "b501";
  interval?: "month" | "year";
  memberHighWater?: { peak: number; since: string; last?: number; lastOn?: string };
  /** How many members the gym said it had when it subscribed (lib/tenant-member-check.ts). Absent on gyms that subscribed before this question existed: they are never member-checked. */
  declaredMembers?: number;
  /** The one-off check a week after the first payment, and its outcome. */
  memberCheck?: GymMemberCheck;
}

/** The first-week member-count check (lib/tenant-member-check.ts). "ok" and "resolved" are final; "warned" has a deadline (lockAt); "locked" pauses the gym until it moves up. */
export interface GymMemberCheck {
  /** "watching" is the first week in progress (the day-6 reading is kept); "ok" and "resolved" are quiet; "warned" has a deadline (lockAt); "locked" pauses the gym until it moves up. */
  status: "watching" | "ok" | "warned" | "locked" | "resolved";
  checkedAt: string;
  count?: number;
  requiredBand?: "b50" | "b100" | "b150" | "b300" | "b500" | "b501";
  warnedAt?: string;
  lockAt?: string;
  /** First week: whether the gym was over the line on day 6 (it is warned if still over on day 7, or on day 8 when it was over on day 6). */
  day6High?: boolean;
  /** Where a warning came from: the first-week check or the monthly check of a yearly plan. */
  source?: "first-week" | "yearly";
  /** Yearly plans: the month (YYYY-MM) of the last monthly check, so each month is checked once. */
  yearlyCheckedMonth?: string;
}

/** A tenant's own look. Both fields null = the S&C default (see lib/gym-branding.ts). */
export interface GymBranding {
  /** One accent colour, #RRGGBB, already checked for contrast on the app's dark background. */
  accentColor: string | null;
  /** https link to a png, jpg, webp or svg. */
  logoUrl: string | null;
  /** The background the logo sits on at launch and in the app header: "dark" (the app's navy, the default), "light" (white) or any #RRGGBB the gym picks (for a logo file with its own solid background). */
  logoBackground?: string | null;
}

/** A gym's own email sending domain, registered with the mail provider. See lib/gym-email-domain.ts. */
export interface GymEmailDomain {
  /** The bare domain, for example "theirgym.ie". */
  name: string;
  /** The mail provider's id for the domain. */
  resendId: string;
  /** The provider's status: pending, verified, failed, not_started, partially_verified, partially_failed. Mail only goes from the domain when "verified". */
  status: string;
  /** The part before the @ in the gym's sending address. */
  fromLocal: string;
  /** The DNS records the gym adds where it bought the domain. */
  records: { record: string; name: string; type: string; value: string; ttl?: string; priority?: number; status?: string }[];
  createdAt: string;
  verifiedAt: string | null;
}

/** One outgoing webhook a gym set up (lib/gym-webhooks.ts). */
export interface GymWebhook {
  id: string;
  /** The https address that is called. */
  url: string;
  /** Which events it wants (member.joined, booking.created, booking.cancelled, class.checked_in). */
  events: string[];
  /** Signs every message so the receiver can check it came from the platform. Shown to the gym once, when the webhook is created. */
  secret: string;
  enabled: boolean;
  createdAt: string;
  lastDeliveryAt?: string | null;
  lastStatus?: "ok" | "failed" | null;
  lastError?: string | null;
  /** Failures in a row since the last success; a webhook is switched off after 10. */
  consecutiveFailures?: number;
}

/** An API key a gym made so another tool (Zapier, Make, n8n ...) can ask this platform to do things for the gym. Only a hash is stored; the key itself is shown once. See lib/gym-api-keys.ts. */
export interface GymApiKey {
  id: string;
  name: string;
  /** SHA-256 of the key, as hex. */
  hash: string;
  /** The first characters of the key, so a person can tell keys apart ("scp_1a2b3c4d"). */
  prefix: string;
  createdAt: string;
  lastUsedAt?: string | null;
  revokedAt?: string | null;
}

export interface GymRecord {
  id: string;
  /** URL-safe, unique — e.g. "sc-performance-coaching". */
  slug: string;
  name: string;
  tagline: string | null;
  description: string | null;
  /** The staff user (role: coach/admin/admin_manager) who administers this
      gym — set at self-serve signup time; see scripts/seed-primary-gym.mjs
      for how gym #1 gets one without a real signup having happened. */
  ownerUserId: string;
  contactEmail: string;
  contactPhone: string | null;
  /** Hide the email or the phone number in the public gym search (never both: lib/gym-profile.ts). Absent = shown. */
  hideContactEmail?: boolean;
  hideContactPhone?: boolean;
  /** Free-text — was CONTACT_INFO.location in lib/content.ts. Not used for
      search/distance; latitude/longitude are. */
  addressLine: string;
  /** The Irish postcode, written like "A65 F4E2" (optional). Helps place the gym on the map and is shown with the address. */
  eircode?: string | null;
  /** Null until geocoded (self-serve signup) or hand-entered (the seed
      script, for gym #1) — see the nearby-search route for how a gym with
      no coordinates yet is simply excluded rather than erroring. */
  latitude: number | null;
  longitude: number | null;
  /** "pending" (just self-signed-up, invisible to search) → "active"
      (moderated in, appears in nearby search) → "suspended" (moderated back
      out). Never set to "active" by the signup flow itself — see
      lib/permissions.ts's "gyms.moderate" capability. */
  status: GymStatus;
  /** The gym's OWN voluntary short-term availability — full, on a break, not
      taking new enquiries right now — deliberately separate from `status`
      above, which is S&C's admin moderation of the listing itself. Optional
      so every pre-existing row (nothing has ever set this) reads as visible
      without a backfill; check via `gym.acceptingNewEnquiries !== false`,
      never a bare truthiness check, so `undefined` means "visible." Managed
      via lib/permissions.ts's "gym.manageAvailability" capability and
      app/api/mobile/gyms/my-gym/visibility/route.ts — no UI reaches this
      yet (backend foundation only; see that route's own header comment). */
  acceptingNewEnquiries?: boolean;
  /** The gym's own Stripe account, made from "Connect Stripe" (lib/gym-stripe.ts). cardPaymentsActive is what Stripe last said. */
  stripeConnect?: { accountId: string; cardPaymentsActive: boolean; startedAt: string; checkedAt: string | null };
  /** Set by the platform operator only: this gym may use workplace sign-ups. Absent = locked. */
  workplaceAllowed?: boolean;
  /** The gym's cancellation rules for treatments (lib/treatments.ts). Absent = the defaults. */
  treatmentSettings?: import("./treatments-shared").TreatmentSettings;
  /** Workplace sign-up questions, inductions and the starter spreadsheet (lib/workplace.ts). Absent or off = ordinary sign-up. */
  workplace?: WorkplaceSettings;
  /** Workplace gyms: the company pays for everyone registered to have the full app. Set only by a platform operator. Everyone then counts towards the gym's price band. */
  fullAppForAll?: boolean;
  /** The platform operator's own monthly AI limit for this gym, in euros. Unset: the limit for its size band. */
  aiCapEur?: number | null;
  /** Platform billing for this tenant. Set only by a platform operator; see lib/tenant-billing.ts. */
  platformBilling?: GymPlatformBilling;
  /** A Stripe customer made when the gym started checkout but has not paid yet. A gym with only this is NOT billed (no paid-through date, so no free days): the first paid invoice turns it into platformBilling. */
  pendingStripeCustomerId?: string;
  /** The member count the gym entered when it started checkout; becomes platformBilling.declaredMembers on the first paid invoice. */
  pendingDeclaredMembers?: number;
  /** The gym's logo and accent colour. Absent = the S&C default. Set by the gym's own owner/admin only. */
  branding?: GymBranding;
  /** The gym's own email sending domain (every gym). Absent = emails are sent in the gym's name from the platform address. */
  emailDomain?: GymEmailDomain;
  /** Outgoing webhooks (at most 5). See lib/gym-webhooks.ts. */
  webhooks?: GymWebhook[];
  /** API keys for other tools (at most 5). See lib/gym-api-keys.ts. */
  apiKeys?: GymApiKey[];
  /** The last time anyone from a gym that has not gone live used the setup pages (written at most every 10 minutes). Only kept while the gym is not live. See lib/gym-draft-expiry.ts. */
  draftLastActivityAt?: string;
  /** Set once, when the owner chose to keep an unpaid gym's saved setup for 3 more days. */
  draftExtendedUntil?: string | null;
  /** Whether members check themselves in to classes by scanning a code at the gym: "off" (the default when absent), "poster" (one printed code) or "live" (a screen whose code changes every minute). See lib/class-checkin.ts. */
  selfCheckin?: "off" | "poster" | "live";
  /** How often the live check-in code changes: "minute", "day" or "week" (the default when absent). */
  selfCheckinPeriod?: "minute" | "day" | "week";
  createdAt: string;
  updatedAt: string;
}

export function isGymStatus(value: unknown): value is GymStatus {
  return value === "pending" || value === "active" || value === "suspended";
}
