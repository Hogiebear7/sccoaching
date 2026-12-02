import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findMembershipBillingOptionById, findMembershipCategoryById, findMembershipPackageById } from "@/lib/db";
import { isGlobalCatalogPackage, ownerGymForCatalogPackage, sameGym } from "@/lib/gym-scope";
import { can } from "@/lib/permissions";
import { recordPayment } from "@/lib/record-payment";
import { recordStaffAction } from "@/lib/staff-actions";
import { loadTenantUser, resolveTenantRequest } from "@/lib/tenant-request";

// Staff record a payment a member made directly to the gym (lib/record-payment.ts).
export async function POST(request: NextRequest, { params }: { params: Promise<{ userId: string }> }) {
  const tenant = resolveTenantRequest(request, { unauthenticatedMessage: "You must be signed in to manage memberships." });
  if (!tenant.ok) return tenant.response;
  const { user: staff, ctx } = tenant;

  if (!can(staff.role, "members.billing")) {
    return NextResponse.json({ success: false, message: "Only staff who manage billing can record a payment." }, { status: 403 });
  }

  const { userId } = await params;
  const member = loadTenantUser(ctx, userId);
  if (!member || member.role !== "member" || member.archivedAt || !sameGym(staff, member)) {
    return NextResponse.json({ success: false, message: "Member not found." }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }
  const { billingOptionId, requestId, free } = (body ?? {}) as Record<string, unknown>;
  if (typeof billingOptionId !== "string" || !billingOptionId.trim()) {
    return NextResponse.json({ success: false, message: "Choose what they paid for." }, { status: 400 });
  }
  if (typeof requestId !== "string" || !/^[A-Za-z0-9-]{8,64}$/.test(requestId)) {
    return NextResponse.json({ success: false, message: "Please reload the page and try again." }, { status: 400 });
  }

  const option = findMembershipBillingOptionById(billingOptionId.trim());
  const pkg = option ? findMembershipPackageById(option.packageId) : undefined;
  const category = pkg ? findMembershipCategoryById(pkg.categoryId) : undefined;
  // Only this gym's own prices. The App Subscription is sold in the app stores and is never recorded here.
  if (!option || !pkg || isGlobalCatalogPackage(pkg) || !category || !sameGym(staff, category)) {
    return NextResponse.json({ success: false, message: "That price does not exist." }, { status: 404 });
  }

  const result = recordPayment({ staff, member, pkg, option, ownerGym: ownerGymForCatalogPackage(pkg, category), requestId, free: free === true });
  if (!result.ok) return NextResponse.json({ success: false, message: result.message }, { status: result.status });

  if (!result.alreadyRecorded) {
    recordStaffAction(staff, member, "payment_recorded", { for: `${pkg.name} (${option.name})`, amount: free === true ? "free" : `€${(option.amountCents / 100).toFixed(2)}` });
  }
  return NextResponse.json({ success: true, message: result.message }, { status: 200 });
}
