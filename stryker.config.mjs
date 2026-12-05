// Mutation testing (Stryker + the Vitest runner). Coverage says a line ran;
// mutation testing says a test would notice if it were wrong.
//
//   npm run test:mutation            full run over lib/
//   npm run test:mutation:changed    incremental: only mutants whose code or
//                                    covering tests changed since the last run
//                                    recorded in reports/stryker-incremental.json
//   npm run mutation:summary         Markdown summary of the last run;
//                                    `-- --post <PR>` comments it on a PR
//
// Not part of CI (GitHub's runners are too slow): run it locally before
// merging a change to lib/ and post the summary on the pull request.
/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
const config = {
  testRunner: "vitest",
  // Forks, like `npm test`: the date tests switch process.env.TZ, which a
  // worker thread's ICU never picks up.
  vitest: { configFile: "vitest.config.mts", pool: "forks" },
  // The pure logic layer. Excluded: translation tables (data, not logic) and
  // the inline theme bootstrap (a string of browser script).
  mutate: [
    "lib/**/*.ts",
    "!lib/**/__tests__/**",
    "!lib/messages/**",
    "!lib/theme-script.ts",
  ],
  // Per-test coverage lets Stryker run only the tests that reach a mutant.
  coverageAnalysis: "perTest",
  reporters: ["clear-text", "progress", "html", "json"],
  htmlReporter: { fileName: "reports/mutation/index.html" },
  jsonReporter: { fileName: "reports/mutation/mutation.json" },
  incrementalFile: "reports/stryker-incremental.json",
  // Concurrency is left to Stryker (CPU cores - 1), so CI runners and laptops
  // each use what they have.
  timeoutMS: 10_000,
  // Whole-lib score was 87.0% at P6; P8's follow-ups lift the weak modules to
  // ~98% (estimated ~94% overall). `break` fails the run below 90.
  thresholds: { high: 95, low: 90, break: 90 },
  tempDirName: ".stryker-tmp",
  cleanTempDir: "always",
};

export default config;
