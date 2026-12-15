import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { aiAllowanceRefusal, aiFailureResponse } from "@/lib/ai-allowance-response";
import { hasAiConsent } from "@/lib/ai-consent";
import { AI_UNAVAILABLE_CODE, AI_UNAVAILABLE_MESSAGE } from "@/lib/ai-stream";
import { generatePaperSummary, isAiConfigured } from "@/lib/ai";
import { hasAccess } from "@/lib/member-access";
import { resolveMemberAccessForUser } from "@/lib/membership-entitlement";
import { getCachedSummary, setCachedSummary } from "@/lib/paper-summary-cache";
import { fetchPaper, isPaperId, ResearchUnavailableError } from "@/lib/research-papers";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { resourcesGate } from "@/lib/research-routes";
import { requireTenantAccessForUserId } from "@/lib/tenant-request";

// A plain-English AI summary of one paper's abstract. App Subscription feature (it costs AI allowance), needs the member's AI consent, and the abstract
// is fetched here by the server from the paper's id, never taken from the app, so the summary can only be about the real paper.
// POST /api/mobile/resources/summary  { "id": "MED:12345678" }
export async function POST(request: NextRequest) {
  const userId = verifyRequestSession(request)?.userId ?? null;
  const tenantLock = userId ? requireTenantAccessForUserId(userId) : null;
  if (tenantLock) return tenantLock;
  const gate = resourcesGate(userId, "summary", 8);
  if ("refusal" in gate) return gate.refusal;
  const { user } = gate;

  if (!hasAccess(resolveMemberAccessForUser(user.id), "paperSummaries")) {
    return NextResponse.json({ success: false, message: "Paper summaries need the App Subscription." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "That request was not understood." }, { status: 400 });
  }
  const id = (body as { id?: unknown } | null)?.id;
  if (!isPaperId(id)) {
    return NextResponse.json({ success: false, message: "That is not a paper we can open." }, { status: 400 });
  }

  let paper;
  try {
    paper = await fetchPaper(id);
  } catch (err) {
    if (err instanceof ResearchUnavailableError) return NextResponse.json({ success: false, message: err.message }, { status: 502 });
    console.error("Research paper fetch failed:", err);
    return NextResponse.json({ success: false, message: "The research search is not available right now. Try again in a minute." }, { status: 502 });
  }
  if (!paper) return NextResponse.json({ success: false, message: "That paper could not be found." }, { status: 404 });
  if (!paper.abstract) {
    return NextResponse.json({ success: false, message: "This paper has no abstract to summarise. Open it to read it." }, { status: 422 });
  }

  // A summary already written (by anyone) is shown without a new AI call. A new one is only requested if this member has allowed AI.
  let summary = getCachedSummary(id);
  const aiConsentRequired = !summary && !hasAiConsent(user.id);
  if (!summary && !aiConsentRequired) {
    const allowanceRefusal = aiAllowanceRefusal(user.id);
    if (allowanceRefusal) return allowanceRefusal;
    try {
      summary = await generatePaperSummary({ userId: user.id, title: paper.title, journal: paper.journal, year: paper.year, abstract: paper.abstract });
    } catch (err) {
      const refused = aiFailureResponse(err);
      if (refused) return refused;
      console.error("Paper summary failed:", err);
      return NextResponse.json({ success: false, code: AI_UNAVAILABLE_CODE, message: AI_UNAVAILABLE_MESSAGE }, { status: 502 });
    }
    // The "not set up yet" message is not a summary and is never kept.
    if (isAiConfigured()) setCachedSummary(id, summary);
  }

  return NextResponse.json({ success: true, data: { paper, summary, aiConsentRequired, generatedByAi: summary !== null } });
}
