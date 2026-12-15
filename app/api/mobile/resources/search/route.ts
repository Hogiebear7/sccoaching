import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { cleanQuery, ResearchUnavailableError, searchPapers } from "@/lib/research-papers";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { resourcesGate } from "@/lib/research-routes";
import { requireTenantAccessForUserId } from "@/lib/tenant-request";

// Search public research papers (Europe PMC / PubMed) for the Resources area. Free for every signed-in member: it spends none of the owner's money.
// GET /api/mobile/resources/search?q=creatine+strength&page=1
export async function GET(request: NextRequest) {
  const userId = verifyRequestSession(request)?.userId ?? null;
  const tenantLock = userId ? requireTenantAccessForUserId(userId) : null;
  if (tenantLock) return tenantLock;
  const gate = resourcesGate(userId, "search", 20);
  if ("refusal" in gate) return gate.refusal;

  const q = cleanQuery(request.nextUrl.searchParams.get("q") ?? "");
  if (q.length < 3) {
    return NextResponse.json({ success: false, message: "Type at least 3 letters to search." }, { status: 400 });
  }
  const page = Number.parseInt(request.nextUrl.searchParams.get("page") ?? "1", 10);

  try {
    const papers = await searchPapers(q, Number.isFinite(page) ? page : 1);
    return NextResponse.json({ success: true, data: { query: q, papers } });
  } catch (err) {
    if (err instanceof ResearchUnavailableError) {
      return NextResponse.json({ success: false, message: err.message }, { status: 502 });
    }
    console.error("Research search failed:", err);
    return NextResponse.json({ success: false, message: "The research search is not available right now. Try again in a minute." }, { status: 502 });
  }
}
