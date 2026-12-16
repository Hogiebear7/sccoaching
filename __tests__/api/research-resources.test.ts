// Resources area: paper search, a paper's abstract, and the AI summary. REAL routes and a REAL temporary datastore; Europe PMC and the AI provider are replaced.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFixture, type IapFixture } from "../helpers/iap-fixture";

const summarySpy = vi.fn(async () => "What they did\nThey tested it.");
const overviewSpy = vi.fn(async () => "What the research suggests\nIt may help [1].");
vi.mock("@/lib/ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai")>();
  return { ...actual, isAiConfigured: () => true, generatePaperSummary: (...a: unknown[]) => summarySpy(...(a as [])), generatePaperOverview: (...a: unknown[]) => overviewSpy(...(a as [])) };
});

const LITE = {
  resultList: {
    result: [
      { id: "111", source: "MED", pmid: "111", title: "Creatine and strength in trained adults.", authorString: "Smith A, Jones B.", journalTitle: "J Strength Cond Res", pubYear: "2022", isOpenAccess: "Y", doi: "10.1/abc" },
      { id: "PPR1", source: "PPR", title: "A preprint that is not PubMed" },
      { id: "222", source: "MED", pmid: "222", title: "Another one", authorString: "Lee C.", journalTitle: "Sports Med", pubYear: "2021", isOpenAccess: "N" },
    ],
  },
};
const CORE = { resultList: { result: [{ id: "111", source: "MED", pmid: "111", title: "Creatine and strength in trained adults.", authorString: "Smith A.", journalTitle: "J Strength Cond Res", pubYear: "2022", isOpenAccess: "Y", abstractText: "<h4>Background</h4><p>We tested creatine &amp; strength.</p>" }] } };
const CORE_MANY = { resultList: { result: [CORE.resultList.result[0], { id: "444", source: "MED", pmid: "444", title: "A review of creatine", pubYear: "2023", abstractText: "Review of creatine trials." }, { id: "555", source: "MED", pmid: "555", title: "No abstract", pubYear: "2020" }] } };
const CORE_NO_ABSTRACT = { resultList: { result: [{ id: "333", source: "MED", pmid: "333", title: "No abstract here", pubYear: "2020" }] } };

let fx: IapFixture;
let fetchSpy: ReturnType<typeof vi.fn>;

const req = (url: string, method: string, cookie: string | undefined, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, { method, headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });

async function signUp(email: string, opts: { digital: boolean }) {
  const { POST } = await import("@/app/api/auth/signup/route");
  const res = await POST(req("/api/auth/signup", "POST", undefined, { email, password: "Tester-pass-123!", fullName: "Paper Tester", phone: "0830000000", dateOfBirth: "1990-01-01", gender: "Male", primaryGoal: "Build Muscle" }));
  expect(res.status, await res.clone().text()).toBeLessThan(300);
  const user = fx.db.findUserByEmail(email)!;
  if (opts.digital) (await import("@/lib/digital-entitlement")).grantStaffDigitalEntitlement({ userId: user.id, grantedByUserId: null });
  return { user, cookie: fx.cookie(user.id) };
}
const consent = async (cookie: string) => (await import("@/app/api/profile/ai-consent/route")).POST(req("/api/profile/ai-consent", "POST", cookie, { granted: true }));

