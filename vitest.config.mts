import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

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
    ],
    coverage: {
      provider: "v8",
      // text/text-summary for the CI log; json + json-summary feed the PR
      // coverage-report comment; html is the browsable local report.
      reporter: ["text", "text-summary", "json", "json-summary", "html"],
      // Scope coverage to the modules that are actually under test so the
      // percentage is meaningful and the thresholds below are enforceable.
      // Presentational/animation components are excluded until they get tests.
      include: [
        "lib/quick-search.ts",
        "lib/categories.ts",
        "lib/products.ts",
        "lib/seasonal.ts",
        "lib/geolocation.ts",
        "lib/farms.ts",
        "lib/map.ts",
        "lib/directory.ts",
        "lib/share.ts",
        "lib/personalization.ts",
        "lib/search-stats.ts",
        "lib/collections.ts",
        "lib/farm-form.ts",
        "lib/export.ts",
        "lib/directions.ts",
        "lib/offline-farms.ts",
        "lib/trip.ts",
        "lib/seasonal-reminders.ts",
        "lib/command.ts",
        "lib/platform.ts",
        "lib/view-transitions.ts",
        "lib/shortcuts.ts",
        "lib/haptics.ts",
        "lib/sound.ts",
        "lib/motion.ts",
        "lib/i18n.ts",
        "app/api/health/route.ts",
        "components/ui/HapticTap.tsx",
        "components/motion/MotionPrompt.tsx",
        "components/motion/Reveal.tsx",
        "components/FarmCard.tsx",
        "components/FarmsMap.tsx",
        "components/DirectoryToolbar.tsx",
        "components/saved/AddToCollectionMenu.tsx",
        "components/home/HeroLivePanel.tsx",
        "components/MobileTabBar.tsx",
        "components/NearestFarmCard.tsx",
        "components/OfflineChip.tsx",
        "components/ui/BottomSheet.tsx",
        "components/GoBackButton.tsx",
        "components/CopyButton.tsx",
        "components/ShareButton.tsx",
        "components/personalization/RecentlyViewedStrip.tsx",
        "components/saved/SavedView.tsx",
        "components/home/useFarmDirectory.ts",
        "components/theme/ThemeProvider.tsx",
        "components/i18n/LocalizedLink.tsx",
        "components/settings/SettingsView.tsx",
        "lib/suncycle.ts",
        "lib/product-pages.ts",
        "components/i18n/LanguageProvider.tsx",
      ],
      // CI fails if coverage of the scoped code regresses below these floors.
      thresholds: {
        statements: 92,
        branches: 84,
        functions: 92,
        lines: 93,
      },
    },
  },
});
