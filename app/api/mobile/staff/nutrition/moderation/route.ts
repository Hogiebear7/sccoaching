import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findAllFoodModerationRequests, findUserById } from "@/lib/db";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { isPlatformLevelStaff, PLATFORM_ONLY_MESSAGE } from "@/lib/gym-scope";
import { can } from "@/lib/permissions";

export async function GET(request: NextRequest) {
  const sessionUserId = verifyRequestSession(request)?.userId ?? null;
  const staffUser = sessionUserId ? findUserById(sessionUserId) : undefined;

  if (!staffUser) {
    return NextResponse.json({ success: false, message: "Not signed in." }, { status: 401 });
  }
  if (!can(staffUser.role, "foodCatalog.manage")) {
    return NextResponse.json({ success: false, message: "Staff access required." }, { status: 403 });
  }
  // The shared food catalog is moderated by S&C's own staff and the platform operator, not by a tenant gym.
  if (!isPlatformLevelStaff(staffUser)) return NextResponse.json({ success: false, message: PLATFORM_ONLY_MESSAGE }, { status: 403 });

  return NextResponse.json({ success: true, data: findAllFoodModerationRequests() });
}
