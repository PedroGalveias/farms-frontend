import type { Metadata } from "next";

// The service worker's offline fallback: nothing to index (audit D2).
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function OfflineLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
