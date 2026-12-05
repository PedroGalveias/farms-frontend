import { describe, expect, it } from "vitest";
import { MESSAGES } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n-core";

const OTHER_LOCALES = ["de", "fr", "it", "rm"] as const satisfies Locale[];

/**
 * Strings that are RIGHT to read the same as English. Anything else equal to
 * English is an untranslated string, and fails the test below.
 *
 * Proper nouns (regions), shared words (Admin, Beta, Canton, Latitude) and
 * loanwords the language's UIs use as-is (Italian Account, Email, Password).
 */
const SAME_AS_ENGLISH: Record<(typeof OTHER_LOCALES)[number], string[]> = {
  de: [
    "settings_theme_system",
    "account_role_admin",
    "region_mittelland",
    "region_zurich",
    "beta_label",
  ],
  fr: [
    "profile_collections",
    "account_role_admin",
    "farm_photos",
    "command_kind_canton",
    "sort_canton",
    "canton_breadcrumb",
    "search_kind_canton",
    "create_canton_label",
    "create_latitude_label",
    "create_longitude_label",
  ],
  it: [
    "account_menu",
    "profile_account",
    "profile_email",
    "profile_password",
    "settings_account",
    "account_role_admin",
    "auth_email_label",
    "auth_password_label",
    "region_ticino",
    "breadcrumb_home",
    "beta_label",
  ],
  // NEEDS NATIVE REVIEW. "product(s)" and "filters" are Rumantsch Grischun as
  // written, but "Home" and "General" may simply be untranslated. Kept as-is
  // rather than guessed at; a Romansh speaker should confirm or replace them
  // and then prune this list.
  rm: [
    "account_role_admin",
    "command_kind_product",
    "shortcuts_general",
    "toolbar_filters",
    "region_mittelland",
    "breadcrumb_home",
    "product_breadcrumb",
    "search_kind_category",
    "beta_label",
    "qs_step_products",
  ],
};

const placeholders = (text: string) =>
  [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

describe("locale parity", () => {
  const englishKeys = Object.keys(MESSAGES.en);

  it.each(OTHER_LOCALES)("'%s' defines no key English lacks", (locale) => {
    const extra = Object.keys(MESSAGES[locale]).filter(
      (key) => !(key in MESSAGES.en),
    );
    expect(extra).toEqual([]);
  });

  it.each(OTHER_LOCALES)(
    "'%s' uses the same {placeholders} as English",
    (locale) => {
      const mismatched = englishKeys.filter(
        (key) =>
          placeholders(MESSAGES[locale][key] ?? "").join() !==
          placeholders(MESSAGES.en[key]!).join(),
      );
      expect(mismatched).toEqual([]);
    },
  );

  it.each(OTHER_LOCALES)(
    "'%s' has no untranslated (English-identical) strings outside the allowlist",
    (locale) => {
      const allowed = new Set(SAME_AS_ENGLISH[locale]);
      const identical = englishKeys.filter(
        (key) => MESSAGES[locale][key] === MESSAGES.en[key],
      );
      expect(identical.filter((key) => !allowed.has(key))).toEqual([]);
      // And the allowlist stays honest: an entry that has since been
      // translated must leave it.
      expect([...allowed].filter((key) => !identical.includes(key))).toEqual(
        [],
      );
    },
  );
});
