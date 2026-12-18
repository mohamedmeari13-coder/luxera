import { pageBlocks } from "@/lib/content/pages";

/** The store's plain text (paragraphs, "## " headings, "- " lists) as a readable column. */
export function PageText({ body }: { body: string }) {
  return (
    <div className="flex flex-col gap-5 text-[1.0625rem] leading-relaxed text-onyx/90">
      {pageBlocks(body).map((block, index) =>
        block.kind === "heading" ? (
          <h2 key={index} className="mt-4 font-display text-2xl text-onyx">
            {block.text}
          </h2>
        ) : block.kind === "list" ? (
          <ul key={index} className="flex list-disc flex-col gap-2 ps-6">
            {block.items.map((item, at) => (
              <li key={at}>{item}</li>
            ))}
          </ul>
        ) : (
          <p key={index}>{block.text}</p>
        ),
      )}
    </div>
  );
}
