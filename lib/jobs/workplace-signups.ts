import { findGyms } from "@/lib/db";
import { reconcileFirstPayment, refreshStarters, releaseUnpaidHolds, workplaceGym } from "@/lib/workplace";
import { purgeOldRemoved, sendDueStarterReport } from "@/lib/workplace-report";
import { findWorkplaceMembersByGym } from "@/lib/db";
import { sweepTreatments } from "@/lib/treatments";
import type { JobDefinition } from "./types";

// Workplace gyms only (lib/workplace.ts): keeps first payments in step with inductions, releases places held without payment, keeps the starter
// and leaver lists current and sends the gym's email at its chosen times. A gym that has not switched this on is never touched.
export const workplaceSignupsJob: JobDefinition = {
  name: "workplace-signups",
  description: "Workplace gyms: inductions, first payments, starter and leaver lists and their emails.",
  timeoutMs: 60_000,
  async run() {
    // Appointments are looked after whether or not the gym still has the feature on: a refund owed is still owed.
    const treatments = await sweepTreatments();
    const treated = treatments.released + treatments.refunded + treatments.failed > 0 ? ` Treatments: ${treatments.released} held time(s) released, ${treatments.refunded} refund(s) made.` : "";
    const gyms = findGyms().flatMap((g) => workplaceGym(g.id) ?? []);
    if (gyms.length === 0 && !treated && treatments.failed === 0) return "No gym uses workplace sign-ups.";
    let released = 0;
    let payments = 0;
    let emails = 0;
    let failures = 0;
    for (const gym of gyms) {
      for (const record of findWorkplaceMembersByGym(gym.id)) {
        if (!record.chargeOn) continue;
        const result = await reconcileFirstPayment(record.userId);
        if (result === "moved" || result === "cancelled") payments++;
        if (result === "failed") failures++;
      }
      released += releaseUnpaidHolds(gym);
      refreshStarters(gym);
      const sent = await sendDueStarterReport(workplaceGym(gym.id)!);
      if (sent === "sent") emails++;
      if (sent === "failed") failures++;
      purgeOldRemoved(gym);
    }
    const summary = `${gyms.length} workplace gym(s): ${payments} payment date(s) changed, ${released} unpaid place(s) released, ${emails} list(s) emailed.${treated}`;
    failures += treatments.failed;
    if (failures > 0) throw new Error(`${summary} ${failures} thing(s) failed and will be tried again.`);
    return summary;
  },
};
