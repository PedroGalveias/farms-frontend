import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import thresholds from "./coverage-thresholds.json" with { type: "json" };

export default defineConfig({
  plugins: [react()],
  // Vite 8 resolves tsconfig `paths` (the `@/*` alias) natively, so the
  // vite-tsconfig-paths plugin is no longer needed.
  resolve: { tsconfigPaths: true },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./vitest.setup.ts"],
    include: ["**/*.{test,spec}.{ts,tsx}"],
    // Setting `exclude` REPLACES Vitest's defaults, so every pattern this needs
    // has to be spelled out — and as globs. A bare "node_modules" matches only
    // the top-level directory, which let every NESTED one through: the moment a
    // background task created a worktree under .claude/worktrees/ (each with its
    // own node_modules), `npm test` picked up that worktree's copy of the suite
    // AND its dependencies' own tests. 4,196 tests instead of 753, 102 of them
    // failing, none of them this repo's. CI never saw it because a fresh
    // checkout has neither.
    //
    // e2e/ is Playwright's territory — keep Vitest out of it.
    exclude: [
      "**/node_modules/**",
      "**/.next/**",
      "**/dist/**",
      "e2e/**",
      ".claude/**",
      // Stryker copies the repo into its sandbox; never collect that copy.
      "**/.stryker-tmp/**",
    ],
    coverage: {
      provider: "v8",
      // text/text-summary for the CI log; json + json-summary feed the PR
      // coverage-report comment; html is the browsable local report.
      reporter: ["text", "text-summary", "json", "json-summary", "html"],
      // Whole-app scope: every module under app/, components/ and lib/, plus
      // the proxy and the service worker. Excluded, and why:
      // - server page/layout/loading entries and OG/icon image routes render
      //   on the server and are exercised by the Playwright suites instead;
      // - lib/messages is translation data, not logic;
      // - haptics-lab is a dev-only playground.
      include: [
        "app/**/*.{ts,tsx}",
        "components/**/*.{ts,tsx}",
        "lib/**/*.{ts,tsx}",
        "proxy.ts",
        "public/sw.js",
      ],
      exclude: [
        "**/*.d.ts",
        "**/__tests__/**",
        "**/*.test.*",
        "app/**/page.tsx",
        "app/**/layout.tsx",
        "app/**/loading.tsx",
        "app/**/opengraph-image.tsx",
        "app/apple-icon.tsx",
        "app/**/haptics-lab/**",
        "lib/messages/**",
      ],
      // CI fails if coverage drops below these floors. They only ever go up:
      // `npm run coverage:ratchet` raises them to the measured totals, and CI
      // rejects a PR that lowers them (scripts/coverage-ratchet.mjs).
      thresholds,
    },
  },
});
