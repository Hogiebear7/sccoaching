import { findGymById } from "@/lib/db";
import { resolveBranding } from "@/lib/gym-branding";
import { readSearchCode } from "@/lib/gym-search-code";
import { gymForSignupCode, signupInviteDetails } from "@/lib/signup-gym";
import { SignupForm } from "./SignupForm";

// This is S&C's sign-up page. Another gym is joined only through its own link: ?invite=TOKEN (the emailed invite) or ?gym=CODE (the link it puts on its website).
export default async function SignupPage({ searchParams }: { searchParams: Promise<{ invite?: string; gym?: string }> }) {
  const { invite, gym } = await searchParams;
  const invited = typeof invite === "string" && invite ? signupInviteDetails(invite) : null;
  const coded = !invite && typeof gym === "string" && gym ? gymForSignupCode(gym) : null;
  // S&C's own link needs nothing: it is what the page does anyway.
  const linked = coded && coded.gymId !== null ? { code: readSearchCode(gym) ?? "", name: coded.name } : null;

  const joiningId = invited?.gymId ?? coded?.gymId ?? null;
  const joining = joiningId ? findGymById(joiningId) : undefined;
  const brand = joining ? resolveBranding(joining) : null;

  return (
    <SignupForm
      gymBrand={brand ? { name: brand.name, logoUrl: brand.logoUrl, logoBackground: brand.logoBackground } : null}
      invite={invited && invite ? { token: invite, gymName: invited.name, email: invited.email } : null}
      linkedGym={linked}
      linkProblem={
        invite && !invited
          ? "That invite link can no longer be used. Ask your gym for a new one. If you carry on, you'll be joining S&C Performance Coaching."
          : !invite && gym && !coded
            ? "That gym link doesn't work. Ask your gym for a new one. If you carry on, you'll be joining S&C Performance Coaching."
            : null
      }
    />
  );
}
