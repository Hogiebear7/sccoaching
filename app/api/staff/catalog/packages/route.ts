import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  findClassCategories,
  findMembershipCategoryById,
  findMembershipPackageById,
  findUserById,
  saveMembershipPackage,
  ACCESS_TYPES,
  BILLING_CHANNELS,
  DELIVERY_CHANNELS,
  type AccessType,
  type BillingChannel,
  type ClassCategory,
  type DeliveryChannel,
  type MembershipPackageRecord,
  type PackageType,
  type SessionAllowanceType,
} from "@/lib/db";
import { slugifyCatalog } from "@/lib/catalog";
import { isValidOfferDate } from "@/lib/limited-offer";
import { staffAuthorizedForCatalogPackage } from "@/lib/gym-scope";
import { resolveCoverAltInput, resolveCoverImageInput } from "@/lib/image-upload";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { can, isPlatformOperator } from "@/lib/permissions";
import { requireTenantAccess } from "@/lib/tenant-request";

const PACKAGE_TYPES: PackageType[] = ["membership", "pass", "top_up"];
const ALLOWANCE_TYPES: SessionAllowanceType[] = ["unlimited", "fixed_count", "single_use"];

export async function POST(request: NextRequest) {
  const userId = verifyRequestSession(request)?.userId ?? null;
  const user = userId ? findUserById(userId) : undefined;
  if (!user || !can(user.role, "catalog.manage")) {
    return NextResponse.json({ success: false, message: "Only staff can manage the catalog." }, { status: user ? 403 : 401 });
  }

  const tenantLock = requireTenantAccess(user);
  if (tenantLock) return tenantLock;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }

  const {
    id,
    categoryId,
    name,
    shortDescription,
    fullDescription,
    packageType,
    sessionAllowanceType,
    sessionAllowanceCount,
    eligibleClassTypes,
    visible,
    sortOrder,
    stripeProductId,
    imageUrl,
    imageAlt,
    deliveryChannel,
    billingChannel,
    accessType,
    introOnly,
    availableFrom,
    availableUntil,
    newMembersOnly,
    passValidityDays,
    passStartsAtFirstSession,
    passStartWithinDays,
  } = (body ?? {}) as Record<string, unknown>;

  if (typeof categoryId !== "string") {
    return NextResponse.json({ success: false, message: "A valid category is required." }, { status: 400 });
  }
  const requestedCategory = findMembershipCategoryById(categoryId);
  if (!requestedCategory) {
    return NextResponse.json({ success: false, message: "A valid category is required." }, { status: 400 });
  }
  if (typeof name !== "string" || !name.trim()) {
    return NextResponse.json({ success: false, message: "Package name is required." }, { status: 400 });
  }
  if (typeof packageType !== "string" || !PACKAGE_TYPES.includes(packageType as PackageType)) {
    return NextResponse.json({ success: false, message: "A valid package type is required." }, { status: 400 });
  }
  if (typeof sessionAllowanceType !== "string" || !ALLOWANCE_TYPES.includes(sessionAllowanceType as SessionAllowanceType)) {
    return NextResponse.json({ success: false, message: "A valid session allowance type is required." }, { status: 400 });
  }

  // Count is required for fixed_count; single_use defaults to 1; unlimited = null.
  let allowanceCount: number | null = null;
  if (sessionAllowanceType === "fixed_count") {
    const n = Number(sessionAllowanceCount);
    if (!Number.isInteger(n) || n <= 0 || n > 1000) {
      return NextResponse.json({ success: false, message: "Session count must be a whole number between 1 and 1000." }, { status: 400 });
    }
    allowanceCount = n;
  } else if (sessionAllowanceType === "single_use") {
    allowanceCount = 1;
  }

  // eligibleClassTypes must be known class-category slugs; empty = all.
  const activeSlugs = new Set(findClassCategories().map((c) => c.slug));
  const eligible: ClassCategory[] = Array.isArray(eligibleClassTypes)
    ? Array.from(new Set(eligibleClassTypes.filter((s): s is string => typeof s === "string" && activeSlugs.has(s))))
    : [];

  const existing = typeof id === "string" && id.trim() ? findMembershipPackageById(id) : undefined;
  if (typeof id === "string" && id.trim() && !existing) {
    return NextResponse.json({ success: false, message: "This package no longer exists." }, { status: 404 });
  }
  // Cross-gym folded into the same not-found response as a genuinely
  // missing package — never reveals that a cross-gym package exists.
  // Global (app-only) packages are exempt, so any gym's staff can still
  // edit the one platform-wide product.
  if (existing) {
    const existingCategory = findMembershipCategoryById(existing.categoryId);
    if (!staffAuthorizedForCatalogPackage(user, existing, existingCategory)) {
      return NextResponse.json({ success: false, message: "This package no longer exists." }, { status: 404 });
    }
  }

  if (deliveryChannel !== undefined && !DELIVERY_CHANNELS.includes(deliveryChannel as DeliveryChannel)) {
    return NextResponse.json({ success: false, message: "A valid delivery channel is required." }, { status: 400 });
  }
  if (billingChannel !== undefined && !BILLING_CHANNELS.includes(billingChannel as BillingChannel)) {
    return NextResponse.json({ success: false, message: "A valid billing channel is required." }, { status: 400 });
  }
  if (accessType !== undefined && !ACCESS_TYPES.includes(accessType as AccessType)) {
    return NextResponse.json({ success: false, message: "A valid access type is required." }, { status: 400 });
  }

  const requestedDeliveryChannel: DeliveryChannel =
    (deliveryChannel as DeliveryChannel | undefined) ?? existing?.deliveryChannel ?? "in_person";

  // Flipping a package into or out of the global app-only exception is a
  // real ownership/security transition (it changes whether every gym's
  // staff can see and edit it), not a cosmetic relabel — this route has no
  // approved policy for who may do that, so it's refused outright rather
  // than guessed at. Ordinary in_person/hybrid changes are untouched.
  if (
    existing &&
    existing.deliveryChannel !== requestedDeliveryChannel &&
    (existing.deliveryChannel === "app_only" || requestedDeliveryChannel === "app_only")
  ) {
    return NextResponse.json(
      { success: false, message: "Changing a package's delivery channel to or from App-only isn't supported yet." },
      { status: 400 }
    );
  }

  // Creating a NEW package as app_only is a real ownership/security boundary
  // (see isGlobalCatalogPackage's own comment in lib/gym-scope.ts): the one
  // platform-wide App Subscription product must never be creatable by any
  // gym's own staff — only the platform operator, per the approved catalog
  // tenant-isolation policy. staffAuthorizedForCatalogPackage below can't
  // catch this on its own — it deliberately treats EVERY app_only package as
  // globally authorized (that's the whole point of the existing exception,
  // for managing the one already-approved product day to day); this checks
  // the one thing that exception was never meant to cover: whether a BRAND
  // NEW app_only package may be created in the first place. Only gates
  // creation (no `existing`) — editing the pre-existing App Subscription
  // package's own details (name, visibility, etc.) is unchanged, exactly
  // like every other in_person/hybrid package any gym's staff already
  // manages. Reuses the same generic "valid category" message as the
  // authorization check just below, so a gym-staff attempt reveals nothing
  // about platform_operator, or that app_only is even a recognized concept.
  if (!existing && requestedDeliveryChannel === "app_only" && !isPlatformOperator(user.role)) {
    return NextResponse.json({ success: false, message: "A valid category is required." }, { status: 400 });
  }

  // Target-category ownership — covers both a fresh create and an update
  // that tries to move the package into a different category. Folded into
  // the same "valid category" response used when the category doesn't
  // exist at all.
  if (!staffAuthorizedForCatalogPackage(user, { deliveryChannel: requestedDeliveryChannel }, requestedCategory)) {
    return NextResponse.json({ success: false, message: "A valid category is required." }, { status: 400 });
  }

  const cover = resolveCoverImageInput(imageUrl);
  if (!cover.ok) {
    return NextResponse.json({ success: false, message: "That cover image is invalid or too large." }, { status: 400 });
  }

  const coverAlt = resolveCoverAltInput(imageAlt);
  if (!coverAlt.ok) {
    return NextResponse.json({ success: false, message: "That image description is too long." }, { status: 400 });
  }

  // Limited-time offer settings (lib/limited-offer.ts). Left out of the request = keep what is saved; null or "" clears. Only a Pass can carry them.
  const isPass = packageType === "pass";
  const dateOf = (v: unknown, keep: string | null | undefined): string | null | "bad" => (v === undefined ? keep ?? null : v === null || v === "" ? null : isValidOfferDate(v) ? v : "bad");
  const from = dateOf(availableFrom, existing?.availableFrom);
  const until = dateOf(availableUntil, existing?.availableUntil);
  if (from === "bad" || until === "bad") return NextResponse.json({ success: false, message: "Use real dates for the sale period." }, { status: 400 });
  if (from && until && until < from) return NextResponse.json({ success: false, message: "The sale can't end before it starts." }, { status: 400 });
  const daysOf = (v: unknown, keep: number | null | undefined): number | null | "bad" => (v === undefined ? keep ?? null : v === null || v === "" ? null : Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 730 ? Number(v) : "bad");
  const validity = daysOf(passValidityDays, existing?.passValidityDays);
  const startWithin = daysOf(passStartWithinDays, existing?.passStartWithinDays);
  if (validity === "bad" || startWithin === "bad") return NextResponse.json({ success: false, message: "Days must be whole numbers from 1 to 730." }, { status: 400 });
  const startsAtFirst = typeof passStartsAtFirstSession === "boolean" ? passStartsAtFirstSession : existing?.passStartsAtFirstSession ?? false;
  if (isPass && startsAtFirst && !validity) return NextResponse.json({ success: false, message: "Say how many days the pass lasts once the first session is booked." }, { status: 400 });

  const now = new Date().toISOString();
  const pkg: MembershipPackageRecord = {
    id: existing?.id ?? randomUUID(),
    categoryId,
    name: name.trim(),
    slug: existing?.slug ?? slugifyCatalog(name.trim()) ?? randomUUID().slice(0, 8),
    shortDescription: typeof shortDescription === "string" && shortDescription.trim() ? shortDescription.trim() : null,
    fullDescription: typeof fullDescription === "string" && fullDescription.trim() ? fullDescription.trim() : null,
    packageType: packageType as PackageType,
    sessionAllowanceType: sessionAllowanceType as SessionAllowanceType,
    sessionAllowanceCount: allowanceCount,
    eligibleClassTypes: eligible,
    visible: typeof visible === "boolean" ? visible : existing?.visible ?? true,
    sortOrder: Number.isFinite(Number(sortOrder)) ? Math.trunc(Number(sortOrder)) : existing?.sortOrder ?? 0,
    stripeProductId: typeof stripeProductId === "string" && stripeProductId.trim() ? stripeProductId.trim() : null,
    imageUrl: cover.value === undefined ? existing?.imageUrl ?? null : cover.value,
    imageAlt: coverAlt.value === undefined ? existing?.imageAlt ?? null : coverAlt.value,
    deliveryChannel: requestedDeliveryChannel,
    billingChannel: (billingChannel as BillingChannel) ?? existing?.billingChannel ?? "stripe_web",
    // A trial pass is only ever a Pass; anything else is never one. Left out of the request = keep what is saved.
    introOnly: packageType === "pass" ? (typeof introOnly === "boolean" ? introOnly : existing?.introOnly ?? false) : false,
    ...(isPass
      ? {
          availableFrom: from,
          availableUntil: until,
          newMembersOnly: typeof newMembersOnly === "boolean" ? newMembersOnly : existing?.newMembersOnly ?? false,
          passValidityDays: validity,
          passStartsAtFirstSession: startsAtFirst,
          passStartWithinDays: startWithin,
        }
      : {}),
    accessType: (accessType as AccessType) ?? existing?.accessType ?? (packageType === "top_up" ? "add_on" : packageType === "pass" ? "pass" : "membership"),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  saveMembershipPackage(pkg);

  return NextResponse.json(
    { success: true, message: existing ? "Package updated." : "Package created.", data: { id: pkg.id } },
    { status: 200 }
  );
}
