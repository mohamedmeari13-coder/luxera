import type { StorePageKind } from "@/lib/content/pages";

export const pageNames: Record<StorePageKind, string> = {
  terms: "Terms and conditions",
  privacy: "Privacy policy",
  shipping: "Shipping policy",
  returns: "Returns and refunds",
  cookies: "Cookie policy",
  about: "About the brand",
};

/** What each page is for, shown above its editor. */
export const pageHints: Record<StorePageKind, string> = {
  terms:
    "The terms of sale. Once published, checkout shows a line saying that placing an order accepts them, with a link.",
  privacy:
    "What personal data the store keeps, why, for how long and who it goes to (payment, delivery and email services), and how a customer asks to see or delete it.",
  shipping:
    "Where the store delivers, how long it takes, and who pays import duties abroad.",
  returns:
    "How long customers have to return a piece, in what condition, and how refunds are paid.",
  cookies:
    "The cookies the shop sets: what it needs to work (sign-in, bag, language, currency and the visitor's cookie answer) and, only for visitors who agree, Google Analytics and the Meta Pixel once they are connected.",
  about:
    "The brand's story: who makes the pieces, from what, and what the store stands for. Shown at /about and linked in the footer.",
};
