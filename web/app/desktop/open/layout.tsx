import type { Metadata } from "next";

// The URL carries a one-time code until the page strips it: send no Referer
// from here (next.config.js sends the same policy as a header)
export const metadata: Metadata = {
  referrer: "no-referrer",
};

export default function DesktopOpenLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
