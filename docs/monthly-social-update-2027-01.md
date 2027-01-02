# Social media update in the monthly report email (January 2027)

**What it is.** A small optional box on Staff > Briefings (Monthly view). A gym manager reads three numbers from their own Instagram or Facebook insights once a month
(posts published, people reached, new followers) and can add one line to highlight. The monthly report email (`lib/jobs/monthly-report-email.ts`) then carries a short
"Social media" section. It is not a social media manager: nothing connects to Instagram or Facebook, nothing posts, nothing is fetched.

**Who sees what.** Each manager saves and sees only their own gym's figures, taken from their account (never from the request). The platform owner's are S&C's own gym
(`gymId` null, the same gym the platform owner's monthly report is addressed to). A gym that enters nothing gets an email exactly as before.

**Data.** An optional `socialUpdates` list on the datastore (`SocialUpdateRecord` in `lib/db.ts`: gymId, month "YYYY-MM", posts, reach, newFollowers, highlight, updatedAt, updatedBy).
Same pattern as `socialPlanner` and `campaigns`: absent by default, no migration, nothing written until a manager saves. Removing the feature leaves an unused `socialUpdates` entry and nothing else.
Saving a month with everything empty removes that month's entry.

**Route.** `POST /api/staff/social-update` (`reports.view`, own-tenant, lockout enforced like `staff/exports`). Validation in `lib/social-update.ts`: whole numbers 0 to 100 million or empty, highlight up to 160 characters.

**Tests.** `__tests__/lib/social-update.test.ts`, `__tests__/api/staff-social-update.test.ts`, `__tests__/api/social-update-datastore.test.ts` (real temporary datastore: gyms stay separate, re-save replaces, empty clears),
and a new case in `__tests__/lib/monthly-report-email.test.ts` (section only for a gym that entered figures; HTML is escaped).

**Not in this change.** No weekly email change, no member-facing change, no mobile app change, no Instagram connection.
