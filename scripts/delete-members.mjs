// Permanently delete specific member accounts and everything they own —
// direct data-layer equivalent of lib/db.ts's deleteUserAndOwnedRecords(),
// used here because that function is normally reached through
// /api/staff/members/[userId]/delete, which deliberately refuses to hard
// delete an ACTIVE member (archive-first is the safety rail for real member
// data). This script is for clearing seed/test accounts during development,
// so it intentionally skips that precondition — never point it at real
// member data.
//
//   npm run delete:members -- alex@demo.local morgan@demo.local
//   npm run delete:members -- alex@demo.local morgan@demo.local --confirm
//
// Safety:
//  - Dry run by default; nothing is written without --confirm.
//  - Never removes a staff account (coach/admin/admin_manager/staff), even
//    if its email is passed by mistake.
//  - Backs up data/db.json to data/db.json.bak-<ts> before writing.
// Set GYM_DB_PATH to target a different db file (used by tests).

import { createHash } from "crypto";
import { copyFileSync, existsSync } from "fs";
import { fileURLToPath } from "url";
import { createRequire } from "node:module";
const { readForScript, writeForScript } = createRequire(import.meta.url)("../lib/datastore/core.js");

const DB_PATH = process.env.GYM_DB_PATH ?? fileURLToPath(new URL("../data/db.json", import.meta.url));
const args = process.argv.slice(2);
const CONFIRM = args.includes("--confirm");
const emails = args.filter((a) => a !== "--confirm").map((e) => e.toLowerCase());

if (emails.length === 0) {
  console.error("Usage: npm run delete:members -- <email> [<email> ...] [--confirm]");
  process.exit(1);
}

if (!existsSync(DB_PATH)) {
  console.error(`✗ Database not found at ${DB_PATH}.`);
  process.exit(1);
}

const { db, token: dbToken } = readForScript(DB_PATH);
const users = db.users ?? [];

const STAFF_ROLES = new Set(["coach", "admin", "admin_manager", "staff"]);

const targets = users.filter((u) => emails.includes(u.email.toLowerCase()));
const notFound = emails.filter((e) => !users.some((u) => u.email.toLowerCase() === e));
const refusedStaff = targets.filter((u) => STAFF_ROLES.has(u.role));
const candidates = targets.filter((u) => !STAFF_ROLES.has(u.role));

// ── Google Play protection (mirrors lib/db.ts findProtectedPlayEntitlementInDb and lib/member-deletion-guard.ts) ──────────
// A member with a paid Google Play entitlement that is still running (active, past_due, paused, or cancelled but inside the
// paid period) is REFUSED, never deleted: Google would keep billing with nothing tracking it. Ended entitlements proceed, and
// their purchase records are ANONYMISED, not deleted. Keep in sync with those two files.
const NOW_MS = Date.now();
function protectedPlayState(userId) {
  for (const p of db.googlePlayPurchases ?? []) {
    if (p.userId !== userId || p.revokedAt) continue;
    if (p.status === "active" || p.status === "in_grace_period" || p.status === "paused") return p.status;
    if (p.status === "canceled" && typeof p.expiryTimeMillis === "number" && p.expiryTimeMillis > NOW_MS) return "canceled_until_expiry";
  }
  // An App Store subscription that is still paid for: auto-renewing, cancelled-until-expiry, or in a retry state.
  for (const p of db.appStorePurchases ?? []) {
    if (p.userId !== userId || p.revokedAt) continue;
    if (p.status === "in_grace_period" || p.status === "billing_retry") return p.status;
    if (p.status === "active") {
      if (p.autoRenewing) return "active";
      if (typeof p.expiresDateMillis === "number" && p.expiresDateMillis > NOW_MS) return "canceled_until_expiry";
    }
  }
  const sub = (db.subscriptions ?? []).find((s) => s.userId === userId);
  if (sub?.provider === "google_play" && ["active", "past_due", "paused"].includes(sub.status)) {
    const lapsed = sub.status === "active" && sub.currentPeriodEnd && new Date(sub.currentPeriodEnd).getTime() < NOW_MS;
    if (!lapsed) return sub.status;
  }
  return null;
}
const deletedOwnerId = (userId) => "deleted:" + createHash("sha256").update("member-deletion:" + userId).digest("hex").slice(0, 16);
const refusedPlay = candidates.filter((u) => protectedPlayState(u.id));
const doomed = candidates.filter((u) => !protectedPlayState(u.id));
const doomedIds = new Set(doomed.map((u) => u.id));

