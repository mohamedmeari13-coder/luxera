import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectPglite, type Connection } from "@/db/connect";
import * as s from "@/db/schema";
import { seedDemoCatalog } from "@/db/seed/demo";
import { seedReferenceData } from "@/db/seed/reference";
import {
  CollectionRefused,
  collectionForEdit,
  movePiece,
  saveCollection,
  withSlugs,
  type CollectionInput,
} from "@/lib/admin/collections";
import {
  ArticleRefused,
  deleteArticle,
  publishedArticle,
  publishedArticles,
  saveArticle,
  type ArticleInput,
  type ArticleText,
} from "@/lib/content/articles";
import {
  BannerRefused,
  bannerLink,
  liveBanners,
  saveBanner,
  type BannerInput,
} from "@/lib/content/banners";
import {
  contactProblems,
  listContactMessages,
  saveContactMessage,
  setContactStatus,
} from "@/lib/content/contact";
import { FaqRefused, publishedFaq, saveFaq } from "@/lib/content/faq";
import { savePage } from "@/lib/content/pages";
import { sitemapEntries } from "@/lib/search/sitemap";

let connection: Connection;
let db: Connection["db"];

beforeAll(async () => {
  connection = connectPglite();
  await connection.migrate();
  await seedReferenceData(connection.db);
  await seedDemoCatalog(connection.db);
  db = connection.db;
});

afterAll(async () => {
  await connection.close();
});

const blank: ArticleText = {
  title: "",
  excerpt: "",
  body: "",
  seoTitle: "",
  seoDescription: "",
};

const article = (over: Partial<ArticleInput> = {}): ArticleInput => ({
  id: null,
  kind: "guide",
  slug: "ring-sizes",
  coverMediaId: null,
  publish: true,
  texts: {
    en: { ...blank, title: "Ring sizes", body: "## Measure\n\nWrap a strip." },
    ar: blank,
    he: {
      ...blank,
      title: "מידות טבעות",
      body: "מודדים את האצבע.",
    },
  },
  ...over,
});

describe("articles", () => {
  it("are refused with a half-written language, a bad address or a taken one", async () => {
    await expect(
      saveArticle(
        db,
        article({
          texts: {
            ...article().texts,
            ar: { ...blank, title: "مقاسات الخواتم" },
          },
        }),
        null,
      ),
    ).rejects.toThrow(/Arabic: fill in the text/);
    await expect(
      saveArticle(db, article({ slug: "Ring Sizes!" }), null),
    ).rejects.toBeInstanceOf(ArticleRefused);
    await saveArticle(db, article(), null);
    await expect(saveArticle(db, article(), null)).rejects.toThrow(
      /already uses this address/,
    );
  });

  it("show in each language they are written in, once published", async () => {
    expect(
      (await publishedArticles(db, "guide", "en")).map((a) => a.slug),
    ).toContain("ring-sizes");
    expect(await publishedArticles(db, "guide", "ar")).toHaveLength(0);
    const hebrew = await publishedArticle(db, "guide", "ring-sizes", "he");
    expect(hebrew?.text.title).toBe("מידות טבעות");
    expect(hebrew?.languages).toEqual(["en", "he"]);
    // Asked for under the wrong section, it is not there.
    expect(
      await publishedArticle(db, "journal", "ring-sizes", "en"),
    ).toBeNull();
    const draft = await saveArticle(
      db,
      article({ slug: "care", publish: false }),
      null,
    );
    expect(await publishedArticle(db, "guide", "care", "en")).toBeNull();
    await deleteArticle(db, draft.id);
  });

  it("keep their first publishing date when saved again", async () => {
    const [row] = await db
      .select()
      .from(s.articles)
      .where(eq(s.articles.slug, "ring-sizes"));
    const first = row!.publishedAt!;
    await saveArticle(db, article({ id: row!.id }), null);
    const [again] = await db
      .select()
      .from(s.articles)
      .where(eq(s.articles.id, row!.id));
    expect(again!.publishedAt!.getTime()).toBe(first.getTime());
  });
});

