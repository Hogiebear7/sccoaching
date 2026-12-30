import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/db")>()), findGyms: () => [] }));
import { gymForSignupCode } from "@/lib/signup-gym";

describe("S&C's own gym code at sign-up", () => {
  afterEach(() => { delete process.env.TENANT_PAYMENT_GATE_ENABLED; });
  it("works with the new-gym payment gate off", () => {
    expect(gymForSignupCode("c6f9-ef3d")).toEqual({ gymId: null, name: "S&C Performance Coaching" });
  });
  it("still works with the gate on (S&C is never held back)", () => {
    process.env.TENANT_PAYMENT_GATE_ENABLED = "true";
    expect(gymForSignupCode("C6F9 EF3D")).toEqual({ gymId: null, name: "S&C Performance Coaching" });
  });
  it("a code that matches nothing is still refused", () => {
    expect(gymForSignupCode("0000-0000")).toBeNull();
  });
});
