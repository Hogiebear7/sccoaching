import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockStaff, mockNotify, mockSend } = vi.hoisted(() => ({ mockStaff: vi.fn(), mockNotify: vi.fn(), mockSend: vi.fn() }));
vi.mock("@/lib/db", () => ({ findStaffUsers: mockStaff, createNotification: mockNotify }));
vi.mock("@/lib/email", () => ({ sendEmail: mockSend }));

import { alertOwnersOfNewGym } from "@/lib/gym-signup-alert";
import type { GymRecord } from "@/lib/gyms-schema";

const gym = { id: "g1", name: "Iron <Peak>", contactEmail: "owner@ironpeak.test", contactPhone: null, addressLine: "Cork", createdAt: "2026-12-16T10:00:00.000Z" } as GymRecord;

describe("alertOwnersOfNewGym", () => {
  beforeEach(() => {
    mockNotify.mockReset();
    mockSend.mockReset();
  });

  it("emails and notifies only the platform owner, never another gym's staff", async () => {
    mockStaff.mockReturnValue([
      { id: "a", email: "me@sc.test", role: "platform_operator", gymId: null },
      { id: "b", email: "other@gym.test", role: "admin_manager", gymId: "g1" },
    ]);
    await alertOwnersOfNewGym(gym, "Sam Coach");
    expect(mockNotify).toHaveBeenCalledTimes(1);
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(mockSend.mock.calls[0][0]).toMatchObject({ to: "me@sc.test", subject: "New gym signed up: Iron <Peak>", replyTo: "owner@ironpeak.test" });
    expect(mockSend.mock.calls[0][0].html).toContain("Iron &lt;Peak&gt;");
  });
});
