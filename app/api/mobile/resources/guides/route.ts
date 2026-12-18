import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { GUIDES, guideGroup, signedGuidePath } from "@/lib/guides";
import { hasAccess } from "@/lib/member-access";
import { resolveMemberAccessForUser } from "@/lib/membership-entitlement";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { resourcesGate } from "@/lib/research-routes";
import { requireTenantAccessForUserId } from "@/lib/tenant-request";

// The S&C guides for the Resources area. A paid-plan feature (App Subscription or gym Membership) for members of the primary gym; a Free member gets the titles but no links, so the app can show them locked; other gyms get an empty list because the guides carry the S&C brand.
// Reads nothing from the datastore except the member's own account, and writes nothing.
// GET /api/mobile/resources/guides
export async function GET(request: NextRequest) {
  const userId = verifyRequestSession(request)?.userId ?? null;
  const tenantLock = userId ? requireTenantAccessForUserId(userId) : null;
  if (tenantLock) return tenantLock;
  const gate = resourcesGate(userId, "guides", 30);
  if ("refusal" in gate) return gate.refusal;

  if (gate.user.gymId) return NextResponse.json({ success: true, data: { guides: [], locked: false } });
  // Each guide of a paid member comes with a link that works for 15 minutes; the PDFs themselves are not publicly reachable.
  const locked = !hasAccess(resolveMemberAccessForUser(gate.user.id), "guides");
  const guides = GUIDES.map((g) => ({ id: g.id, title: g.title, topic: g.topic, ...guideGroup(g), summary: g.summary, path: locked ? null : signedGuidePath(g.id) }));
  return NextResponse.json({ success: true, data: { guides, locked } });
}
