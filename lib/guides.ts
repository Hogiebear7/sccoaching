// S&C's own training and nutrition guides, shown in the app's Resources area. They are fixed files in public/guides, so there is nothing to store and nothing a gym can edit.
// They carry the S&C name and logo, so only the primary gym's members are shown them.

export interface Guide {
  id: string;
  title: string;
  topic: "Nutrition" | "Training" | "Recovery" | "Mindset";
  summary: string;
  /** Path of the PDF on our own site; the app adds the web address. */
  path: string;
}

export const GUIDES: readonly Guide[] = [
  { id: "energy-balance", title: "Energy balance, explained simply", topic: "Nutrition", summary: "Calories in and out, and how to check your targets against real life.", path: "/guides/01-energy-balance.pdf" },
  { id: "nutrient-timing", title: "Nutrient timing: what actually matters", topic: "Nutrition", summary: "Protein and carbs around training, without the myths.", path: "/guides/02-nutrient-timing.pdf" },
  { id: "periodisation", title: "Periodisation: planning your training year", topic: "Training", summary: "Linear, undulating and block plans, and when to back off.", path: "/guides/03-periodisation.pdf" },
  { id: "speed-training", title: "Speed training for everyone", topic: "Training", summary: "Acceleration, top speed and a simple starter session.", path: "/guides/04-speed-training.pdf" },
  { id: "velocity-based-training", title: "Velocity-based training: lifting by bar speed", topic: "Training", summary: "Using bar speed to pick loads and stop sets.", path: "/guides/05-velocity-based-training.pdf" },
  { id: "motivation", title: "Staying motivated, the practical way", topic: "Mindset", summary: "Choice, progress and belonging, and goals that help.", path: "/guides/06-motivation.pdf" },
  { id: "mobility-and-flexibility", title: "Mobility and flexibility", topic: "Recovery", summary: "Quick checks, what works, and how to warm up and cool down.", path: "/guides/07-mobility-and-flexibility.pdf" },
  { id: "eating-for-injury-recovery", title: "Eating well while you recover from injury", topic: "Nutrition", summary: "Protein, energy and nutrients that matter when you're injured.", path: "/guides/08-eating-for-injury-recovery.pdf" },
];
