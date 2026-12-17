// The S&C guides list for the Resources area. REAL route and a REAL temporary datastore. Proves: signed-in only, the primary gym sees every guide, another gym sees none, and every listed PDF exists on disk.
import { existsSync } from "fs";
import path from "path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createFixture, type IapFixture } from "../helpers/iap-fixture";

let fx: IapFixture;
const req = (cookie?: string) => new NextRequest("http://localhost/api/mobile/resources/guides", { headers: cookie ? { Cookie: cookie } : {} });

beforeEach(async () => {
  fx = await createFixture();
});
afterEach(() => fx.cleanup());

describe("guides list", () => {
  it("needs a signed-in member", async () => {
    const { GET } = await import("@/app/api/mobile/resources/guides/route");
    expect((await GET(req())).status).toBe(401);
  });

  it("shows every guide to a member of the primary gym", async () => {
    const { GET } = await import("@/app/api/mobile/resources/guides/route");
    const res = await GET(req(fx.cookie(fx.memberA.id)));
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data.guides).toHaveLength(8);
    expect(data.guides[0]).toMatchObject({ id: "energy-balance", path: "/guides/01-energy-balance.pdf" });
  });

  it("shows nothing to a member of another gym, because the guides carry the S&C brand", async () => {
    const { GET } = await import("@/app/api/mobile/resources/guides/route");
    const res = await GET(req(fx.cookie(fx.memberB.id)));
    expect(res.status).toBe(200);
    expect((await res.json()).data.guides).toEqual([]);
  });

  it("only lists PDFs that exist", async () => {
    const { GUIDES } = await import("@/lib/guides");
    for (const g of GUIDES) expect(existsSync(path.join(process.cwd(), "public", g.path)), g.path).toBe(true);
    expect(new Set(GUIDES.map((g) => g.id)).size).toBe(GUIDES.length);
  });
});
