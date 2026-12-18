import type { Metadata, Viewport } from "next";
import { fontVariables } from "@/app/fonts";
import "../globals.css";

/*
 * The admin panel is its own app with its own root layout: English, left to right, never indexed,
 * and none of the store's header, footer or customer cookies.
 */
export const metadata: Metadata = {
  title: { default: "Admin", template: "%s | Admin" },
  robots: { index: false, follow: false },
  referrer: "same-origin",
};

/*
 * Every page is built for each visit (it carries its own security nonce), never ahead of time, so a
 * build never opens the database: hosts often can't reach it while building.
 */
export const dynamic = "force-dynamic";

export const viewport: Viewport = {
  themeColor: "#f7f3eb",
  colorScheme: "light",
};

export default function AdminRootLayout({ children }: LayoutProps<"/admin">) {
  return (
    <html lang="en" dir="ltr" className={fontVariables}>
      <body className="bg-pearl text-onyx">{children}</body>
    </html>
  );
}
