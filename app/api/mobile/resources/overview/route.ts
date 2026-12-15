import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { aiAllowanceRefusal, aiFailureResponse } from "@/lib/ai-allowance-response";
import { hasAiConsent } from "@/lib/ai-consent";
import { AI_UNAVAILABLE_CODE, AI_UNAVAILABLE_MESSAGE } from "@/lib/ai-stream";
import { generatePaperOverview, isAiConfigured } from "@/lib/ai";
import { hasAccess } from "@/lib/member-access";
import { resolveMemberAccessForUser } from "@/lib/membership-entitlement";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { getCachedSummary, setCachedSummary } from "@/lib/paper-summary-cache";
import { cleanQuery, fetchOverviewPapers, OVERVIEW_MIN_PAPERS, ResearchUnavailableError } from "@/lib/research-papers";
import { resourcesGate } from "@/lib/research-routes";
import { requireTenantAccessForUserId } from "@/lib/tenant-request";

// One combined overview of the best papers on a topic (reviews and meta-analyses first). App Subscription feature, needs AI consent, and the server
// fetches the abstracts itself: the app only sends the topic words. Every claim in the answer carries the number of the paper it came from.
// POST /api/mobile/resources/overview  { "q": "benefits of creatine" }
export async function POST(request: NextRequest) {
  const userId = verifyRequestSession(request)?.userId ?? null;
  const tenantLock = userId ? requireTenantAccessForUserId(userId) : null;
  if (tenantLock) return tenantLock;
  const gate = resourcesGate(userId, "overview", 4);
  if ("refusal" in gate) return gate.refusal;
  const { user } = gate;

  if (!hasAccess(resolveMemberAccessForUser(user.id), "paperSummaries")) {
    return NextResponse.json({ success: false, message: "Paper overviews need the App Subscription." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "That request was not understood." }, { status: 400 });
  }
  const raw = (body as { q?: unknown } | null)?.q;
  const q = typeof raw === "string" ? cleanQuery(raw) : "";
  if (q.length < 3) return NextResponse.json({ success: false, message: "Type at least 3 letters to search." }, { status: 400 });

  let papers;
  try {
    papers = await fetchOverviewPapers(q);
  } catch (err) {
    if (err instanceof ResearchUnavailableError) return NextResponse.json({ success: false, message: err.message }, { status: 502 });
    console.error("Research overview fetch failed:", err);
    return NextResponse.json({ success: false, message: "The research search is not available right now. Try again in a minute." }, { status: 502 });
  }
  if (papers.length < OVERVIEW_MIN_PAPERS) {
    return NextResponse.json({ success: false, message: "Not enough papers with abstracts were found for an overview. Try different words, or open a single paper." }, { status: 422 });
  }

  const cacheKey = `overview:${q.toLowerCase()}`;
  let summary = getCachedSummary(cacheKey);
  const aiConsentRequired = !summary && !hasAiConsent(user.id);
  if (!summary && !aiConsentRequired) {
    const allowanceRefusal = aiAllowanceRefusal(user.id);
    if (allowanceRefusal) return allowanceRefusal;
    try {
      summary = await generatePaperOverview({ userId: user.id, query: q, papers });
    } catch (err) {
      const refused = aiFailureResponse(err);
      if (refused) return refused;
      console.error("Paper overview failed:", err);
      return NextResponse.json({ success: false, code: AI_UNAVAILABLE_CODE, message: AI_UNAVAILABLE_MESSAGE }, { status: 502 });
    }
    if (isAiConfigured()) setCachedSummary(cacheKey, summary);
  }

  // The numbered list the summary's [1], [2]... refer to, in the same order. Abstracts are not sent back: the app opens a paper for those.
  const sources = papers.map((p, i) => ({ number: i + 1, id: p.id, title: p.title, authors: p.authors, journal: p.journal, year: p.year, url: p.url, openAccess: p.openAccess }));
  return NextResponse.json({ success: true, data: { query: q, summary, aiConsentRequired, sources } });
}