beforeEach(async () => {
  fx = await createFixture();
  summarySpy.mockClear();
  overviewSpy.mockClear();
  (await import("@/lib/paper-summary-cache")).clearSummaryCache();
  fetchSpy = vi.fn(async (url: string) => {
    const u = String(url);
    const body = u.includes("resultType=core") && u.includes("PUB_TYPE") ? CORE_MANY : u.includes("resultType=core") && !u.includes("EXT_ID") ? CORE_MANY : u.includes("EXT_ID%3A111") ? CORE : u.includes("EXT_ID%3A333") ? CORE_NO_ABSTRACT : u.includes("EXT_ID") ? { resultList: { result: [] } } : LITE;
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  vi.unstubAllGlobals();
  fx.cleanup();
});

describe("search", () => {
  it("needs a signed-in member", async () => {
    const { GET } = await import("@/app/api/mobile/resources/search/route");
    expect((await GET(req("/api/mobile/resources/search?q=creatine", "GET", undefined))).status).toBe(401);
  });
  it("refuses a search that is too short, without calling Europe PMC", async () => {
    const { cookie } = await signUp("a1@example.com", { digital: false });
    const { GET } = await import("@/app/api/mobile/resources/search/route");
    expect((await GET(req("/api/mobile/resources/search?q=ab", "GET", cookie))).status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("is free: a member without the App Subscription gets PubMed results only", async () => {
    const { cookie } = await signUp("a2@example.com", { digital: false });
    const { GET } = await import("@/app/api/mobile/resources/search/route");
    const res = await GET(req("/api/mobile/resources/search?q=creatine%20strength", "GET", cookie));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.papers.map((p: { id: string }) => p.id)).toEqual(["MED:111", "MED:222"]);
    expect(json.data.papers[0]).toMatchObject({ openAccess: true, url: "https://europepmc.org/article/MED/111", title: "Creatine and strength in trained adults" });
    // The query that left the server is the cleaned one, limited to PubMed records that have an abstract.
    const sent = decodeURIComponent(String(fetchSpy.mock.calls[0][0]));
    expect(sent).toContain("SRC:MED");
    expect(sent).toContain("HAS_ABSTRACT:y");
  });
  it("answers plainly when Europe PMC is down", async () => {
    fetchSpy.mockImplementation(async () => new Response("no", { status: 503 }));
    const { cookie } = await signUp("a3@example.com", { digital: false });
    const { GET } = await import("@/app/api/mobile/resources/search/route");
    const res = await GET(req("/api/mobile/resources/search?q=creatine", "GET", cookie));
    expect(res.status).toBe(502);
    expect((await res.json()).message).toMatch(/service problem/i);
  });
});

describe("paper", () => {
  it("only opens PubMed ids", async () => {
    const { cookie } = await signUp("b1@example.com", { digital: false });
    const { GET } = await import("@/app/api/mobile/resources/paper/route");
    for (const id of ["PPR1", "MED:1;DROP", "MED:", "../etc"]) {
      expect((await GET(req(`/api/mobile/resources/paper?id=${encodeURIComponent(id)}`, "GET", cookie))).status).toBe(400);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("returns the abstract as plain text", async () => {
    const { cookie } = await signUp("b2@example.com", { digital: false });
    const { GET } = await import("@/app/api/mobile/resources/paper/route");
    const res = await GET(req("/api/mobile/resources/paper?id=MED:111", "GET", cookie));
    expect(res.status).toBe(200);
    expect((await res.json()).data.paper.abstract).toBe("Background\nWe tested creatine & strength.");
  });
  it("404s an unknown paper", async () => {
    const { cookie } = await signUp("b3@example.com", { digital: false });
    const { GET } = await import("@/app/api/mobile/resources/paper/route");
    expect((await GET(req("/api/mobile/resources/paper?id=MED:999", "GET", cookie))).status).toBe(404);
  });
});

describe("summary", () => {
  it("is an App Subscription feature", async () => {
    const { cookie } = await signUp("c1@example.com", { digital: false });
    const { POST } = await import("@/app/api/mobile/resources/summary/route");
    expect((await POST(req("/api/mobile/resources/summary", "POST", cookie, { id: "MED:111" }))).status).toBe(403);
    expect(summarySpy).not.toHaveBeenCalled();
  });
  it("never reaches the AI provider without the member's consent", async () => {
    const { cookie } = await signUp("c2@example.com", { digital: true });
    const { POST } = await import("@/app/api/mobile/resources/summary/route");
    const res = await POST(req("/api/mobile/resources/summary", "POST", cookie, { id: "MED:111" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.aiConsentRequired).toBe(true);
    expect(json.data.summary).toBeNull();
    expect(summarySpy).not.toHaveBeenCalled();
  });
  it("summarises the abstract the server fetched, then serves a repeat from memory", async () => {
    const { cookie } = await signUp("c3@example.com", { digital: true });
    expect((await consent(cookie)).status).toBeLessThan(300);
    const { POST } = await import("@/app/api/mobile/resources/summary/route");
    const first = await POST(req("/api/mobile/resources/summary", "POST", cookie, { id: "MED:111", abstract: "The app cannot supply this" }));
    expect(first.status).toBe(200);
    expect((await first.json()).data.summary).toMatch(/What they did/);
    expect(summarySpy).toHaveBeenCalledTimes(1);
    const arg = (summarySpy.mock.calls[0] as unknown as [{ abstract: string }])[0];
    expect(arg.abstract).toContain("We tested creatine & strength.");
    expect(arg.abstract).not.toContain("cannot supply");
    await POST(req("/api/mobile/resources/summary", "POST", cookie, { id: "MED:111" }));
    expect(summarySpy).toHaveBeenCalledTimes(1);
  });
  it("will not summarise a paper with no abstract", async () => {
    const { cookie } = await signUp("c4@example.com", { digital: true });
    await consent(cookie);
    const { POST } = await import("@/app/api/mobile/resources/summary/route");
    expect((await POST(req("/api/mobile/resources/summary", "POST", cookie, { id: "MED:333" }))).status).toBe(422);
    expect(summarySpy).not.toHaveBeenCalled();
  });
});

describe("overview", () => {
  it("is an App Subscription feature", async () => {
    const { cookie } = await signUp("d1@example.com", { digital: false });
    const { POST } = await import("@/app/api/mobile/resources/overview/route");
    expect((await POST(req("/api/mobile/resources/overview", "POST", cookie, { q: "creatine" }))).status).toBe(403);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("refuses a too-short topic", async () => {
    const { cookie } = await signUp("d2@example.com", { digital: true });
    const { POST } = await import("@/app/api/mobile/resources/overview/route");
    expect((await POST(req("/api/mobile/resources/overview", "POST", cookie, { q: "ab" }))).status).toBe(400);
  });
  it("never reaches the AI provider without consent, but still lists the sources", async () => {
    const { cookie } = await signUp("d3@example.com", { digital: true });
    const { POST } = await import("@/app/api/mobile/resources/overview/route");
    const res = await POST(req("/api/mobile/resources/overview", "POST", cookie, { q: "benefits of creatine" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.aiConsentRequired).toBe(true);
    expect(json.data.summary).toBeNull();
    expect(overviewSpy).not.toHaveBeenCalled();
    expect(json.data.sources.map((s: { number: number }) => s.number)).toEqual([1, 2]);
  });
  it("sends only papers with abstracts, numbered, then serves a repeat from memory", async () => {
    const { cookie } = await signUp("d4@example.com", { digital: true });
    await consent(cookie);
    const { POST } = await import("@/app/api/mobile/resources/overview/route");
    const res = await POST(req("/api/mobile/resources/overview", "POST", cookie, { q: "benefits of creatine" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.summary).toMatch(/What the research suggests/);
    expect(json.data.sources.map((s: { id: string }) => s.id)).toEqual(["MED:111", "MED:444"]);
    expect(JSON.stringify(json)).not.toContain("Review of creatine trials");
    expect(overviewSpy).toHaveBeenCalledTimes(1);
    await POST(req("/api/mobile/resources/overview", "POST", cookie, { q: "Benefits of creatine" }));
    expect(overviewSpy).toHaveBeenCalledTimes(1);
  });
});
