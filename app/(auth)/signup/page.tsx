import { readSearchCode } from "@/lib/gym-search-code";
import { gymForSignupCode, signupInviteDetails } from "@/lib/signup-gym";
import { SignupForm } from "./SignupForm";

// A sign-up link can name the gym: ?invite=TOKEN (the emailed invite) or ?gym=CODE (the gym's own link). With neither, the form asks.
export default async function SignupPage({ searchParams }: { searchParams: Promise<{ invite?: string; gym?: string }> }) {
  const { invite, gym } = await searchParams;
  const invited = typeof invite === "string" && invite ? signupInviteDetails(invite) : null;
  const linked = !invite && typeof gym === "string" && gym ? gymForSignupCode(gym) : null;

  return (
    <SignupForm
      invite={invited && invite ? { token: invite, gymName: invited.name, email: invited.email } : null}
      linkedGym={linked && gym ? { code: readSearchCode(gym) ?? gym, name: linked.name } : null}
      linkProblem={
        invite && !invited
          ? "That invite link can no longer be used. Ask your gym for a new one, or enter its gym code below."
          : !invite && gym && !linked
            ? "That gym link doesn't match a gym. Check the gym code below."
            : null
      }
    />
  );
}
