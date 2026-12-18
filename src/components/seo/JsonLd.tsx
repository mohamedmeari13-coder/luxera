/**
 * Facts for search engines, as JSON-LD. It is a data block, never run as a script; "<" is escaped
 * so text from the catalogue or a review can't close the element early.
 */
export function JsonLd({ data }: { data: object | object[] }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{
        __html: JSON.stringify(data).replace(/</g, "\\u003c"),
      }}
    />
  );
}
