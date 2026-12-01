// Every gym has an 8-character code, written like 1a2b-3c4d, that people can type into the app to find that gym. It is worked out from the gym's id (so nothing extra is stored,
// every existing gym already has one, and it never changes), and shown to the gym on Gym setup so it can share it. When a gym is created its id is re-drawn until its code is not
// already taken (newGymId), so two gyms never share one.
import { createHash, randomUUID } from "crypto";

const CODE_RE = /^[0-9a-f]{8}$/;

/** The gym's code, for example "1a2b-3c4d". */
export function gymSearchCode(gym: { id: string }): string {
  const hex = createHash("sha256").update(`gym-code:${gym.id}`).digest("hex").slice(0, 8);
  return `${hex.slice(0, 4)}-${hex.slice(4)}`;
}

/** What a person typed ("1A2B 3C4D", "1a2b-3c4d", " 1a2b3c4d ") as the 8 characters it stands for, or null when it is not a code. */
export function readSearchCode(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const cleaned = input.trim().toLowerCase().replace(/[\s-]+/g, "");
  return CODE_RE.test(cleaned) ? cleaned : null;
}

/** The gym a typed code belongs to, or undefined. */
export function findGymBySearchCode<T extends { id: string }>(gyms: readonly T[], input: unknown): T | undefined {
  const wanted = readSearchCode(input);
  if (!wanted) return undefined;
  return gyms.find((g) => gymSearchCode(g).replace("-", "") === wanted);
}

/** A new gym id whose code no other gym has. */
export function newGymId(existing: readonly { id: string }[]): string {
  const taken = new Set(existing.map((g) => gymSearchCode(g)));
  for (let i = 0; i < 50; i += 1) {
    const id = randomUUID();
    if (!taken.has(gymSearchCode({ id }))) return id;
  }
  return randomUUID();
}
