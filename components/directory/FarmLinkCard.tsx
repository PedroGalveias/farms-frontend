import Link from "next/link";
import { ArrowUpRight, MapPin } from "lucide-react";
import { tagLabel } from "@/lib/products";
import { getCantonName } from "@/lib/farms";
import { localizeHref, type Locale } from "@/lib/i18n-core";
import type { Farm } from "@/types/farm";

const MAX_CHIPS = 4;

/**
 * A farm summary rendered as a plain crawlable link to its page — used on the
 * canton/region landing pages where the whole card should be an <a> (good for
 * SEO and simpler than the interactive directory card). Glass-styled to match
 * the rest of the app.
 *
 * A server component: it is a link and some text, with no state and no
 * handlers. It took `locale` from context before, which forced it — and
 * `lib/products`, the 832-line label catalogue it reads — into the client
 * bundle for pages that are otherwise entirely static.
 */
export default function FarmLinkCard({
  farm,
  locale,
}: {
  farm: Farm;
  locale: Locale;
}) {
  const visible = farm.categories.slice(0, MAX_CHIPS);
  const hidden = farm.categories.length - visible.length;

  return (
    <Link
      // No aria-label: the card's own text (canton, name, address) is its
      // name. An aria-label of "View details: <name>" dropped the visible
      // text from the accessible name (WCAG 2.5.3).
      className="glass glass-card card-cull glass-interactive group flex h-full flex-col rounded-card p-5 transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] hover:-translate-y-1 hover:shadow-elev-3 active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/25 focus-visible:ring-offset-2"
      href={localizeHref(`/farm/${encodeURIComponent(farm.id)}`, locale)}
      // A card grid is the one place Next's default prefetch is bad economics.
      // Every <Link> prefetches as it scrolls into view, and a canton page
      // renders up to 48 of these — measured at 94 RSC requests for a single
      // page view, of which these cards were the bulk. A visitor opens one
      // farm, so the other 47 are speculative work paid by everybody, on every
      // canton, region and product page.
      //
      // Navigation the visitor is actually likely to take — the chrome, canton
      // chips, breadcrumbs, "see all" — keeps the default. Those are few and
      // deliberate, which is exactly when prefetching pays.
      //
      // Note this is invisible in `next dev`: prefetching is production-only,
      // which is how it survived two audits.
      prefetch={false}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs font-semibold uppercase tracking-[0.1em] text-ink/60">
          {farm.canton} · {getCantonName(farm.canton)}
        </p>
        <ArrowUpRight className="h-4 w-4 shrink-0 text-ink/30 transition group-hover:translate-x-0.5 group-hover:text-ink/60" />
      </div>

      <h3 className="mt-2 text-lg font-bold leading-tight tracking-[-0.03em] text-ink">
        {farm.name}
      </h3>
      <p className="mt-1 flex items-start gap-1.5 text-sm leading-6 text-ink/60">
        <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink/30" />
        {farm.address}
      </p>

      {visible.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {visible.map((category) => (
            <span
              className="glass-chip rounded-chip px-2.5 py-1 text-xs font-semibold text-ink/70"
              key={category}
            >
              {tagLabel(category, locale)}
            </span>
          ))}
          {hidden > 0 ? (
            <span className="rounded-chip px-2.5 py-1 text-xs font-semibold text-ink/45">
              +{hidden}
            </span>
          ) : null}
        </div>
      ) : null}
    </Link>
  );
}
