// POST /api/staff/social-update: a manager saves their own gym's social figures for a month. Always their own gym; coaches and signed-out callers are refused.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MEMBER_SESSION_LIFETIME_MS, signSession } from "@/lib/session";

const h = vi.hoisted(() => ({ findUserById: vi.fn(), saveSocialUpdate: vi.fn() }));
vi.mock("@/lib/db", () => h);

const OWNER = { id: "s1", email: "c@x.c", role: "platform_operator" as const, gymId: "gym-z", archivedAt: null };
const MANAGER_B = { id: "s3", email: "b@x.c", role: "admin_manager" as const, gymId: "gym-b", archivedAt: null };
const COACH = { id: "s4", email: "co@x.c", role: "coach" as const, gymId: "gym-b", archivedAt: null };
const cookie = (userId: string) => signSession({ userId }, MEMBER_SESSION_LIFETIME_MS);

async function post(body: unknown, userId?: string) {
  const mod = await import("@/app/api/staff/social-update/route");
  return mod.POST(
    new NextRequest("http://localhost/api/staff/social-update", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(userId ? { Cookie: `session=${cookie(userId)}` } : {}) },
      body: JSON.stringify(body),
    })
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  h.findUserById.mockImplementation((id: string) => ({ s1: OWNER, s3: MANAGER_B, s4: COACH } as Record<string, unknown>)[id]);
});

describe("social update", () => {
  it("refuses signed-out callers and coaches", async () => {
    expect((await post({ month: "2026-10", posts: 1 })).status).toBe(401);
    expect((await post({ month: "2026-10", posts: 1 }, "s4")).status).toBe(403);
    expect(h.saveSocialUpdate).not.toHaveBeenCalled();
  });

  it("saves for the manager's own gym, ignoring any gym id in the request", async () => {
    const res = await post({ month: "2026-10", posts: 12, reach: 4200, newFollowers: 38, highlight: "Best month", gymId: "gym-other" }, "s3");
    expect(res.status).toBe(200);
    expect(h.saveSocialUpdate).toHaveBeenCalledWith("gym-b", "2026-10", expect.objectContaining({ gymId: "gym-b", posts: 12, reach: 4200, newFollowers: 38, highlight: "Best month", updatedBy: "s3" }));
  });

  it("saves the platform owner's under S&C's own gym (null), not a gym id", async () => {
    await post({ month: "2026-10", posts: 3 }, "s1");
    expect(h.saveSocialUpdate).toHaveBeenCalledWith(null, "2026-10", expect.objectContaining({ gymId: null, posts: 3 }));
  });

  it("clears the month when everything is empty", async () => {
    const res = await post({ month: "2026-10", posts: null, reach: "", newFollowers: null, highlight: "" }, "s3");
    expect((await res.json()).message).toBe("Cleared.");
    expect(h.saveSocialUpdate).toHaveBeenCalledWith("gym-b", "2026-10", null);
  });

  it("rejects bad input without saving", async () => {
    expect((await post({ month: "nope", posts: 1 }, "s3")).status).toBe(400);
    expect((await post({ month: "2026-10", posts: -4 }, "s3")).status).toBe(400);
    expect(h.saveSocialUpdate).not.toHaveBeenCalled();
  });
});
