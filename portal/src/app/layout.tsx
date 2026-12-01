import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Key2Nest Internal Portal", template: "%s · Key2Nest Portal" },
  description: "Internal operations portal for authorised Key2Nest Home Loans personnel.",
  robots: { index: false, follow: false },
  icons: { icon: "/brand/favicon.svg" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0B1A2E" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
