import { readSearchCode } from "@/lib/gym-search-code";
import { gymForSignupCode, searchSignupGyms, signupInviteDetails } from "@/lib/signup-gym";
import { SignupForm } from "./SignupForm";

// A sign-up link can name the gym: ?invite=TOKEN (the emailed invite) or ?gym=CODE (the gym's own link). With neither, the form asks.
export default async function SignupPage({ searchParams }: { searchParams: Promise<{ invite?: string; gym?: string }> }) {
  const { invite, gym } = await searchParams;
  const invited = typeof invite === "string" && invite ? signupInviteDetails(invite) : null;
  const linked = !invite && typeof gym === "string" && gym ? (searchSignupGyms(gym).find((g) => g.code.replace("-", "") === readSearchCode(gym)) ?? null) : null;
  // S&C's own link needs no pick: it is the form's default.
  const ownLink = !invite && typeof gym === "string" && gymForSignupCode(gym)?.gymId === null;

  return (
    <SignupForm
      invite={invited && invite ? { token: invite, gymName: invited.name, email: invited.email } : null}
      linkedGym={linked}
      linkProblem={
        invite && !invited
          ? "That invite link can no longer be used. Ask your gym for a new one, or find your gym below."
          : !invite && gym && !linked && !ownLink
            ? "That gym link doesn't match a gym. Find your gym below."
            : null
      }
    />
  );
}
