import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { GUIDES } from "@/lib/guides";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { resourcesGate } from "@/lib/research-routes";
import { requireTenantAccessForUserId } from "@/lib/tenant-request";

// The S&C guides for the Resources area. Free for every signed-in member of the primary gym; other gyms get an empty list because the guides carry the S&C brand.
// Reads nothing from the datastore except the member's own account, and writes nothing.
// GET /api/mobile/resources/guides
export async function GET(request: NextRequest) {
  const userId = verifyRequestSession(request)?.userId ?? null;
  const tenantLock = userId ? requireTenantAccessForUserId(userId) : null;
  if (tenantLock) return tenantLock;
  const gate = resourcesGate(userId, "guides", 30);
  if ("refusal" in gate) return gate.refusal;

  const guides = gate.user.gymId ? [] : GUIDES;
  return NextResponse.json({ success: true, data: { guides } });
}
