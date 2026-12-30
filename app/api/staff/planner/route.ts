import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { savePlannerItem, type PlannerInput } from "@/lib/social-planner";
import { authorizeStaffRequest } from "@/lib/staff-auth";

// POST /api/staff/planner. Adds a planner item (a post or a key date), or changes one when `id` is given. S&C's own social planner, so platform operator only
// (gyms.moderate). It is a notebook: nothing here posts to Instagram or Facebook.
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

  const result = savePlannerItem(body as PlannerInput);
  if (!result.ok) return NextResponse.json({ success: false, message: result.message }, { status: result.status });
  return NextResponse.json({ success: true, message: "Saved.", data: result.item }, { status: 200 });
}
