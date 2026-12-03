import Link from "next/link";

import { findGymById, findTreatmentsByGym } from "@/lib/db";
import { requireStaffPage } from "@/lib/staff-auth";
import { staffAppointments, treatmentSettings } from "@/lib/treatments";
import { workplaceGym, workplaceUnlocked } from "@/lib/workplace";
import { paymentsNotReady } from "@/lib/workplace-settings";
import { priceQuestion } from "@/lib/workplace-shared";
import { Appointments } from "./Appointments";
import { CancellationRules, TreatmentList } from "./TreatmentList";

export const dynamic = "force-dynamic";

// Treatments (lib/treatments.ts): the gym's own admin sets up what can be booked, and looks after the diaries.
export default async function StaffTreatmentsPage() {
  const me = await requireStaffPage("catalog.manage");
  const gym = workplaceUnlocked(me.gymId) ? findGymById(me.gymId!) : undefined;
  if (!gym) {
    return (
      <div className="max-w-xl space-y-3">
        <h1 className="text-xl font-semibold text-foreground">Treatments</h1>
        <p className="text-sm text-muted-foreground">This isn&apos;t switched on for your gym. It comes with Workplace sign-ups: contact S&amp;C Performance Coaching to ask for it.</p>
      </div>
    );
  }
  const question = gym.workplace ? priceQuestion(gym.workplace) : null;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Treatments</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Physio, massage, barber and anything else booked one person at a time. Anyone registered with your gym can book, with or without a membership. Providers don&apos;t sign in; they are
          emailed about their bookings.
        </p>
      </div>
      {!workplaceGym(gym.id) ? (
        <p role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-foreground">
          Nobody can book until Workplace sign-ups is switched on. <Link href="/staff/workplace" className="font-semibold underline underline-offset-4">Set it up</Link>
        </p>
      ) : null}
      {gym.workplace ? (
        <>
          <section className="surface-card p-5">
            <h2 className="text-base font-semibold text-foreground">Appointments</h2>
            <Appointments rows={staffAppointments(gym.id)} />
          </section>
          <TreatmentList
            treatments={findTreatmentsByGym(gym.id)}
            audiences={question?.options ?? []}
            audienceLabel={question?.label ?? null}
            paymentsProblem={paymentsNotReady(gym.id)}
            gymColour={gym.branding?.accentColor ?? null}
          />
          <CancellationRules initial={treatmentSettings(gym.id)} />
        </>
      ) : null}
    </div>
  );
}
