import type { Metadata } from "next";

// A single-use token landing page: never in search results (audit D2). It is
// no longer disallowed in robots.txt, so crawlers can actually read this.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function VerifyEmailLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
