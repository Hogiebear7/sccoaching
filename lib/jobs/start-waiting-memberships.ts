import { dueForStart, retryStartSync, startMembershipClock } from "@/lib/membership-start";
import type { JobDefinition } from "./types";

// Starts the first month of a membership whose member has not booked a class within 10 days of paying, and retries telling Stripe about a start that did not reach it
// (lib/membership-start.ts). Booking the first class starts it at once, from the booking itself; this is the safety net.
export const startWaitingMembershipsJob: JobDefinition = {
  name: "start-waiting-memberships",
  description: "Starts memberships whose first class has not happened within 10 days of payment, and retries failed moves of the renewal date.",
  async run() {
    let started = 0;
    let retried = 0;
    for (const item of dueForStart()) {
      if (item.kind === "start") {
        if ((await startMembershipClock(item.userId)) === "started") started++;
      } else if (await retryStartSync(item.userId)) retried++;
    }
    return `Started ${started} membership${started === 1 ? "" : "s"}; fixed ${retried} renewal date${retried === 1 ? "" : "s"} at Stripe.`;
  },
};
