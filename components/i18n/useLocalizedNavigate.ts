"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { localizeHref } from "@/lib/i18n-core";

/**
 * Programmatic navigation to an internal href in the current locale (the
 * command palette, keyboard shortcuts).
 *
 * A plain client navigation on purpose. This used to run every hop through a
 * root `document.startViewTransition`, which froze the old frame until the new
 * route committed: a 260 ms cross-fade on every navigation, and a 1.2 s freeze
 * whenever only the search/hash changed (⌘K → Directory from `/?canton=BE`),
 * because the transition settled on a pathname change only.
 */
export function useLocalizedNavigate(): (href: string) => void {
  const router = useRouter();
  const { locale } = useLanguage();
  return useCallback(
    (href: string) => router.push(localizeHref(href, locale)),
    [router, locale],
  );
}