// Mirrors MEMBER_OWNED_COLLECTIONS in lib/db.ts — keep in sync.
const BY_USER_ID = [
  "profiles", "resetTokens", "mobileHandoffTokens", "communityPrivacy", "workoutComments", "workoutLikes",
  "emailChangeRequests", "programmes", "trainingPrograms", "gymProfiles",
  "workoutSessions", "aiMessages", "bodyWeightLogs", "bodyFatLogs", "bookings", "noShows",
  "attendanceWatchlist", "subscriptions", "recoveryLogs", "waterLogs", "waitlistEntries",
  "cycleSettings", "cyclePrivacyPreferences", "pregnancyStatus", "pushSubscriptions", "expoPushTokens", "notifications",
  "purchases", "passLedger", "pendingCancellationCredits", "coachNotes", "staffMemberStars", "weeklyTrainingSchedules",
  "nutritionTargets", "nutritionDayStatuses", "foodEntries", "foodIdentificationOverrides", "foodSubmissions",
  "recipes", "shoppingListItems", "foodFavorites", "savedMeals", "trainingTemplates", "dishes", "bugReports",
  "digitalEntitlements", "aiReservations", "aiTrialSlots", "workplaceMembers",
];

const report = {};
for (const key of BY_USER_ID) {
  const arr = db[key] ?? [];
  report[key] = arr.filter((r) => doomedIds.has(r.userId)).length;
}
report.googlePlayPurchasesAnonymised = (db.googlePlayPurchases ?? []).filter((p) => doomedIds.has(p.userId)).length;
report.appStorePurchasesAnonymised = (db.appStorePurchases ?? []).filter((p) => doomedIds.has(p.userId)).length;
report.messages = (db.messages ?? []).filter((m) => doomedIds.has(m.memberId)).length;
// Custom foods use ownerUserId, not userId — see lib/db.ts's deleteUserAndOwnedRecords.
report.customFoods = (db.customFoods ?? []).filter((f) => doomedIds.has(f.ownerUserId)).length;
// Follows use followerId/followingId; comment reports use reporterId — neither has userId.
report.follows = (db.follows ?? []).filter((f) => doomedIds.has(f.followerId) || doomedIds.has(f.followingId)).length;
report.commentReports = (db.commentReports ?? []).filter((r) => doomedIds.has(r.reporterId)).length;

console.log(`\nDelete members — ${CONFIRM ? "APPLYING" : "DRY RUN"}\n`);
if (notFound.length > 0) console.log(`⚠ Not found (skipped): ${notFound.join(", ")}`);
if (refusedPlay.length > 0) console.log(`⚠ Refused (active Google Play subscription, nothing deleted): ${refusedPlay.map((u) => u.email).join(", ")}`);
if (refusedStaff.length > 0) console.log(`⚠ Refused (staff account, skipped): ${refusedStaff.map((u) => u.email).join(", ")}`);
console.log(`\nMembers to delete (${doomed.length}):`);
doomed.forEach((u) => console.log(`  ✗ ${u.fullName ?? u.email} <${u.email}>`));
console.log(`\nRecords to remove:`);
for (const [key, n] of Object.entries(report)) {
  if (n > 0) console.log(`  ${key.padEnd(24)} ${n}`);
}

if (doomed.length === 0) {
  console.log(`\nNothing to do.\n`);
  process.exit(0);
}

if (!CONFIRM) {
  console.log(`\nNothing written. Re-run with --confirm to apply.\n`);
  process.exit(0);
}

const backup = `${DB_PATH}.bak-${Date.now()}`;
copyFileSync(DB_PATH, backup);

db.users = users.filter((u) => !doomedIds.has(u.id));
for (const key of BY_USER_ID) {
  if (Array.isArray(db[key])) db[key] = db[key].filter((r) => !doomedIds.has(r.userId));
}
// Purchase records are anonymised, never deleted (see the Google Play protection block above).
if (Array.isArray(db.googlePlayPurchases)) {
  const at = new Date().toISOString();
  db.googlePlayPurchases = db.googlePlayPurchases.map((p) => (doomedIds.has(p.userId) ? { ...p, userId: deletedOwnerId(p.userId), anonymizedAt: at, updatedAt: at } : p));
}
if (Array.isArray(db.appStorePurchases)) {
  const at = new Date().toISOString();
  db.appStorePurchases = db.appStorePurchases.map((p) => (doomedIds.has(p.userId) ? { ...p, userId: deletedOwnerId(p.userId), anonymizedAt: at, updatedAt: at } : p));
}
db.messages = (db.messages ?? []).filter((m) => !doomedIds.has(m.memberId));
if (Array.isArray(db.customFoods)) db.customFoods = db.customFoods.filter((f) => !doomedIds.has(f.ownerUserId));
if (Array.isArray(db.follows)) db.follows = db.follows.filter((f) => !doomedIds.has(f.followerId) && !doomedIds.has(f.followingId));
if (Array.isArray(db.commentReports)) db.commentReports = db.commentReports.filter((r) => !doomedIds.has(r.reporterId));

writeForScript(DB_PATH, db, dbToken);

console.log(`\n✓ Deleted ${doomed.length} account(s) and their owned records.`);
console.log(`  Backup written: ${backup}\n`);
