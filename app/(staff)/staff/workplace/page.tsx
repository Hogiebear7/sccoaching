import { findGymById } from "@/lib/db";
import { isPlatformGym } from "@/lib/gym-payments";
import { can } from "@/lib/permissions";
import { requireStaffPage } from "@/lib/staff-auth";
import { refreshStarters, untickedInductions, workplaceGym } from "@/lib/workplace";
import { listedPeople, pendingReport } from "@/lib/workplace-report";
import { gymClassTypes, paymentsNotReady } from "@/lib/workplace-settings";
import { defaultWorkplaceSettings } from "@/lib/workplace-shared";
import { UntickedInductions } from "./UntickedInductions";
import { WorkplaceSettingsForm } from "./WorkplaceSettingsForm";

export const dynamic = "force-dynamic";

// Workplace sign-ups (lib/workplace.ts): coaches see inductions still to tick; admins also set it up and download the starter spreadsheet.
export default async function StaffWorkplacePage() {
  const me = await requireStaffPage("classes.manage");
  const gym = me.gymId && !isPlatformGym(me.gymId) ? findGymById(me.gymId) : undefined;
  if (!gym?.workplaceAllowed) {
    return (
      <div className="max-w-xl space-y-3">
        <h1 className="text-xl font-semibold text-foreground">Workplace sign-ups</h1>
        <p className="text-sm text-muted-foreground">This isn&apos;t switched on for your gym. It is for gyms such as a company&apos;s own staff gym: contact S&amp;C Performance Coaching to ask for it.</p>
      </div>
    );
  }

  const isAdmin = can(me.role, "catalog.manage");
  const on = workplaceGym(gym.id);
  if (on) refreshStarters(on);
  const people = on ? listedPeople(on) : [];
  const waiting = on ? pendingReport(on) : null;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Workplace sign-ups</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          For a gym that needs its own sign-up details (such as a badge number), different prices for different people, an induction before anything else, and a list of
          starters and leavers.
        </p>
      </div>

      {on ? (
        <section className="surface-card p-5">
          <h2 className="text-base font-semibold text-foreground">Inductions to tick</h2>
          <UntickedInductions rows={untickedInductions(on)} />
        </section>
      ) : !isAdmin ? (
        <p className="text-sm text-muted-foreground">Your gym hasn&apos;t switched this on.</p>
      ) : null}

      {on && isAdmin ? (
        <section className="surface-card p-5">
          <h2 className="text-base font-semibold text-foreground">Starter spreadsheet</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {people.length} on the list, {people.filter((p) => p.leftDate).length} of them left. {waiting!.starters.length} new starter(s) and {waiting!.leavers.length} leaver(s) not yet emailed.
            Someone appears once they have attended their induction and paid.
          </p>
          <a href="/api/staff/workplace/export" className="mt-3 inline-flex min-h-11 items-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">
            Download spreadsheet
          </a>
        </section>
      ) : null}

      {isAdmin ? <WorkplaceSettingsForm initial={gym.workplace ?? defaultWorkplaceSettings()} classTypes={gymClassTypes(gym.id)} paymentsProblem={paymentsNotReady(gym.id)} /> : null}
    </div>
  );
}
