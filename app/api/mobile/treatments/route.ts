import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { resolveTenantRequest } from "@/lib/tenant-request";
import { memberTreatmentsView } from "@/lib/treatments";
import { memberWorkplaceView } from "@/lib/workplace";

// What the app's Treatments screen shows the signed-in member (lib/treatments.ts): the same view as the website's page. Booking, cancelling and
// confirming details use the same routes as the website. data is null when their gym has no treatments.
export async function GET(request: NextRequest) {
  const tenant = resolveTenantRequest(request);
  if (!tenant.ok) return tenant.response;
  const view = memberTreatmentsView(tenant.user);
  if (!view) return NextResponse.json({ success: true, data: null });
  const form = view.hasDetails ? null : memberWorkplaceView(tenant.user);
  return NextResponse.json({ success: true, data: { ...view, detailsForm: form ? { questions: form.questions, warning: form.warning } : null } });
}
