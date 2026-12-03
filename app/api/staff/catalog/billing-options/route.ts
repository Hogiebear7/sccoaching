import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  findMembershipBillingOptionById,
  findMembershipCategoryById,
  findMembershipPackageById,
  findUserById,
  saveMembershipBillingOption,
  type BillingType,
  type MembershipBillingOptionRecord,
} from "@/lib/db";
import { isPlatformGym } from "@/lib/gym-payments";
import { isGlobalCatalogPackage, staffAuthorizedForCatalogPackage } from "@/lib/gym-scope";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { cleanPaymentLink } from "@/lib/payment-link";
import { stripeConnectEnabled } from "@/lib/gym-stripe";
import { checkPriceAudience } from "@/lib/workplace-settings";
import { can } from "@/lib/permissions";
import { requireTenantAccess } from "@/lib/tenant-request";

const BILLING_TYPES: BillingType[] = ["recurring", "one_time"];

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
    packageId,
    name,
    billingType,
    intervalUnit,
    intervalCount,
    priceEur,
    currency,
    visible,
    sortOrder,
    stripePriceId,
    paymentLinkUrl,
    audience,
  } = (body ?? {}) as Record<string, unknown>;

  if (typeof packageId !== "string") {
    return NextResponse.json({ success: false, message: "A valid package is required." }, { status: 400 });
  }
  const targetPackage = findMembershipPackageById(packageId);
  // Cross-gym folded into the same response as a missing package. Global
  // (app-only) packages are exempt, so any gym's staff can still price the
  // one platform-wide product.
  if (
    !targetPackage ||
    !staffAuthorizedForCatalogPackage(user, targetPackage, findMembershipCategoryById(targetPackage.categoryId))
  ) {
    return NextResponse.json({ success: false, message: "A valid package is required." }, { status: 400 });
  }
  if (typeof name !== "string" || !name.trim()) {
    return NextResponse.json({ success: false, message: "Option name is required." }, { status: 400 });
  }
  if (typeof billingType !== "string" || !BILLING_TYPES.includes(billingType as BillingType)) {
    return NextResponse.json({ success: false, message: "A valid billing type is required." }, { status: 400 });
  }

  if (typeof priceEur !== "string" || !priceEur.trim() || Number.isNaN(Number(priceEur)) || Number(priceEur) <= 0) {
    return NextResponse.json({ success: false, message: "A price greater than zero is required." }, { status: 400 });
  }

  // Recurring options need a cadence; one-time options carry none.
  let unit: "month" | "year" | null = null;
  let count: number | null = null;
  if (billingType === "recurring") {
    if (intervalUnit !== "month" && intervalUnit !== "year") {
      return NextResponse.json({ success: false, message: "Choose a monthly or yearly interval." }, { status: 400 });
    }
    const c = Number(intervalCount);
    if (!Number.isInteger(c) || c <= 0 || c > 24) {
      return NextResponse.json({ success: false, message: "Interval count must be a whole number between 1 and 24." }, { status: 400 });
    }
    unit = intervalUnit;
    count = c;
  }

  const existing = typeof id === "string" && id.trim() ? findMembershipBillingOptionById(id) : undefined;
  if (typeof id === "string" && id.trim() && !existing) {
    return NextResponse.json({ success: false, message: "This billing option no longer exists." }, { status: 404 });
  }
  // An update can move an option to a different packageId (see above) — the
  // TARGET package is already authorized; this additionally requires the
  // option's CURRENT package to be one the staff member may touch, so a
  // cross-gym staff member can't hijack an option they don't own by moving
  // it into one of their own packages. Folded into the same not-found
  // response as a genuinely missing option.
  if (existing) {
    const existingPackage = findMembershipPackageById(existing.packageId);
    const existingCategory = existingPackage ? findMembershipCategoryById(existingPackage.categoryId) : undefined;
    if (!existingPackage || !staffAuthorizedForCatalogPackage(user, existingPackage, existingCategory)) {
      return NextResponse.json({ success: false, message: "This billing option no longer exists." }, { status: 404 });
    }
  }

  // Any gym but S&C is paid directly (lib/gym-payments.ts): its price carries its own payment link and never one of S&C's Stripe price ids.
  const targetCategory = findMembershipCategoryById(targetPackage.categoryId);
  const paidDirect = !isGlobalCatalogPackage(targetPackage) && !!targetCategory && !isPlatformGym(targetCategory.gymId);
  let link: string | null = null;
  if (paidDirect) {
    if (paymentLinkUrl === undefined) link = existing?.paymentLinkUrl ?? null;
    else {
      const cleaned = cleanPaymentLink(paymentLinkUrl);
      if (!cleaned.ok) return NextResponse.json({ success: false, message: cleaned.message }, { status: 400 });
      link = cleaned.value;
    }
  }
  const amountCents = Math.round(Number(priceEur) * 100);
  // A payment link charges whatever was set up with the provider, so a changed price needs the link checked too.
  const linkMayBeOutOfDate = !stripeConnectEnabled() && !!link && !!existing && existing.paymentLinkUrl === link && existing.amountCents !== amountCents;

  // Workplace gyms only: the one dropdown answer this price is for (lib/workplace.ts). Left out of the request = left as it is.
  let limitedTo = existing?.audience ?? null;
  if (audience !== undefined) {
    const checked = checkPriceAudience(isGlobalCatalogPackage(targetPackage) ? null : targetCategory?.gymId ?? null, audience);
    if (!checked.ok) return NextResponse.json({ success: false, message: checked.message }, { status: 400 });
    limitedTo = checked.value;
  }

  const now = new Date().toISOString();
  const option: MembershipBillingOptionRecord = {
    ...existing,
    id: existing?.id ?? randomUUID(),
    packageId,
    name: name.trim(),
    billingType: billingType as BillingType,
    intervalUnit: unit,
    intervalCount: count,
    amountCents,
    currency: typeof currency === "string" && currency.trim() ? currency.trim().toLowerCase() : existing?.currency ?? "eur",
    visible: typeof visible === "boolean" ? visible : existing?.visible ?? true,
    sortOrder: Number.isFinite(Number(sortOrder)) ? Math.trunc(Number(sortOrder)) : existing?.sortOrder ?? 0,
    stripePriceId: !paidDirect && typeof stripePriceId === "string" && stripePriceId.trim() ? stripePriceId.trim() : null,
    paymentLinkUrl: link,
    audience: limitedTo,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  saveMembershipBillingOption(option);

  return NextResponse.json(
    {
      success: true,
      message: linkMayBeOutOfDate ? "Price saved. Now check that your payment link charges the new amount." : existing ? "Billing option updated." : "Billing option created.",
      data: { id: option.id },
    },
    { status: 200 }
  );
}
