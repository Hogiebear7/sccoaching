// Only loaded by vitest.future.config.ts. Moves "now" to FUTURE_NOW and lets it keep ticking (a frozen clock hangs tests that wait on time).
// Used by the weekly "tests with a future clock" job to catch tests that only pass because of today's date, before they start failing a real PR.
const target = Date.parse(process.env.FUTURE_NOW ?? "");
if (Number.isNaN(target)) throw new Error("future-clock: set FUTURE_NOW to an ISO date, for example 2027-06-15T12:00:00Z");

const RealDate = Date;
const offset = target - RealDate.now();

class FutureDate extends RealDate {
  constructor(...args: unknown[]) {
    if (args.length === 0) super(RealDate.now() + offset);
    else super(...(args as [string]));
  }
  static now() {
    return RealDate.now() + offset;
  }
}

globalThis.Date = FutureDate as unknown as DateConstructor;
