/*
 * Addresses that come from outside (a payment provider's page, a tax document's link) are shown as
 * links or followed by the browser. Only a plain https web address is accepted, so a broken or
 * tampered answer can never turn into a "javascript:" or "data:" link.
 */
export function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  return url.toString();
}
