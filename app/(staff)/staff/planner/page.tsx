import { dublinDate } from "@/lib/limited-offer";
import { allPlannerItems } from "@/lib/social-planner";
import { requireStaffPage } from "@/lib/staff-auth";
import { PlannerView } from "./PlannerView";

export const dynamic = "force-dynamic";

// S&C's own social planner: posts from idea to posted, and key dates through the year. Platform operator only (gyms.moderate). A planning notebook, not a poster.
export default async function StaffPlannerPage() {
  await requireStaffPage("gyms.moderate");
  return <PlannerView items={allPlannerItems()} today={dublinDate()} />;
}
