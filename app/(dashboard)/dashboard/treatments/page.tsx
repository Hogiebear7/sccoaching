import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { findUserById } from "@/lib/db";
import { verifySession } from "@/lib/session";
import { memberTreatmentsView } from "@/lib/treatments";
import { memberWorkplaceView } from "@/lib/workplace";
import { WorkplacePanel } from "../membership/WorkplacePanel";
import { TreatmentsView } from "./TreatmentsView";

export const dynamic = "force-dynamic";

// Booking a treatment at a workplace gym (lib/treatments.ts). Open to anyone registered with the gym, with or without a membership.
export default async function TreatmentsPage({ searchParams }: { searchParams: Promise<{ paid?: string }> }) {
  const userId = verifySession((await cookies()).get("session")?.value)?.userId ?? null;
  const user = userId ? findUserById(userId) : undefined;
  const view = user ? memberTreatmentsView(user) : null;
  if (!user || !view) redirect("/dashboard");
  const details = view.hasDetails ? null : memberWorkplaceView(user);
  const { paid } = await searchParams;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-headline text-[40px]">Treatments</h1>
        <p className="mt-1 text-sm text-muted-foreground">Book an appointment at {view.gymName}.</p>
      </div>
      {paid === "pending" ? (
        <p role="status" className="surface-card p-4 text-sm text-foreground">
          Thanks. Your appointment shows below as soon as your payment is confirmed, usually within a minute. Refresh the page if it isn&apos;t there yet.
        </p>
      ) : paid === "cancelled" ? (
        <p role="status" className="surface-card p-4 text-sm text-foreground">You didn&apos;t finish paying, so nothing is booked. Pick a time again whenever you like.</p>
      ) : null}
      {details ? <WorkplacePanel view={details} /> : null}
      <TreatmentsView view={view} />
    </div>
  );
}
