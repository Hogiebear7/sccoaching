import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { deleteCampaign } from "@/lib/campaigns";
import { authorizeStaffRequest } from "@/lib/staff-auth";

// POST /api/staff/campaigns/delete { id }. Removes a homepage campaign. Platform operator only (gyms.moderate). Nothing else is touched.
export async function POST(request: NextRequest) {
  const auth = authorizeStaffRequest(request, "gyms.moderate");
  if (!auth.ok) return auth.response;

  let id: unknown;
  try {
    id = ((await request.json()) as { id?: unknown })?.id;
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }
  if (typeof id !== "string" || !id) return NextResponse.json({ success: false, message: "Which campaign?" }, { status: 400 });
  if (!deleteCampaign(id)) return NextResponse.json({ success: false, message: "That campaign no longer exists." }, { status: 404 });
  return NextResponse.json({ success: true, message: "Deleted." }, { status: 200 });
}
