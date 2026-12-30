import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { deletePlannerItem } from "@/lib/social-planner";
import { authorizeStaffRequest } from "@/lib/staff-auth";

// POST /api/staff/planner/delete { id }. Removes a planner item. Platform operator only (gyms.moderate). Nothing else is touched.
export async function POST(request: NextRequest) {
  const auth = authorizeStaffRequest(request, "gyms.moderate");
  if (!auth.ok) return auth.response;

  let id: unknown;
  try {
    id = ((await request.json()) as { id?: unknown })?.id;
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }
  if (typeof id !== "string" || !id) return NextResponse.json({ success: false, message: "Which item?" }, { status: 400 });
  if (!deletePlannerItem(id)) return NextResponse.json({ success: false, message: "That item no longer exists." }, { status: 404 });
  return NextResponse.json({ success: true, message: "Deleted." }, { status: 200 });
}
