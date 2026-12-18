/** "Only {count} left" + { count: 2 } → "Only 2 left". A missing value is a bug: it throws. */
export function fill(
  template: string,
  values: Record<string, string | number>,
): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => {
    if (!(key in values))
      throw new Error(`Missing value for {${key}} in "${template}"`);
    return String(values[key]);
  });
}
