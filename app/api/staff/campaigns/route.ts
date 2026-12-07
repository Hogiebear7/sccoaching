import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { saveCampaign, type CampaignInput } from "@/lib/campaigns";
import { authorizeStaffRequest } from "@/lib/staff-auth";

// POST /api/staff/campaigns. Adds a homepage campaign, or changes one when `id` is given. The wording and dates for a limited offer on S&C's own homepage, so platform
// operator only (gyms.moderate). It changes what the homepage says and nothing else: prices, packages and sale dates live in Staff > Catalog.
export async function POST(request: NextRequest) {
  const auth = authorizeStaffRequest(request, "gyms.moderate");
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }
  if (!body || typeof body !== "object") return NextResponse.json({ success: false, message: "Invalid body." }, { status: 400 });

  const result = saveCampaign(body as CampaignInput);
  if (!result.ok) return NextResponse.json({ success: false, message: result.message }, { status: result.status });
  return NextResponse.json({ success: true, message: "Saved.", data: result.campaign }, { status: 200 });
}
