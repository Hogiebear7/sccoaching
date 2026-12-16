// Tells the platform owner when a new gym signs up, so a gym that stops before paying can still be followed up (its unpaid setup is removed after a while, lib/gym-draft-cleanup.ts).
// Server-only.
import { randomUUID } from "crypto";

import { createNotification, findStaffUsers } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import type { GymRecord } from "@/lib/gyms-schema";

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function alertOwnersOfNewGym(gym: GymRecord, ownerName: string): Promise<void> {
  const title = `New gym signed up: ${gym.name}`;
  const lines = [
    `A new gym has just signed up. It has not paid yet.`,
    `Gym: ${gym.name}`,
    ...(ownerName ? [`Name: ${ownerName}`] : []),
    `Email: ${gym.contactEmail}`,
    ...(gym.contactPhone ? [`Phone: ${gym.contactPhone}`] : []),
    `Address: ${gym.addressLine}`,
  ];

  const owners = findStaffUsers().filter((u) => !u.archivedAt && ((u.role === "admin_manager" && !u.gymId) || u.role === "platform_operator"));
  for (const owner of owners) {
    createNotification({ id: randomUUID(), userId: owner.id, type: "tenant_go_live", title, body: lines.join(" · "), readAt: null, linkHref: "/staff/tenants", dedupeKey: `gym-signup:${gym.id}`, createdAt: gym.createdAt });
    await sendEmail({ to: owner.email, subject: title, text: lines.join("\n"), html: lines.map((l) => `<p>${escape(l)}</p>`).join(""), kind: "owner-alert", gymId: null, replyTo: gym.contactEmail ?? undefined });
  }
}
