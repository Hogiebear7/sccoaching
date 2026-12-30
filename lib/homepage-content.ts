// Copy for the public homepage, kept as plain data (separate from layout) so
// it can later be edited from the back end/CMS. Trust here comes from how the
// coaching works (process, programming, what's included), not from proof we
// don't have yet: no statistics, testimonials or results are stated. The one
// exception is the coach bio in HOME_APPROACH, supplied by the owner. Facts about booking, pausing and cancelling mirror the FAQ and the
// app's real rules.

export const HOME_HERO = {
  // Gold second half, as on the rest of the site.
  headline: { lead: "Coached,", accent: "not crowded." },
  intro:
    "Small-group strength and conditioning in Navan, Co. Meath. Programmed around your goals, coached rep by rep, and tracked in our app.",
  primaryCta: { label: "Book your first session", href: "#contact" },
  secondaryCta: { label: "See classes and pricing", href: "#classes" },
  image: {
    src: "/marketing/training-floor-hero-2026-11.jpg",
    alt: "The S&C training floor in Navan: racks, plates and kettlebells",
    caption: "The S&C training floor, Navan",
  },
} as const;

// Short markers for the strip under the hero: how the coaching works.
export const HOME_PROOF = [
  { value: "Assessed", label: "We assess you in the warm-up and your first class" },
  { value: "Capped", label: "Small groups, so every rep is coached" },
  { value: "1:1", label: "Programming written for you, inside a group" },
  { value: "1 app", label: "Booking, coach messaging and tracking included" },
] as const;

export const HOME_APPROACH = {
  title: "This is a coaching floor, not a workout class.",
  bio: {
    label: "Your coach",
    text: "15 years in the gym, fitness and health industry across commercial, private and corporate settings, working with Oscar-winning actors, Olympic athletes, and everyday people. Trained in sports science and kinesiology, with a master's in performance nutrition, and a PhD in the plans for the coming years.",
  },
  pillars: [
    {
      title: "Your goals, not a template",
      body: "No member starts on a generic plan. Your warm-up and first class set your goals and starting point, then shape the block that follows.",
    },
    {
      title: "Capped coaching ratios",
      body: "Small-group sessions stay small on purpose. Every rep gets watched, every cue is specific to you, not shouted at the room.",
    },
    {
      title: "A plan that adapts",
      body: "Your block is adjusted as your lifts, readiness and recovery change, using what you log in the app rather than guesswork.",
    },
    {
      title: "Calm, focused sessions",
      body: "Beginners, athletes and everyone in between train side by side, without the noise of a crowded gym.",
    },
  ],
} as const;

export const HOME_PROGRESS = {
  title: "Progress you can see.",
  intro:
    "Your training doesn't disappear when you leave the floor. Every session, check-in and meal is logged against your plan, so you and your coach can see what's working.",
  points: [
    { title: "A starting point on day one", body: "Your first class measures where you start, so every change after it is visible." },
    { title: "Readiness before you train", body: "A short daily check-in on sleep, soreness and fatigue shapes the session ahead." },
    { title: "Lifts and targets, tracked", body: "Weekly volume, personal bests and nutrition targets update as you progress." },
  ],
} as const;

// "Every plan includes": concrete terms that build trust without testimonials.
export const HOME_INCLUDED = [
  { title: "Coach messaging", body: "Ask your coach a question between sessions, in the app." },
  { title: "Class booking", body: "Book in the app. If a class is full, join the waitlist." },
  { title: "Flexible cancelling", body: "Cancel at least 3 hours before a class and your credit comes back." },
  { title: "Pause when you need to", body: "Pause for 2 weeks, 1 month or 6 months; billing pauses with it." },
] as const;

export const HOME_CONTACT = {
  title: "Book your first session.",
  intro:
    "Tell us what you're training for. We'll book your first class and you'll leave with a plan and a coach who already knows your goals.",
  steps: [
    { title: "Send an enquiry", body: "A few lines about your goals. We reply within one working day." },
    { title: "Your first class", body: "We talk through your goals and history, then assess how you move and bring you through your class. Bring training clothes, trainers, a towel and water." },
    { title: "Your plan begins", body: "Your first block is tailored for you and stored in the app whenever you need it." },
  ],
  primaryCta: "Email to book",
  secondaryCta: "Call the floor",
} as const;

// The offers (owner decisions 2026-12-07 and 2026-12-30): the Christmas special was 16 sessions over 6 weeks for EUR 160. From 28 Dec 2026 the launch offer is the first month of
// Semi-Private for EUR 60 (unlimited, one session a day, new people only, until about 20-25 full Semi-Private members, then the 16-session offer and the 3-class pass come back). Shown on the homepage only between each window's two Dublin dates (both included) and gone by itself after. The pass itself is
// created in Staff > Catalog with its own sale dates; checkout enforces them there.
export const HOME_OFFERS = [
  {
    key: "christmas",
    from: "2026-12-17",
    until: "2026-12-26",
    eyebrow: "Christmas special",
    headline: "16 sessions over 6 weeks for €160.",
    body: "Start the new year ahead of everyone else. For anyone who has never been a member. Your 6 weeks start when you book your first class, or 10 days after you pay, whichever comes first. Semi-Private Personal Training.",
    cta: { label: "Get the Christmas special", href: "/signup" },
  },
  {
    key: "new-year",
    from: "2026-12-28",
    until: "2027-02-28",
    eyebrow: "Launch offer",
    headline: "Your first month for €60.",
    body: "Train as often as you like, one session a day, for a month. For anyone who has never been a member. Your month starts at your first session, or 10 days after you pay, whichever comes first. Semi-Private Personal Training.",
    cta: { label: "Start your first month", href: "/signup" },
  },
] as const;

export type HomeOffer = (typeof HOME_OFFERS)[number];
