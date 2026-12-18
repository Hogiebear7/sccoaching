// The S&C guides list for the Resources area. REAL route and a REAL temporary datastore. Proves: signed-in only, the primary gym sees every guide, another gym sees none, and every listed PDF exists on disk.
import { existsSync } from "fs";
import path from "path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createFixture, type IapFixture } from "../helpers/iap-fixture";

let fx: IapFixture;
const req = (cookie?: string) => new NextRequest("http://localhost/api/mobile/resources/guides", { headers: cookie ? { Cookie: cookie } : {} });

// memberA starts on the Free plan; this makes them a paid member (a staff grant of the App Subscription).
const makePaid = async (userId: string) => (await import("@/lib/digital-entitlement")).grantStaffDigitalEntitlement({ userId, grantedByUserId: null });

beforeEach(async () => {
  fx = await createFixture();
});
afterEach(() => fx.cleanup());

describe("guides list", () => {
  it("needs a signed-in member", async () => {
    const { GET } = await import("@/app/api/mobile/resources/guides/route");
    expect((await GET(req())).status).toBe(401);
  });

  it("shows a Free member the titles locked, with no links", async () => {
    const { GET } = await import("@/app/api/mobile/resources/guides/route");
    const res = await GET(req(fx.cookie(fx.memberA.id)));
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data.locked).toBe(true);
    expect(data.guides).toHaveLength(150);
    for (const g of data.guides) expect(g.path).toBeNull();
  });

  it("shows every guide, with links, to a paid member of the primary gym", async () => {
    await makePaid(fx.memberA.id);
    const { GET } = await import("@/app/api/mobile/resources/guides/route");
    const res = await GET(req(fx.cookie(fx.memberA.id)));
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data.locked).toBe(false);
    expect(data.guides).toHaveLength(150);
    expect(data.guides[0]).toMatchObject({ id: "energy-balance" })
    expect(data.guides[0].path).toMatch(/^\/api\/guides\/energy-balance\?e=\d+&s=[0-9a-f]{64}$/)
    expect(data.guides[0].file).toBeUndefined();
  });

  it("shows nothing to a member of another gym (even a paid one), because the guides carry the S&C brand", async () => {
    const { GET } = await import("@/app/api/mobile/resources/guides/route");
    const res = await GET(req(fx.cookie(fx.memberB.id)));
    expect(res.status).toBe(200);
    expect((await res.json()).data.guides).toEqual([]);
  });

  it("only lists PDFs that exist, and none of them sit in the public folder", async () => {
    const { GUIDES } = await import("@/lib/guides");
    for (const g of GUIDES) {
      expect(existsSync(path.join(process.cwd(), "private-guides", g.file)), g.file).toBe(true);
      expect(existsSync(path.join(process.cwd(), "public", "guides", g.file)), `${g.file} must not be public`).toBe(false);
    }
    expect(new Set(GUIDES.map((g) => g.id)).size).toBe(GUIDES.length);
  });
});

describe("guide files", () => {
  const file = (id: string, qs = "", cookie?: string) => new NextRequest(`http://localhost/api/guides/${id}${qs}`, { headers: cookie ? { Cookie: cookie } : {} });
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

  it("gives a plain 404 to anyone not signed in, and to a bad or expired link", async () => {
    const { GET } = await import("@/app/api/guides/[id]/route");
    expect((await GET(file("energy-balance"), ctx("energy-balance"))).status).toBe(404);
    expect((await GET(file("energy-balance", "?e=9999999999999&s=" + "0".repeat(64)), ctx("energy-balance"))).status).toBe(404);
    const { signedGuidePath } = await import("@/lib/guides");
    const old = signedGuidePath("energy-balance", Date.now() - 60 * 60 * 1000);
    expect((await GET(file("energy-balance", old.slice(old.indexOf("?"))), ctx("energy-balance"))).status).toBe(404);
  });

  it("does not serve the PDF to a Free member", async () => {
    const { GET } = await import("@/app/api/guides/[id]/route");
    expect((await GET(file("speed-training", "", fx.cookie(fx.memberA.id)), ctx("speed-training"))).status).toBe(404);
  });

  it("serves the PDF to a paid primary-gym member, not to another gym's member", async () => {
    await makePaid(fx.memberA.id);
    const { GET } = await import("@/app/api/guides/[id]/route");
    const ok = await GET(file("speed-training", "", fx.cookie(fx.memberA.id)), ctx("speed-training"));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("application/pdf");
    expect(ok.headers.get("x-robots-tag")).toContain("noindex");
    expect(Buffer.from(await ok.arrayBuffer()).subarray(0, 4).toString()).toBe("%PDF");
    expect((await GET(file("speed-training", "", fx.cookie(fx.memberB.id)), ctx("speed-training"))).status).toBe(404);
  });

  it("serves the PDF to the app through a fresh signed link, but only for the guide it was made for", async () => {
    const { GET } = await import("@/app/api/guides/[id]/route");
    const { signedGuidePath } = await import("@/lib/guides");
    const link = signedGuidePath("motivation");
    expect((await GET(file("motivation", link.slice(link.indexOf("?"))), ctx("motivation"))).status).toBe(200);
    expect((await GET(file("speed-training", link.slice(link.indexOf("?"))), ctx("speed-training"))).status).toBe(404);
  });

  it("404s for a guide that does not exist", async () => {
    const { GET } = await import("@/app/api/guides/[id]/route");
    expect((await GET(file("nope", "", fx.cookie(fx.memberA.id)), ctx("nope"))).status).toBe(404);
  });
});

describe("guide sub-categories", () => {
  it("places every guide in exactly one group of its own topic", async () => {
    const { GUIDES, GUIDE_GROUPS } = await import("@/lib/guides");
    const listed = Object.entries(GUIDE_GROUPS).flatMap(([topic, groups]) => groups.flatMap((g) => g.ids.map((id) => `${topic}/${id}`)));
    expect([...listed].sort()).toEqual(GUIDES.map((g) => `${g.topic}/${g.id}`).sort());
  });
});
