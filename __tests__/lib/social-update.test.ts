// lib/social-update.ts: validation of a manager's monthly social figures, and the lines the monthly email shows.
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ findSocialUpdate: vi.fn() }));
vi.mock("@/lib/db", () => h);

import { checkSocialUpdateInput, isEmptySocialUpdate, socialUpdateLines } from "@/lib/social-update";

beforeEach(() => vi.clearAllMocks());

describe("checkSocialUpdateInput", () => {
  it("accepts whole numbers, blanks and a short highlight, and tidies the highlight", () => {
    expect(checkSocialUpdateInput({ month: "2026-10", posts: 12, reach: null, newFollowers: "", highlight: "  Our   best\nmonth " })).toEqual({
      ok: true, month: "2026-10", posts: 12, reach: null, newFollowers: null, highlight: "Our best month",
    });
  });
  it("rejects a bad month, a fraction, a negative, text for a number, and a long highlight", () => {
    for (const body of [
      { month: "October" }, { month: "2026-13" }, { month: "2026-10", posts: 1.5 }, { month: "2026-10", reach: -1 },
      { month: "2026-10", newFollowers: "12" }, { month: "2026-10", highlight: "x".repeat(161) }, { month: "2026-10", highlight: 5 }, null,
    ]) expect(checkSocialUpdateInput(body).ok).toBe(false);
  });
  it("treats all-empty as empty", () => {
    expect(isEmptySocialUpdate({ posts: null, reach: null, newFollowers: null, highlight: "" })).toBe(true);
    expect(isEmptySocialUpdate({ posts: 0, reach: null, newFollowers: null, highlight: "" })).toBe(false);
  });
});

describe("socialUpdateLines", () => {
  it("is null when nothing was entered", () => {
    h.findSocialUpdate.mockReturnValue(undefined);
    expect(socialUpdateLines("g", "2026-10")).toBeNull();
  });
  it("keeps a real zero and skips blanks", () => {
    h.findSocialUpdate.mockReturnValue({ posts: 0, reach: null, newFollowers: 3, highlight: "" });
    expect(socialUpdateLines("g", "2026-10")).toEqual([{ measure: "Posts published", value: "0" }, { measure: "New followers", value: "3" }]);
    expect(h.findSocialUpdate).toHaveBeenCalledWith("g", "2026-10");
  });
});
