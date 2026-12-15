import { NextResponse } from "next/server";

import { findUserById } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";

type Member = NonNullable<ReturnType<typeof findUserById>>;
type Gate = { user: Member } | { refusal: NextResponse };

/** The checks every Resources route starts with: signed in and not asking too fast (each route checks the gym's tenant lock first). */
/** `userId` is the id from the verified session (each route reads it itself); null means no valid session. */
export function resourcesGate(userId: string | null, bucket: string, limit: number): Gate {
  const user = userId ? findUserById(userId) : undefined;
  if (!user) return { refusal: NextResponse.json({ success: false, message: "You must be signed in." }, { status: 401 }) };

  const rate = checkRateLimit(`resources:${bucket}:${user.id}`, limit, 60_000);
  if (!rate.allowed) {
    return {
      refusal: NextResponse.json(
        { success: false, message: "You're searching quite fast. Wait a moment and try again." },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSecs) } },
      ),
    };
  }
  return { user };
}
