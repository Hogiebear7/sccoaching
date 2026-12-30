import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

// The normal test suite, run with the clock moved forward (see __tests__/setup/future-clock.ts). Run it with, for example:
//   FUTURE_NOW=2027-06-15T12:00:00Z npx vitest run --config vitest.future.config.ts
// These four files compare against REAL file times or a child process's real clock, which a moved JavaScript clock cannot change, so they
// would fail for no good reason. They still run in the normal suite.
export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    include: ["__tests__/**/*.test.ts"],
    exclude: ["**/node_modules/**", "__tests__/datastore/core.test.ts", "__tests__/datastore/multiprocess.test.ts", "__tests__/datastore/shared-state.test.ts", "__tests__/lib/iap-report-script.test.ts"],
    environment: "node",
    setupFiles: ["./__tests__/setup/network-guard.ts", "./__tests__/setup/ai-daily-share.ts", "./__tests__/setup/future-clock.ts"],
    testTimeout: 20000,
    env: { SESSION_SECRET: "test-session-secret-do-not-use-in-production" },
  },
});