describe("questions and answers", () => {
  it("need both halves in a language, and show grouped by topic", async () => {
    await expect(
      saveFaq(db, {
        id: null,
        topic: "delivery",
        sort: 0,
        publish: true,
        texts: {
          en: { question: "How long?", answer: "" },
          ar: { question: "", answer: "" },
          he: { question: "", answer: "" },
        },
      }),
    ).rejects.toBeInstanceOf(FaqRefused);
    await saveFaq(db, {
      id: null,
      topic: "delivery",
      sort: 10,
      publish: true,
      texts: {
        en: { question: "How long does delivery take?", answer: "It depends." },
        ar: { question: "", answer: "" },
        he: { question: "כמה זמן לוקח משלוח?", answer: "תלוי." },
      },
    });
    await saveFaq(db, {
      id: null,
      topic: "care",
      sort: 0,
      publish: false,
      texts: {
        en: { question: "Hidden?", answer: "Yes." },
        ar: { question: "", answer: "" },
        he: { question: "", answer: "" },
      },
    });
    const english = await publishedFaq(db, "en");
    expect(english.map((g) => g.topic)).toEqual(["delivery"]);
    expect(await publishedFaq(db, "ar")).toEqual([]);
  });
});

describe("homepage banners", () => {
  it("only lead to pages of this shop", () => {
    expect(bannerLink("")).toBeNull();
    expect(bannerLink("shop/rings")).toBe("/shop/rings");
    expect(bannerLink("/he/collections/gifts/")).toBe("/collections/gifts");
    expect(bannerLink("https://luxera.example/en/shop?x=1")).toBe("/shop");
    expect(bannerLink("/shop/<script>")).toBe("invalid");
    expect(bannerLink("//evil.example")).toBe("invalid");
  });

  it("show only when switched on, inside their dates, with text in all three languages", async () => {
    const [media] = await db
      .insert(s.mediaFiles)
      .values({
        contentType: "image/webp",
        width: 1600,
        height: 1000,
        byteSize: 4,
        sha256: "x",
        data: Buffer.from("test"),
      })
      .returning({ id: s.mediaFiles.id });
    const text = {
      headline: "New rings",
      text: "",
      buttonLabel: "",
      altText: "Rings on silk",
    };
    const input: BannerInput = {
      id: null,
      mediaId: media!.id,
      linkPath: "/shop/rings",
      isActive: true,
      startsAt: null,
      endsAt: null,
      sort: 0,
      texts: { en: text, ar: { ...text, headline: "" }, he: text },
    };
    await expect(saveBanner(db, input, null)).rejects.toBeInstanceOf(
      BannerRefused,
    );
    const ok = { ...input, texts: { en: text, ar: text, he: text } };
    await saveBanner(db, ok, null);
    await saveBanner(
      db,
      { ...ok, startsAt: new Date(Date.now() + 86_400_000) },
      null,
    );
    await saveBanner(db, { ...ok, isActive: false }, null);
    const live = await liveBanners(db, "he");
    expect(live).toHaveLength(1);
    expect(live[0]!.linkPath).toBe("/shop/rings");
  });
});

