import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

import { createFixture, type IapFixture } from "../helpers/iap-fixture";

let f: IapFixture;
beforeEach(async () => {
  f = await createFixture();
  for (const id of [f.memberA.id, f.memberB.id]) f.setSubscription(id, { packageId: "pkg-app" });
});
afterEach(() => f.cleanup());

async function call(route: "" | "/mark", method: "GET" | "POST", userId: string, body?: unknown) {
  const mod = route ? await import("../../app/api/mobile/weekly-training/mark/route") : await import("../../app/api/mobile/weekly-training/route");
  const req = new NextRequest(`http://localhost/api/mobile/weekly-training${route}`, {
    method,
    headers: { Cookie: f.cookie(userId) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return (await (mod as unknown as Record<string, (r: NextRequest) => Promise<Response>>)[method](req)) as Response;
}

const match = { id: "s1", dayOfWeek: 6, label: "Match", activityType: "match", intensity: "heavy", estimatedDurationMins: 90, startTime: "14:30", remind: true };
const read = async () => (await (await call("", "GET", f.memberA.id)).json()).data.sessions[0];

describe("weekly training extras", () => {
  it("keeps a match, its start time and its tick, even when an older app saves without them", async () => {
    await call("", "POST", f.memberA.id, { sessions: [match] });
    expect((await call("/mark", "POST", f.memberA.id, { sessionId: "s1", status: "done" })).status).toBe(200);
    expect(await read()).toMatchObject({ activityType: "match", startTime: "14:30", remind: true, mark: { status: "done" } });

    const { startTime: _t, remind: _r, ...old } = match;
    await call("", "POST", f.memberA.id, { sessions: [old] });
    expect(await read()).toMatchObject({ startTime: "14:30", remind: true, mark: { status: "done" } });

    await call("", "POST", f.memberA.id, { sessions: [{ ...match, startTime: null }] });
    expect((await read()).startTime).toBeUndefined();
  });

  it("only ticks the member's own saved session", async () => {
    await call("", "POST", f.memberA.id, { sessions: [match] });
    expect((await call("/mark", "POST", f.memberB.id, { sessionId: "s1", status: "done" })).status).toBe(404);
    expect((await call("/mark", "POST", f.memberA.id, { sessionId: "s1", status: "maybe" })).status).toBe(400);
  });
});
