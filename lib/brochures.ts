// The downloadable brochures (PDFs and cover pictures live in public/brochures). Used by /brochures and by the shelves on /for-business and /the-app.
export type BrochureKey = "gym-owners" | "workplace-gyms" | "members";

export interface Brochure {
  key: BrochureKey;
  label: string;
  title: string;
  body: string;
  pdf: string;
  cover: string;
}

export const BROCHURES: readonly Brochure[] = [
  {
    key: "gym-owners",
    label: "For gym owners and coaches",
    title: "Your gym, your brand, one platform",
    body: "Classes, memberships, payments, reports and coaching in one place, with your gym's name on the app your members use.",
    pdf: "/brochures/sc-gym-owners-brochure.pdf",
    cover: "/brochures/sc-gym-owners-cover.jpg",
  },
  {
    key: "workplace-gyms",
    label: "For workplace and corporate gyms",
    title: "The staff gym that runs itself",
    body: "Sign-ups with the details your site needs, inductions before access, a spreadsheet for your security team, and treatments for all staff.",
    pdf: "/brochures/sc-workplace-gyms-brochure.pdf",
    cover: "/brochures/sc-workplace-gyms-cover.jpg",
  },
  {
    key: "members",
    label: "For members",
    title: "Training, food and recovery in your pocket",
    body: "What the app does for you: log workouts fast, track food, know when to push, share recipes and train with your community.",
    pdf: "/brochures/sc-members-brochure.pdf",
    cover: "/brochures/sc-members-cover.jpg",
  },
];
