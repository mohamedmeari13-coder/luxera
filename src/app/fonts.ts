import {
  Assistant,
  Bellefair,
  Jost,
  Markazi_Text,
  Readex_Pro,
} from "next/font/google";

/*
 * Brand typefaces (docs/design-system.md). Display: a high-contrast serif in each script, Bellefair
 * for Latin and Hebrew, Markazi Text for Arabic. Text: Jost (Latin), Assistant (Hebrew),
 * Readex Pro (Arabic). All are served from this site, not from Google, at runtime.
 * Only the Latin faces are preloaded; the others load with the page that uses them.
 */
export const bellefair = Bellefair({
  weight: "400",
  subsets: ["latin", "hebrew"],
  variable: "--font-bellefair",
  display: "swap",
});

export const jost = Jost({
  subsets: ["latin"],
  variable: "--font-jost",
  display: "swap",
});

export const markazi = Markazi_Text({
  subsets: ["arabic"],
  variable: "--font-markazi",
  display: "swap",
  preload: false,
});

export const assistant = Assistant({
  subsets: ["hebrew"],
  variable: "--font-assistant",
  display: "swap",
  preload: false,
});

export const readex = Readex_Pro({
  subsets: ["arabic"],
  variable: "--font-readex",
  display: "swap",
  preload: false,
});

export const fontVariables = [bellefair, jost, markazi, assistant, readex]
  .map((font) => font.variable)
  .join(" ");
