import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { fetchPaper, isPaperId, ResearchUnavailableError } from "@/lib/research-papers";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { resourcesGate } from "@/lib/research-routes";
import { requireTenantAccessForUserId } from "@/lib/tenant-request";

// One paper's details and abstract, from Europe PMC. Free for every signed-in member.
// GET /api/mobile/resources/paper?id=MED:12345678
export async function GET(request: NextRequest) {
  const userId = verifyRequestSession(request)?.userId ?? null;
  const tenantLock = userId ? requireTenantAccessForUserId(userId) : null;
  if (tenantLock) return tenantLock;
  const gate = resourcesGate(userId, "paper", 30);
  if ("refusal" in gate) return gate.refusal;

  const id = request.nextUrl.searchParams.get("id") ?? "";
  if (!isPaperId(id)) {
    return NextResponse.json({ success: false, message: "That is not a paper we can open." }, { status: 400 });
  }

  try {
    const paper = await fetchPaper(id);
    if (!paper) return NextResponse.json({ success: false, message: "That paper could not be found." }, { status: 404 });
    return NextResponse.json({ success: true, data: { paper } });
  } catch (err) {
    if (err instanceof ResearchUnavailableError) {
      return NextResponse.json({ success: false, message: err.message }, { status: 502 });
    }
    console.error("Research paper fetch failed:", err);
    return NextResponse.json({ success: false, message: "The research search is not available right now. Try again in a minute." }, { status: 502 });
  }
}
