import { findMembers } from "@/lib/db";
import { commsEnabled, journeysFrom } from "@/lib/comms";
import { firstMonthPurchasesOf, firstMonthStateFor, nextFirstMonthStep, sendFirstMonthStep } from "@/lib/first-month-emails";
import type { JobDefinition } from "./types";

// Sends the next first-month pass email (lib/first-month-emails.ts) to each buyer who is due one. Off unless COMMS_ENABLED=true, and only for passes bought on or after
// COMMS_JOURNEYS_FROM, so switching it on never emails anyone about an older purchase.
export const sendFirstMonthEmailsJob: JobDefinition = {
  name: "send-first-month-emails",
  description: "Sends the next first-month pass follow-up email to buyers who are due one.",
  async run() {
    if (!commsEnabled()) return "Comms are off (COMMS_ENABLED is not true); nothing sent.";
    const from = journeysFrom();
    if (!from) return "COMMS_JOURNEYS_FROM is not set; nothing sent.";
    const now = new Date();
    let sent = 0;
    let considered = 0;
    for (const user of findMembers()) {
      if (user.role !== "member" || user.archivedAt) continue;
      for (const purchase of firstMonthPurchasesOf(user.id)) {
        const state = firstMonthStateFor(user.id, purchase.id, now);
        if (!state || state.paidAtISO < from) continue;
        considered++;
        const step = nextFirstMonthStep(state);
        if (!step) continue;
        if ((await sendFirstMonthStep(user.id, purchase.id, step.id, state)) === "sent") sent++;
      }
    }
    return `Considered ${considered} first-month pass${considered === 1 ? "" : "es"}; sent ${sent} email${sent === 1 ? "" : "s"}.`;
  },
};
