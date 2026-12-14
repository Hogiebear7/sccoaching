import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

import { createFixture, type IapFixture } from "../helpers/iap-fixture";

let f: IapFixture;
beforeEach(async () => {
  f = await createFixture();
  // Weekly training is a paid feature.
  for (const id of [f.memberA.id, f.memberB.id]) f.setSubscription(id, { packageId: "pkg-app" });
});
afterEach(() => f.cleanup());

async function call(route: "templates" | "templates/delete", method: "GET" | "POST", userId: string | null, body?: unknown) {
  const mod = await import(`../../app/api/mobile/weekly-training/${route}/route`);
  const req = new NextRequest(`http://localhost/api/mobile/weekly-training/${route}`, {
    method,
    headers: userId ? { Cookie: f.cookie(userId) } : {},
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return (await mod[method](req)) as Response;
}

const week = [{ id: "s1", dayOfWeek: 1, label: "Gym", activityType: "gym", timeOfDay: "evening", intensity: "heavy", estimatedDurationMins: 60, notes: null, recurring: false, sourceBookingId: "b1" }];
const list = async (userId: string) => (await (await call("templates", "GET", userId)).json()).data;

describe("training templates", () => {
  it("saves the plan without its week or booking, and replaces one of the same name", async () => {
    expect((await call("templates", "POST", f.memberA.id, { name: "In season", sessions: week })).status).toBe(201);
    await call("templates", "POST", f.memberA.id, { name: "in season", sessions: week });
    const saved = await list(f.memberA.id);
    expect(saved).toHaveLength(1);
    expect(saved[0].sessions).toEqual([{ dayOfWeek: 1, label: "Gym", activityType: "gym", timeOfDay: "evening", intensity: "heavy", estimatedDurationMins: 60, notes: null }]);
  });

  it("is private, needs sessions and can be deleted", async () => {
    expect((await call("templates", "POST", f.memberA.id, { name: "Empty", sessions: [] })).status).toBe(400);
    expect((await call("templates", "GET", null)).status).toBe(401);
    const id = (await (await call("templates", "POST", f.memberA.id, { name: "Mine", sessions: week })).json()).data.id;
    expect(await list(f.memberB.id)).toEqual([]);
    await call("templates/delete", "POST", f.memberB.id, { id });
    expect(await list(f.memberA.id)).toHaveLength(1);
    await call("templates/delete", "POST", f.memberA.id, { id });
    expect(await list(f.memberA.id)).toEqual([]);
  });
});
