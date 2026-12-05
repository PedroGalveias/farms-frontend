import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Type-aware: an un-awaited promise in server code or a route handler loses
  // its rejection (an unhandled rejection at best, a silently skipped write at
  // worst). Scoped to app/ and lib/, where the type information pays for its
  // cost; `void promise` marks a deliberate fire-and-forget.
  {
    files: ["app/**/*.{ts,tsx}", "lib/**/*.{ts,tsx}"],
    ignores: ["**/__tests__/**"],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Generated test-coverage output.
    "coverage/**",
    // Stryker sandbox and mutation reports.
    ".stryker-tmp/**",
    "reports/**",
    // Worktrees the agent harness creates for background tasks. Each is a full
    // checkout of this repo, so linting it means linting a second (and third)
    // copy of every file — 226 problems from code that is not on this branch.
    ".claude/**",
  ]),
]);

export default eslintConfig;
