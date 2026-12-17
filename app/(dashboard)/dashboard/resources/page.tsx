import type { Metadata } from "next";
import { cookies } from "next/headers";

import { ScreenHeader } from "@/components/member/ScreenHeader";
import { findUserById } from "@/lib/db";
import { GUIDES } from "@/lib/guides";
import { hasAccess } from "@/lib/member-access";
import { resolveMemberAccessForUser } from "@/lib/membership-entitlement";
import { verifySession } from "@/lib/session";
import { ResourcesView } from "./ResourcesView";

export const metadata: Metadata = { title: "Resources" };

// The web version of the app's Resources area: S&C guides (primary gym only, because they carry the S&C brand) and a search of public research papers.
export default async function DashboardResourcesPage() {
  const cookieStore = await cookies();
  const userId = verifySession(cookieStore.get("session")?.value)?.userId ?? null;
  const user = userId ? findUserById(userId) : undefined;
  const guides = user && !user.gymId ? GUIDES.map((g) => ({ id: g.id, title: g.title, topic: g.topic, summary: g.summary })) : [];

  const locked = user ? !hasAccess(resolveMemberAccessForUser(user.id), "guides") : true;

  return (
    <div className="space-y-10">
      <ScreenHeader section="Training" title="Resources" subtitle="Short guides from our coaches, and a search of real research on training, nutrition and recovery." />
      <ResourcesView guides={guides} locked={locked} />
    </div>
  );
}
