import type { Locale } from "@/i18n/config";

/*
 * One email design for every message: the brand name set in a serif on ivory, the text, at most one
 * button, then a quiet footer (why this arrived, the business address, and for marketing the
 * unsubscribe link). Tables and inline styles, because email programs ignore most of CSS. Every
 * email also has a plain-text twin. Arabic and Hebrew read right to left.
 */

export type EmailContent = {
  subject: string;
  /** The grey line many inboxes show after the subject. */
  preheader?: string;
  paragraphs: string[];
  action?: { label: string; url: string };
  /** Shown under the button, smaller: a list of pieces, a tracking number. */
  details?: string[];
  footer: string[];
  unsubscribe?: { label: string; url: string };
};

const colors = {
  page: "#f7f3eb",
  card: "#fbf8f2",
  ink: "#16130f",
  soft: "#6a6155",
  line: "#dcd1bf",
  gold: "#7f5e2a",
};

const fonts: Record<Locale, { display: string; text: string }> = {
  en: {
    display: "Bellefair, 'Times New Roman', Georgia, serif",
    text: "Jost, 'Segoe UI', Helvetica, Arial, sans-serif",
  },
  ar: {
    display: "'Markazi Text', 'Times New Roman', serif",
    text: "'Readex Pro', Tahoma, 'Segoe UI', Arial, sans-serif",
  },
  he: {
    display: "Bellefair, David, 'Times New Roman', serif",
    text: "Assistant, Arial, 'Segoe UI', sans-serif",
  },
};

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Only web addresses become links; anything else is refused rather than placed in an href. */
function safeUrl(url: string): string {
  return /^https?:\/\//i.test(url) ? escapeHtml(url) : "#";
}

export function renderEmail(
  content: EmailContent,
  locale: Locale,
  brand: string,
): { subject: string; html: string; text: string } {
  const dir = locale === "en" ? "ltr" : "rtl";
  const align = dir === "rtl" ? "right" : "left";
  const font = fonts[locale];
  const paragraph = (text: string) =>
    `<p dir="auto" style="margin:0 0 16px;font-family:${font.text};font-size:16px;line-height:1.6;color:${colors.ink};">${escapeHtml(text)}</p>`;
  const small = (text: string) =>
    `<p style="margin:0 0 8px;font-family:${font.text};font-size:13px;line-height:1.5;color:${colors.soft};">${escapeHtml(text)}</p>`;
  const button = content.action
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px;"><tr><td style="background:${colors.ink};">` +
      `<a href="${safeUrl(content.action.url)}" style="display:inline-block;padding:14px 28px;font-family:${font.text};font-size:15px;letter-spacing:0.02em;color:#fbf8f2;text-decoration:none;">${escapeHtml(content.action.label)}</a>` +
      `</td></tr></table>`
    : "";
  const details = (content.details ?? [])
    .map(
      (line) =>
        `<p dir="auto" style="margin:0 0 6px;font-family:${font.text};font-size:14px;line-height:1.5;color:${colors.soft};">${escapeHtml(line)}</p>`,
    )
    .join("");
  const unsubscribe = content.unsubscribe
    ? `<p style="margin:12px 0 0;font-family:${font.text};font-size:13px;"><a href="${safeUrl(content.unsubscribe.url)}" style="color:${colors.gold};">${escapeHtml(content.unsubscribe.label)}</a></p>`
    : "";
  const html = `<!DOCTYPE html>
<html lang="${locale}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only">
<title>${escapeHtml(content.subject)}</title>
</head>
<body style="margin:0;padding:0;background:${colors.page};">
<div style="display:none;max-height:0;overflow:hidden;">${escapeHtml(content.preheader ?? "")}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${colors.page};">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="${dir}" style="max-width:560px;background:${colors.card};border:1px solid ${colors.line};">
<tr><td align="center" style="padding:32px 32px 20px;border-bottom:1px solid ${colors.line};">
<div dir="ltr" style="font-family:${fonts.en.display};font-size:30px;letter-spacing:0.18em;color:${colors.ink};">${escapeHtml(brand)}</div>
</td></tr>
<tr><td style="padding:32px;text-align:${align};">
${content.paragraphs.map(paragraph).join("\n")}
${button}
${details}
</td></tr>
<tr><td style="padding:20px 32px 28px;border-top:1px solid ${colors.line};text-align:${align};">
${content.footer.map(small).join("\n")}
${unsubscribe}
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
  const text = [
    brand,
    "",
    ...content.paragraphs.flatMap((p) => [p, ""]),
    ...(content.action
      ? [`${content.action.label}: ${content.action.url}`, ""]
      : []),
    ...(content.details?.length ? [...content.details, ""] : []),
    "--",
    ...content.footer,
    ...(content.unsubscribe
      ? [`${content.unsubscribe.label}: ${content.unsubscribe.url}`]
      : []),
  ].join("\n");
  return { subject: content.subject, html, text };
}
