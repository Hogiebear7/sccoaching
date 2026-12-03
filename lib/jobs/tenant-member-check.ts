import { randomUUID } from "crypto";

import { platformMemberCount } from "@/lib/platform-members";
import { createNotification, findGymById, findGyms, findNotificationByDedupeKey, findStaffUsers, saveGym } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { memberCheckMessage, memberCheckOutcome } from "@/lib/tenant-member-check";
import { bandLabel, tenantPriceMap, TENANT_BANDS } from "@/lib/tenant-pricing";
import type { JobDefinition } from "./types";

// Once a day: the one-off first-week member-count check for gyms on size-based pricing (rules and wording in lib/tenant-member-check.ts). Seven days after a gym's first payment its real
// member numbers are compared with what it told us. A gym far above what it said, and in a higher price band, is warned and given 7 days to move up a plan; after that its access is paused
// (when the lockout switch is on) until it does. The count is the members the gym has on the day, so moving members out to fall back under the line clears the warning.
const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const tenantMemberCheckJob: JobDefinition = {
  name: "tenant-member-check",
  description: "A week after a gym's first payment, checks its member count against what it said, warns it to move up a plan if it is well over, and pauses it if it does not.",
  async run() {
    if (!tenantPriceMap()) return "Plans by size are not switched on, so no member check was needed.";
    const now = new Date();
    let warned = 0;
    let locked = 0;
    let notices = 0;

    for (const gym of findGyms()) {
      const billing = gym.platformBilling;
      if (!billing) continue;
      // The first-week check looks at the members the gym has on the day (not the period's busiest day): the gym has just started and may still be importing. The busiest-day rule is for
      // the monthly plan (lib/tenant-pricing.ts) and takes over from the first renewal.
      const count = platformMemberCount(gym.id);
      const outcome = memberCheckOutcome(billing, { live: count, peak: Math.max(billing.memberHighWater?.peak ?? 0, 0) }, now);
      if (outcome.kind !== "set") continue;

      const fresh = findGymById(gym.id);
      if (!fresh?.platformBilling) continue;
      saveGym({ ...fresh, platformBilling: { ...fresh.platformBilling, memberCheck: outcome.check }, updatedAt: now.toISOString() });
      if (!outcome.notify || !outcome.check.requiredBand || typeof billing.declaredMembers !== "number" || !billing.band) continue;
      if (outcome.notify === "warned") warned += 1;
      else locked += 1;

      const paidMax = TENANT_BANDS.find((b) => b.key === billing.band)?.maxMembers ?? null;
      const { title, body } = memberCheckMessage(outcome.notify, {
        declared: billing.declaredMembers,
        count: outcome.check.count ?? count,
        source: outcome.check.source,
        paidMax: paidMax !== null && Number.isFinite(paidMax) ? paidMax : null,
        requiredLabel: bandLabel(outcome.check.requiredBand),
        lockAt: outcome.check.lockAt,
      });
      const admins = findStaffUsers().filter((u) => !u.archivedAt && (u.role === "admin" || u.role === "admin_manager") && u.gymId === gym.id);
      for (const admin of admins) {
        const key = `tenant-member-check:${gym.id}:${outcome.notify}:${outcome.check.warnedAt ?? now.toISOString().slice(0, 7)}`;
        if (findNotificationByDedupeKey(admin.id, key)) continue;
        createNotification({ id: randomUUID(), userId: admin.id, type: "tenant_plan_notice", title, body, readAt: null, linkHref: "/staff/gym-setup#subscription-heading", dedupeKey: key, createdAt: now.toISOString() });
        await sendEmail({
          to: admin.email,
          subject: title,
          text: `${body}\n\nYou can move up a plan on the Gym setup page in the staff area.`,
          html: `<p>${escape(body)}</p><p style="color:#555">You can move up a plan on the Gym setup page in the staff area.</p>`,
          dedupeKey: `email:${key}:${admin.id}`,
          essential: outcome.notify === "locked",
        });
        notices += 1;
      }
    }

    const parts: string[] = [];
    parts.push(warned + locked === 0 ? "No gym needed a member-count warning." : `Warned ${warned} gym${warned === 1 ? "" : "s"}${locked ? ` and paused ${locked}` : ""}.`);
    if (notices > 0) parts.push(`Sent ${notices} notice${notices === 1 ? "" : "s"}.`);
    return parts.join(" ");
  },
};
