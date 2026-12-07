// Limited-time offers (the New Year special, owner request 2026-12-07): a package can be on sale only between two Dublin dates, and can be limited to people who have never
// had a membership. The rules live here once and are applied where the catalogue is shown AND where checkout starts, so hiding the offer is never the only thing that
// enforces it. Every field is optional: a package without them behaves exactly as before.
import { findPurchasesByUserId, type MembershipPackageRecord } from "./db";
import { hasEverHadMembership, isIntroPackage, introPassAvailableTo, INTRO_PASS_UNAVAILABLE_MESSAGE } from "./intro-pass";

type OfferFields = Pick<MembershipPackageRecord, "id" | "introOnly" | "packageType" | "availableFrom" | "availableUntil" | "newMembersOnly">;

/** Today's calendar date in Dublin, YYYY-MM-DD. */
export function dublinDate(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Dublin", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function isValidOfferDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** True when the package has no sale dates, or today (Dublin) is inside them, both ends included. */
export function onSaleNow(pkg: Pick<MembershipPackageRecord, "availableFrom" | "availableUntil">, now: Date = new Date()): boolean {
  const today = dublinDate(now);
  if (pkg.availableFrom && today < pkg.availableFrom) return false;
  if (pkg.availableUntil && today > pkg.availableUntil) return false;
  return true;
}

export const NOT_ON_SALE_MESSAGE = "This offer isn't on sale right now.";
export const NEW_MEMBERS_ONLY_MESSAGE = "This offer is only for people who have not been a member before, and can be bought once.";

function boughtThisPackage(userId: string, packageId: string): boolean {
  return findPurchasesByUserId(userId).some((p) => p.kind === "pass_pack" && p.status === "paid" && p.productId === packageId);
}

/** Why this member cannot buy the package, or null when they can. One rule for the catalogue screen, the app and checkout. */
export function packageRefusal(pkg: OfferFields, userId: string, now: Date = new Date()): string | null {
  if (!onSaleNow(pkg, now)) return NOT_ON_SALE_MESSAGE;
  if (isIntroPackage(pkg) && !introPassAvailableTo(userId)) return INTRO_PASS_UNAVAILABLE_MESSAGE;
  if (pkg.newMembersOnly === true && (hasEverHadMembership(userId) || boughtThisPackage(userId, pkg.id))) return NEW_MEMBERS_ONLY_MESSAGE;
  return null;
}