describe("contact messages", () => {
  const good = {
    name: "Dana",
    email: "dana.test@luxera.test",
    phone: "",
    orderNumber: "lx-7q4k2m",
    topic: "order",
    message: "Where is my parcel?",
  };

  it("name what is wrong", () => {
    expect(contactProblems(good)).toEqual({});
    expect(
      contactProblems({
        ...good,
        name: " ",
        email: "dana@",
        topic: "x",
        message: "a".repeat(4001),
        orderNumber: "LX 1",
      }),
    ).toEqual({
      name: "name",
      email: "email",
      topic: "topic",
      message: "messageLong",
      orderNumber: "orderNumber",
    });
  });

  it("are kept for the team and move between lists", async () => {
    const saved = await saveContactMessage(db, good, "he", null);
    const [row] = await db
      .select()
      .from(s.contactMessages)
      .where(eq(s.contactMessages.id, saved.id));
    expect(row!.orderNumber).toBe("LX-7Q4K2M");
    expect(row!.status).toBe("new");
    const [staff] = await db.select({ id: s.users.id }).from(s.users).limit(1);
    const actor =
      staff?.id ??
      (
        await db
          .insert(s.users)
          .values({ email: "staff.test@luxera.test", kind: "staff" } as never)
          .returning({ id: s.users.id })
      )[0]!.id;
    await setContactStatus(db, saved.id, "answered", actor);
    const lists = await listContactMessages(db, {
      status: "answered",
      page: 1,
    });
    expect(lists.counts).toMatchObject({ new: 0, answered: 1 });
    expect(lists.rows[0]!.handledByUserId).toBe(actor);
  });
});

describe("collections", () => {
  const texts = withSlugs({
    en: {
      title: "Gifts for her",
      slug: "",
      description: "",
      seoTitle: "",
      seoDescription: "",
    },
    ar: {
      title: "هدايا لها",
      slug: "",
      description: "",
      seoTitle: "",
      seoDescription: "",
    },
    he: {
      title: "מתנות בשבילה",
      slug: "",
      description: "",
      seoTitle: "",
      seoDescription: "",
    },
  });

  it("need pieces to be switched on, and fill empty addresses from the name", async () => {
    expect(texts.en.slug).toBe("gifts-for-her");
    // Arabic and Hebrew names have no Latin letters, so they take the English address.
    expect(texts.he.slug).toBe("gifts-for-her");
    await expect(
      saveCollection(db, {
        id: null,
        code: "gifts-for-her",
        isActive: true,
        isFeatured: false,
        startsAt: null,
        endsAt: null,
        sort: 0,
        texts,
        productIds: [],
      }),
    ).rejects.toBeInstanceOf(CollectionRefused);
  });

  it("keep the owner's order, add new pieces at the end, and move one place at a time", async () => {
    const pieces = await db
      .select({ id: s.products.id })
      .from(s.products)
      .limit(4);
    const [a, b, c, d] = pieces.map((p) => p.id);
    const input: CollectionInput = {
      id: null,
      code: "gifts-for-her",
      isActive: true,
      isFeatured: false,
      startsAt: null,
      endsAt: null,
      sort: 0,
      texts,
      productIds: [a!, b!, c!],
    };
    const saved = await saveCollection(db, input);
    await movePiece(db, saved.id, c!, "up");
    await saveCollection(db, {
      ...input,
      id: saved.id,
      productIds: [d!, c!, a!],
    });
    const edit = await collectionForEdit(db, saved.id);
    expect(edit!.pieces.map((p) => p.productId)).toEqual([a, c, d]);
    await expect(
      saveCollection(db, { ...input, code: "another" }),
    ).rejects.toThrow(/already uses this address/);
  });
});

describe("site map", () => {
  it("lists About at its own address and each article only in its languages", async () => {
    const about = { title: "About", body: "Our story." };
    await savePage(
      db,
      "about",
      { en: about, ar: about, he: about },
      true,
      null,
    );
    const urls = (await sitemapEntries(db, "https://shop.example")).map(
      (e) => e.url,
    );
    expect(urls).toContain("https://shop.example/en/about");
    expect(urls.some((u) => u.includes("/policies/about"))).toBe(false);
    expect(urls).toContain("https://shop.example/he/guides/ring-sizes");
    expect(urls).not.toContain("https://shop.example/ar/guides/ring-sizes");
    expect(urls).toContain("https://shop.example/he/faq");
    expect(urls).not.toContain("https://shop.example/ar/faq");
    expect(urls).toContain("https://shop.example/ar/contact");
  });
});
