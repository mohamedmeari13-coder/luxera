import { and, eq, inArray, isNull } from "drizzle-orm";
import type { LocalizedText } from "../schema/_shared";
import type { Database } from "../connect";
import * as s from "../schema";

/*
 * A demo catalogue for development and review: 16 sample products with drawn pictures, prices in all
 * four currencies, stock and two collections. Every product is tagged "demo". It is never loaded on a
 * deployed site (scripts/seed-demo.ts refuses), so nothing here can be sold by mistake.
 *
 * The texts are plausible product copy, not facts about real stock: the owner's own products replace
 * them. Safe to run again: products that already exist (by SKU) are left alone.
 */

type L = LocalizedText;
type Money = { ILS: number; EUR: number; GBP: number; USD: number };
type PriceSpec = { price: Money; sale?: Money };

type VariantSpec = {
  options: Record<string, string>;
  art: string;
  stock: number;
  prices?: PriceSpec;
};

type ProductSpec = {
  sku: string;
  slug: string;
  category: string;
  title: L;
  subtitle: L;
  description: L;
  materials: L;
  care: L;
  prices: PriceSpec;
  variants: VariantSpec[];
  facts?: Array<[attribute: string, value: string]>;
  extraArt?: string[];
  publishedDaysAgo: number;
  featured?: boolean;
  hsCode: string;
  weightGrams: number;
};

const money = (ILS: number, EUR: number, GBP: number, USD: number): Money => ({
  ILS,
  EUR,
  GBP,
  USD,
});

const care = {
  jewelry: {
    en: "Keep it away from water, put it on after perfume and lotion, and store it in its pouch.",
    ar: "احفظي القطعة بعيدًا عن الماء، وارتديها بعد وضع العطر والكريم، وأعيديها إلى كيسها بعد الاستعمال.",
    he: "הרחיקי את התכשיט ממים, ענדי אותו אחרי בושם וקרם, והחזירי אותו לנרתיק אחרי השימוש.",
  },
  pearl: {
    en: "Pearls are soft: wipe them with a dry cloth after wearing and keep them apart from other jewelry.",
    ar: "اللؤلؤ ناعم: امسحيه بقطعة قماش جافة بعد ارتدائه واحفظيه بعيدًا عن المجوهرات الأخرى.",
    he: "פנינים רכות: נגבי אותן במטלית יבשה אחרי הענידה ושמרי אותן בנפרד משאר התכשיטים.",
  },
  leather: {
    en: "Keep it away from rain and direct sun, and fill it with paper when you store it.",
    ar: "أبعديها عن المطر وأشعة الشمس المباشرة، واحشيها بالورق عند تخزينها.",
    he: "הרחיקי אותו מגשם ומשמש ישירה, ומלאי אותו בנייר כשאת מאחסנת אותו.",
  },
  watch: {
    en: "Take it off before swimming or showering, and keep the leather strap dry.",
    ar: "انزعيها قبل السباحة أو الاستحمام، وحافظي على جفاف السوار الجلدي.",
    he: "הסירי אותו לפני שחייה או מקלחת, ושמרי על רצועת העור יבשה.",
  },
  sunglasses: {
    en: "Clean the lenses with the cloth in the case, and keep them in the case when you are not wearing them.",
    ar: "نظفي العدسات بالقماشة الموجودة في العلبة، واحفظي النظارة في علبتها عند عدم ارتدائها.",
    he: "נקי את העדשות במטלית שבנרתיק, ושמרי את המשקפיים בנרתיק כשאינך מרכיבה אותם.",
  },
} satisfies Record<string, L>;

const goldOrSilver: L = {
  en: "Gold vermeil or sterling silver",
  ar: "فضة مطلية بالذهب أو فضة إسترليني",
  he: "כסף מצופה זהב או כסף סטרלינג",
};

const sizes = (
  codes: string[],
  stock: number[],
  base: Omit<VariantSpec, "stock" | "options"> & {
    options: Record<string, string>;
  },
) =>
  codes.map((size, index) => ({
    ...base,
    options: { ...base.options, ring_size: size },
    stock: stock[index] ?? 0,
  }));

export const demoProducts: ProductSpec[] = [
  {
    sku: "LX-RG-001",
    slug: "solitaire-ring",
    category: "rings",
    title: { en: "Solitaire ring", ar: "خاتم سوليتير", he: "טבעת סוליטר" },
    subtitle: {
      en: "Gold vermeil or sterling silver, cubic zirconia",
      ar: "فضة مطلية بالذهب أو فضة إسترليني، زركون",
      he: "כסף מצופה זהב או כסף סטרלינג, זירקון",
    },
    description: {
      en: "A single square-cut stone set high on a slim band, so it catches the light from every side. Wear it alone or with the twin band.",
      ar: "حجر واحد مربع القطع مثبت عاليًا على حلقة رفيعة ليلتقط الضوء من كل جهة. ارتديه وحده أو مع خاتم الحلقتين.",
      he: "אבן אחת בליטוש מרובע, משובצת גבוה על טבעת דקה כך שהיא תופסת אור מכל צד. אפשר לענוד אותה לבד או עם טבעת הזוג.",
    },
    materials: {
      en: "Sterling silver, or sterling silver with a thick layer of 18k gold (vermeil). Cubic zirconia, 6 mm. Band 1.8 mm wide.",
      ar: "فضة إسترليني، أو فضة إسترليني بطبقة سميكة من ذهب عيار 18 (فيرماي). حجر زركون 6 مم. عرض الحلقة 1.8 مم.",
      he: "כסף סטרלינג, או כסף סטרלינג בציפוי עבה של זהב 18 קראט (ורמיי). זירקון 6 מ״מ. רוחב הטבעת 1.8 מ״מ.",
    },
    care: care.jewelry,
    prices: { price: money(490, 125, 108, 135) },
    variants: [
      ...sizes(["eu_50", "eu_52", "eu_54", "eu_56"], [4, 6, 5, 2], {
        options: { metal: "gold_vermeil" },
        art: "ring-solitaire-gold",
      }),
      ...sizes(["eu_50", "eu_52", "eu_54", "eu_56"], [3, 4, 0, 2], {
        options: { metal: "silver_925" },
        art: "ring-solitaire-silver",
        prices: { price: money(420, 108, 92, 115) },
      }),
    ],
    facts: [["stone", "cubic_zirconia"]],
    publishedDaysAgo: 120,
    featured: true,
    hsCode: "711311",
    weightGrams: 3,
  },
  {
    sku: "LX-RG-002",
    slug: "twin-band-ring",
    category: "rings",
    title: { en: "Twin band ring", ar: "خاتم الحلقتين", he: "טבעת זוג" },
    subtitle: {
      en: "Stainless steel in three colors",
      ar: "ستانلس ستيل بثلاثة ألوان",
      he: "פלדת אל־חלד בשלושה גוונים",
    },
    description: {
      en: "Two fine bands joined at one point, so they move against each other as you wear them.",
      ar: "حلقتان رفيعتان متصلتان في نقطة واحدة، تتحركان معًا مع حركة يدك.",
      he: "שתי טבעות דקות המחוברות בנקודה אחת, ונעות זו לצד זו כשאת עונדת אותן.",
    },
    materials: {
      en: "316L stainless steel with a gold, silver or rose-gold color finish. Each band 1.5 mm wide.",
      ar: "ستانلس ستيل 316L بلون ذهبي أو فضي أو ذهبي وردي. عرض كل حلقة 1.5 مم.",
      he: "פלדת אל־חלד 316L בגימור זהוב, כסוף או זהב ורוד. רוחב כל טבעת 1.5 מ״מ.",
    },
    care: care.jewelry,
    prices: { price: money(220, 55, 48, 59) },
    variants: [
      ...sizes(["eu_50", "eu_52", "eu_54", "eu_56"], [5, 5, 4, 1], {
        options: { metal: "stainless_steel", colour: "gold" },
        art: "ring-twin-gold",
      }),
      ...sizes(["eu_50", "eu_52", "eu_54", "eu_56"], [4, 5, 5, 3], {
        options: { metal: "stainless_steel", colour: "silver" },
        art: "ring-twin-silver",
      }),
      ...sizes(["eu_50", "eu_52", "eu_54", "eu_56"], [2, 3, 3, 0], {
        options: { metal: "stainless_steel", colour: "rose_gold" },
        art: "ring-twin-rose",
      }),
    ],
    publishedDaysAgo: 90,
    hsCode: "711719",
    weightGrams: 4,
  },
  {
    sku: "LX-RG-003",
    slug: "pave-band",
    category: "rings",
    title: { en: "Pavé band", ar: "خاتم مرصّع", he: "טבעת משובצת" },
    subtitle: {
      en: "14k gold, cubic zirconia",
      ar: "ذهب عيار 14، زركون",
      he: "זהב 14 קראט, זירקון",
    },
    description: {
      en: "Fifteen small stones set across the top of a 14k gold band. Comfortable enough to wear every day.",
      ar: "خمسة عشر حجرًا صغيرًا مرصوصة على الجزء العلوي من حلقة من ذهب عيار 14. مريح للارتداء اليومي.",
      he: "חמש־עשרה אבנים קטנות משובצות לאורך החלק העליון של טבעת זהב 14 קראט. נוחה לענידה יומיומית.",
    },
    materials: {
      en: "14k gold. Fifteen cubic zirconia stones, 2 mm each. Band 2.2 mm wide.",
      ar: "ذهب عيار 14. خمسة عشر حجر زركون، قطر كل منها 2 مم. عرض الحلقة 2.2 مم.",
      he: "זהב 14 קראט. חמש־עשרה אבני זירקון, 2 מ״מ כל אחת. רוחב הטבעת 2.2 מ״מ.",
    },
    care: care.jewelry,
    prices: { price: money(1890, 485, 415, 515) },
    variants: sizes(["eu_50", "eu_52", "eu_54"], [1, 1, 1], {
      options: { metal: "gold_14k" },
      art: "ring-pave-gold",
    }),
    facts: [["stone", "cubic_zirconia"]],
    publishedDaysAgo: 6,
    hsCode: "711319",
    weightGrams: 3,
  },
  {
    sku: "LX-ER-001",
    slug: "pearl-drop-earrings",
    category: "earrings",
    title: {
      en: "Pearl drop earrings",
      ar: "أقراط لؤلؤ متدلية",
      he: "עגילי פנינה נופלים",
    },
    subtitle: {
      en: "Gold vermeil, freshwater pearls",
      ar: "فضة مطلية بالذهب، لؤلؤ مياه عذبة",
      he: "כסף מצופה זהב, פניני מים מתוקים",
    },
    description: {
      en: "A round freshwater pearl on a short gold drop, light enough for all day.",
      ar: "لؤلؤة مياه عذبة مستديرة على قطعة ذهبية قصيرة، خفيفة بما يكفي لارتدائها طوال اليوم.",
      he: "פנינת מים מתוקים עגולה על תליון זהב קצר, קלה מספיק לכל היום.",
    },
    materials: {
      en: "Gold vermeil: 18k gold over sterling silver. Freshwater pearls, about 9 mm. Each pearl is natural, so size and shine vary slightly.",
      ar: "فضة مطلية بالذهب: ذهب عيار 18 فوق فضة إسترليني. لؤلؤ مياه عذبة بقطر 9 مم تقريبًا. كل لؤلؤة طبيعية، لذا يختلف حجمها ولمعانها قليلًا.",
      he: "כסף מצופה זהב: זהב 18 קראט על כסף סטרלינג. פניני מים מתוקים, כ־9 מ״מ. כל פנינה טבעית, ולכן הגודל והברק משתנים מעט.",
    },
    care: care.pearl,
    prices: { price: money(390, 99, 86, 108) },
    variants: [
      {
        options: { metal: "gold_vermeil" },
        art: "earrings-pearl-gold",
        stock: 8,
      },
    ],
    facts: [["stone", "pearl"]],
    publishedDaysAgo: 3,
    featured: true,
    hsCode: "711311",
    weightGrams: 6,
  },
  {
    sku: "LX-ER-002",
    slug: "sculpted-hoops",
    category: "earrings",
    title: {
      en: "Sculpted hoops",
      ar: "أقراط حلقية منحوتة",
      he: "עגילי חישוק מפוסלים",
    },
    subtitle: goldOrSilver,
    description: {
      en: "Hoops that are fuller at the bottom and taper toward the ear, so they look bold but weigh little.",
      ar: "أقراط حلقية أعرض من الأسفل وتضيق نحو الأذن، تبدو لافتة وهي خفيفة الوزن.",
      he: "חישוקים רחבים יותר למטה שהולכים ומצטמצמים לכיוון האוזן, כך שהם נראים נוכחים אבל שוקלים מעט.",
    },
    materials: {
      en: "Sterling silver, or gold vermeil (18k gold over sterling silver). 28 mm across. Hollow, about 3 g each.",
      ar: "فضة إسترليني، أو فضة مطلية بالذهب (ذهب عيار 18 فوق فضة إسترليني). القطر 28 مم. مجوّفة، وزن كل قرط 3 غرامات تقريبًا.",
      he: "כסף סטרלינג, או כסף מצופה זהב (זהב 18 קראט על כסף סטרלינג). קוטר 28 מ״מ. חלולים, כ־3 גרם כל אחד.",
    },
    care: care.jewelry,
    prices: { price: money(340, 88, 76, 95), sale: money(272, 70, 61, 76) },
    variants: [
      {
        options: { metal: "gold_vermeil" },
        art: "earrings-hoops-gold",
        stock: 6,
      },
      {
        options: { metal: "silver_925" },
        art: "earrings-hoops-silver",
        stock: 3,
      },
    ],
    publishedDaysAgo: 75,
    hsCode: "711311",
    weightGrams: 6,
  },
  {
    sku: "LX-NK-001",
    slug: "octagon-pendant-necklace",
    category: "necklaces",
    title: {
      en: "Octagon pendant necklace",
      ar: "قلادة بدلاية مثمّنة",
      he: "שרשרת תליון מתומן",
    },
    subtitle: {
      en: "Gold vermeil, cubic zirconia",
      ar: "فضة مطلية بالذهب، زركون",
      he: "כסף מצופה זהב, זירקון",
    },
    description: {
      en: "An eight-sided pendant with one small stone at its center, on a fine cable chain.",
      ar: "دلاية بثمانية أضلاع يتوسطها حجر صغير، على سلسلة رفيعة.",
      he: "תליון בעל שמונה צלעות עם אבן קטנה במרכזו, על שרשרת עדינה.",
    },
    materials: {
      en: "Gold vermeil: 18k gold over sterling silver. Pendant 14 mm. Cubic zirconia. Choose a 40 or 45 cm chain.",
      ar: "فضة مطلية بالذهب: ذهب عيار 18 فوق فضة إسترليني. الدلاية 14 مم. حجر زركون. اختاري سلسلة بطول 40 أو 45 سم.",
      he: "כסף מצופה זהב: זהב 18 קראט על כסף סטרלינג. תליון 14 מ״מ. זירקון. אפשר לבחור שרשרת באורך 40 או 45 ס״מ.",
    },
    care: care.jewelry,
    prices: {
      price: money(680, 175, 150, 189),
      sale: money(544, 140, 120, 151),
    },
    variants: [
      {
        options: { metal: "gold_vermeil", chain_length: "cm_40" },
        art: "necklace-pendant-gold",
        stock: 4,
      },
      {
        options: { metal: "gold_vermeil", chain_length: "cm_45" },
        art: "necklace-pendant-gold",
        stock: 2,
      },
    ],
    facts: [["stone", "cubic_zirconia"]],
    publishedDaysAgo: 60,
    featured: true,
    hsCode: "711311",
    weightGrams: 5,
  },
  {
    sku: "LX-NK-002",
    slug: "pearl-strand-necklace",
    category: "necklaces",
    title: { en: "Pearl strand necklace", ar: "عقد لؤلؤ", he: "שרשרת פנינים" },
    subtitle: {
      en: "Freshwater pearls, gold vermeil clasp",
      ar: "لؤلؤ مياه عذبة، قفل من الفضة المطلية بالذهب",
      he: "פניני מים מתוקים, סוגר כסף מצופה זהב",
    },
    description: {
      en: "A single row of small round pearls, knotted between each one so they sit evenly.",
      ar: "صف واحد من اللآلئ الصغيرة المستديرة، معقودة بين كل لؤلؤة وأخرى لتستقر بانتظام.",
      he: "שורה אחת של פנינים עגולות וקטנות, עם קשר בין פנינה לפנינה כדי שיישבו באופן אחיד.",
    },
    materials: {
      en: "Freshwater pearls, 5 to 5.5 mm, on silk thread. Gold vermeil clasp. 45 cm.",
      ar: "لؤلؤ مياه عذبة بقطر 5 إلى 5.5 مم على خيط حرير. قفل من الفضة المطلية بالذهب. الطول 45 سم.",
      he: "פניני מים מתוקים, 5 עד 5.5 מ״מ, על חוט משי. סוגר כסף מצופה זהב. 45 ס״מ.",
    },
    care: care.pearl,
    prices: { price: money(890, 229, 196, 245) },
    variants: [
      {
        options: { metal: "gold_vermeil", chain_length: "cm_45" },
        art: "necklace-pearls-gold",
        stock: 5,
      },
    ],
    facts: [["stone", "pearl"]],
    publishedDaysAgo: 10,
    hsCode: "711620",
    weightGrams: 18,
  },
  {
    sku: "LX-BR-001",
    slug: "oval-bangle",
    category: "bracelets",
    title: { en: "Oval bangle", ar: "سوار بيضاوي", he: "צמיד קשיח אובלי" },
    subtitle: goldOrSilver,
    description: {
      en: "A smooth oval bangle that opens on a hidden hinge, so it slips on easily and sits close to the wrist.",
      ar: "سوار بيضاوي أملس يُفتح بمفصل مخفي، فيسهل ارتداؤه ويستقر قريبًا من المعصم.",
      he: "צמיד אובלי חלק שנפתח על ציר נסתר, כך שקל לענוד אותו והוא יושב קרוב לפרק היד.",
    },
    materials: {
      en: "Sterling silver, or gold vermeil (18k gold over sterling silver). 4 mm wide. Fits wrists up to 16 cm.",
      ar: "فضة إسترليني، أو فضة مطلية بالذهب (ذهب عيار 18 فوق فضة إسترليني). العرض 4 مم. يناسب المعصم حتى 16 سم.",
      he: "כסף סטרלינג, או כסף מצופה זהב (זהב 18 קראט על כסף סטרלינג). רוחב 4 מ״מ. מתאים לפרק יד עד 16 ס״מ.",
    },
    care: care.jewelry,
    prices: { price: money(560, 145, 124, 155) },
    variants: [
      {
        options: { metal: "gold_vermeil" },
        art: "bracelet-bangle-gold",
        stock: 4,
      },
      {
        options: { metal: "silver_925" },
        art: "bracelet-bangle-silver",
        stock: 3,
        prices: { price: money(480, 125, 106, 132) },
      },
    ],
    publishedDaysAgo: 45,
    hsCode: "711311",
    weightGrams: 14,
  },
  {
    sku: "LX-BR-002",
    slug: "fine-link-bracelet",
    category: "bracelets",
    title: {
      en: "Fine link bracelet",
      ar: "سوار بحلقات رفيعة",
      he: "צמיד חוליות עדין",
    },
    subtitle: { en: "14k gold", ar: "ذهب عيار 14", he: "זהב 14 קראט" },
    description: {
      en: "Small oval links in 14k gold, with a lobster clasp and a ring at 16 and 17 cm.",
      ar: "حلقات بيضاوية صغيرة من ذهب عيار 14، بقفل كمّاشة وحلقة عند 16 و17 سم.",
      he: "חוליות אובליות קטנות מזהב 14 קראט, עם סוגר לובסטר וטבעת ב־16 וב־17 ס״מ.",
    },
    materials: {
      en: "14k gold. Links 3 mm. Adjustable from 16 to 17 cm.",
      ar: "ذهب عيار 14. الحلقات 3 مم. قابل للتعديل من 16 إلى 17 سم.",
      he: "זהב 14 קראט. חוליות 3 מ״מ. מתכוונן מ־16 עד 17 ס״מ.",
    },
    care: care.jewelry,
    prices: { price: money(1250, 320, 275, 345) },
    variants: [
      { options: { metal: "gold_14k" }, art: "bracelet-chain-gold", stock: 0 },
    ],
    publishedDaysAgo: 150,
    hsCode: "711319",
    weightGrams: 4,
  },
  {
    sku: "LX-WT-001",
    slug: "petite-round-watch",
    category: "watches",
    title: {
      en: "Petite round watch",
      ar: "ساعة دائرية صغيرة",
      he: "שעון עגול קטן",
    },
    subtitle: {
      en: "Gold-tone steel, leather strap",
      ar: "ستانلس ستيل بلون ذهبي، سوار جلدي",
      he: "פלדה בגוון זהב, רצועת עור",
    },
    description: {
      en: "A 28 mm case with a plain ivory dial and slim hands: easy to read, quiet on the wrist.",
      ar: "علبة بقطر 28 مم بميناء عاجي بسيط وعقارب رفيعة: سهلة القراءة وهادئة على المعصم.",
      he: "קופסה בקוטר 28 מ״מ עם לוח שנהב נקי ומחוגים דקים: קל לקריאה ושקט על פרק היד.",
    },
    materials: {
      en: "316L stainless steel case with a gold-color finish. Quartz movement. Leather strap, 14 mm, with a steel buckle.",
      ar: "علبة من الستانلس ستيل 316L بلون ذهبي. حركة كوارتز. سوار جلدي بعرض 14 مم مع إبزيم من الستانلس ستيل.",
      he: "קופסת פלדת אל־חלד 316L בגימור זהוב. מנגנון קוורץ. רצועת עור ברוחב 14 מ״מ עם אבזם פלדה.",
    },
    care: care.watch,
    prices: { price: money(1150, 295, 255, 315) },
    variants: [
      {
        options: { metal: "stainless_steel", colour: "black" },
        art: "watch-black",
        stock: 6,
      },
      {
        options: { metal: "stainless_steel", colour: "cognac" },
        art: "watch-cognac",
        stock: 2,
      },
    ],
    publishedDaysAgo: 30,
    featured: true,
    hsCode: "910211",
    weightGrams: 32,
  },
  {
    sku: "LX-BG-001",
    slug: "mini-top-handle-bag",
    category: "bags",
    title: {
      en: "Mini top-handle bag",
      ar: "حقيبة يد صغيرة",
      he: "תיק ידית מיני",
    },
    subtitle: {
      en: "Smooth leather, gold-tone clasp",
      ar: "جلد ناعم، قفل بلون ذهبي",
      he: "עור חלק, סוגר בגוון זהב",
    },
    description: {
      en: "A structured bag with a flap and a turn-lock, big enough for a phone, cards and keys. Carry it by the handle or on the detachable strap.",
      ar: "حقيبة ذات هيكل ثابت بغطاء وقفل دوّار، تتسع لهاتف وبطاقات ومفاتيح. احمليها من المقبض أو بالحزام القابل للفصل.",
      he: "תיק מובנה עם דש וסוגר סיבובי, מספיק גדול לטלפון, כרטיסים ומפתחות. אפשר לשאת ביד או ברצועה הנתקת.",
    },
    materials: {
      en: "Smooth leather outside, cotton lining. Gold-tone brass hardware. 20 × 15 × 8 cm. Strap 110 to 120 cm.",
      ar: "جلد ناعم من الخارج وبطانة قطنية. إكسسوارات من النحاس بلون ذهبي. المقاس 20 × 15 × 8 سم. الحزام من 110 إلى 120 سم.",
      he: "עור חלק מבחוץ, בטנת כותנה. פרזול פליז בגוון זהב. 20 × 15 × 8 ס״מ. רצועה 110 עד 120 ס״מ.",
    },
    care: care.leather,
    prices: { price: money(1490, 385, 330, 410) },
    variants: [
      { options: { colour: "black" }, art: "bag-top-handle-black", stock: 3 },
      { options: { colour: "ivory" }, art: "bag-top-handle-ivory", stock: 4 },
      {
        options: { colour: "champagne" },
        art: "bag-top-handle-champagne",
        stock: 2,
      },
    ],
    publishedDaysAgo: 20,
    featured: true,
    hsCode: "420221",
    weightGrams: 480,
  },
  {
    sku: "LX-BG-002",
    slug: "evening-clutch",
    category: "bags",
    title: { en: "Evening clutch", ar: "حقيبة سهرة", he: "קלאץ׳ ערב" },
    subtitle: {
      en: "Leather, chain strap",
      ar: "جلد، حزام سلسلة",
      he: "עור, רצועת שרשרת",
    },
    description: {
      en: "A slim envelope clutch with a gold-tone bar on the flap and a chain you can tuck inside.",
      ar: "حقيبة سهرة رفيعة على شكل مغلّف، بشريط ذهبي على الغطاء وسلسلة يمكن إخفاؤها في الداخل.",
      he: "קלאץ׳ מעטפה דק עם פס בגוון זהב על הדש ושרשרת שאפשר להכניס פנימה.",
    },
    materials: {
      en: "Leather outside, satin lining. Gold-tone chain, 60 cm. 24 × 14 × 4 cm.",
      ar: "جلد من الخارج وبطانة من الساتان. سلسلة بلون ذهبي بطول 60 سم. المقاس 24 × 14 × 4 سم.",
      he: "עור מבחוץ, בטנת סאטן. שרשרת בגוון זהב, 60 ס״מ. 24 × 14 × 4 ס״מ.",
    },
    care: care.leather,
    prices: { price: money(990, 255, 219, 275) },
    variants: [
      { options: { colour: "black" }, art: "clutch-black", stock: 5 },
      { options: { colour: "champagne" }, art: "clutch-champagne", stock: 3 },
    ],
    publishedDaysAgo: 100,
    hsCode: "420221",
    weightGrams: 320,
  },
  {
    sku: "LX-HR-001",
    slug: "pearl-barrette",
    category: "hair",
    title: {
      en: "Pearl barrette",
      ar: "مشبك شعر باللؤلؤ",
      he: "סיכת שיער פנינים",
    },
    subtitle: {
      en: "Gold-plated brass, glass pearls",
      ar: "نحاس مطلي بالذهب، لؤلؤ زجاجي",
      he: "פליז בציפוי זהב, פניני זכוכית",
    },
    description: {
      en: "A row of nine pearls on a slim gold bar. Holds a half-up style or a low twist.",
      ar: "صف من تسع لآلئ على مشبك ذهبي رفيع. يثبّت تسريحة نصف مرفوعة أو لفّة منخفضة.",
      he: "שורה של תשע פנינים על סיכה זהובה דקה. מחזיקה חצי אסוף או פיתול נמוך.",
    },
    materials: {
      en: "Brass with gold plating. Glass pearls. 7 cm long, with a steel spring clip.",
      ar: "نحاس مطلي بالذهب. لؤلؤ زجاجي. الطول 7 سم، بمشبك زنبركي من الستانلس ستيل.",
      he: "פליז בציפוי זהב. פניני זכוכית. אורך 7 ס״מ, עם תפס קפיץ מפלדה.",
    },
    care: care.jewelry,
    prices: { price: money(190, 49, 42, 52) },
    variants: [
      {
        options: { metal: "gold_plated" },
        art: "barrette-pearl-gold",
        stock: 12,
      },
    ],
    publishedDaysAgo: 5,
    hsCode: "961519",
    weightGrams: 14,
  },
  {
    sku: "LX-AC-001",
    slug: "cat-eye-sunglasses",
    category: "accessories",
    title: {
      en: "Cat-eye sunglasses",
      ar: "نظارة شمسية بتصميم عين القطة",
      he: "משקפי שמש חתוליים",
    },
    subtitle: {
      en: "Acetate frame, tinted lenses",
      ar: "إطار أسيتات، عدسات ملوّنة",
      he: "מסגרת אצטט, עדשות כהות",
    },
    description: {
      en: "A softly lifted cat-eye shape that suits most faces, with gold-tone rivets at the hinges.",
      ar: "شكل عين القطة بارتفاع خفيف يناسب معظم الوجوه، مع مسامير ذهبية عند المفاصل.",
      he: "צורת חתול מורמת בעדינות שמתאימה לרוב הפנים, עם ניטים בגוון זהב בצירים.",
    },
    materials: {
      en: "Acetate frame. Tinted lenses; the lens category is printed on the inside of the arm. Comes with a case and cloth.",
      ar: "إطار من الأسيتات. عدسات ملوّنة، وفئة العدسة مطبوعة على الذراع من الداخل. مع علبة وقطعة قماش للتنظيف.",
      he: "מסגרת אצטט. עדשות כהות; קטגוריית העדשה מודפסת בצד הפנימי של הזרוע. מגיעים עם נרתיק ומטלית.",
    },
    care: care.sunglasses,
    prices: { price: money(450, 115, 99, 125) },
    variants: [
      { options: { colour: "black" }, art: "sunglasses-black", stock: 7 },
      { options: { colour: "cognac" }, art: "sunglasses-cognac", stock: 4 },
    ],
    publishedDaysAgo: 40,
    hsCode: "900410",
    weightGrams: 28,
  },
  {
    sku: "LX-AC-002",
    slug: "leather-card-holder",
    category: "accessories",
    title: {
      en: "Leather card holder",
      ar: "حافظة بطاقات جلدية",
      he: "מחזיק כרטיסים מעור",
    },
    subtitle: {
      en: "Smooth leather, four card slots",
      ar: "جلد ناعم، أربع فتحات للبطاقات",
      he: "עור חלק, ארבעה תאים לכרטיסים",
    },
    description: {
      en: "Four slots and a center pocket in a case thin enough for a small bag or a jacket pocket.",
      ar: "أربع فتحات وجيب في الوسط، في حافظة رفيعة تناسب حقيبة صغيرة أو جيب سترة.",
      he: "ארבעה תאים וכיס מרכזי, במחזיק דק מספיק לתיק קטן או לכיס ז׳קט.",
    },
    materials: {
      en: "Smooth leather with painted edges. 10 × 7 cm.",
      ar: "جلد ناعم بحواف مطلية. المقاس 10 × 7 سم.",
      he: "עור חלק עם שוליים צבועים. 10 × 7 ס״מ.",
    },
    care: care.leather,
    prices: { price: money(260, 67, 58, 72) },
    variants: [
      { options: { colour: "black" }, art: "card-holder-black", stock: 10 },
      { options: { colour: "ivory" }, art: "card-holder-ivory", stock: 6 },
      {
        options: { colour: "champagne" },
        art: "card-holder-champagne",
        stock: 0,
      },
    ],
    publishedDaysAgo: 80,
    hsCode: "420231",
    weightGrams: 40,
  },
  {
    sku: "LX-GS-001",
    slug: "pearl-gift-set",
    category: "gift_sets",
    title: {
      en: "Pearl gift set",
      ar: "طقم هدية اللؤلؤ",
      he: "מארז מתנה פנינים",
    },
    subtitle: {
      en: "Earrings and necklace, gift-boxed",
      ar: "أقراط وقلادة في علبة هدية",
      he: "עגילים ושרשרת באריזת מתנה",
    },
    description: {
      en: "The pearl drop earrings and a single-pearl pendant on a 42 cm chain, in our black gift box with a ribbon.",
      ar: "أقراط اللؤلؤ المتدلية ودلاية بلؤلؤة واحدة على سلسلة بطول 42 سم، في علبة الهدايا السوداء مع شريط.",
      he: "עגילי הפנינה הנופלים ותליון פנינה יחידה על שרשרת באורך 42 ס״מ, בקופסת המתנה השחורה שלנו עם סרט.",
    },
    materials: {
      en: "Gold vermeil: 18k gold over sterling silver. Freshwater pearls. Chain 42 cm.",
      ar: "فضة مطلية بالذهب: ذهب عيار 18 فوق فضة إسترليني. لؤلؤ مياه عذبة. السلسلة 42 سم.",
      he: "כסף מצופה זהב: זהב 18 קראט על כסף סטרלינג. פניני מים מתוקים. שרשרת 42 ס״מ.",
    },
    care: care.pearl,
    prices: { price: money(990, 255, 219, 275) },
    variants: [
      { options: { metal: "gold_vermeil" }, art: "gift-box", stock: 6 },
    ],
    facts: [["stone", "pearl"]],
    extraArt: ["earrings-pearl-gold"],
    publishedDaysAgo: 14,
    featured: true,
    hsCode: "711311",
    weightGrams: 160,
  },
];

export const demoCollections: Array<{
  code: string;
  slug: string;
  title: L;
  description: L;
  featured: boolean;
  products: string[];
}> = [
  {
    code: "pearl_edit",
    slug: "pearl-edit",
    title: { en: "The pearl edit", ar: "مختارات اللؤلؤ", he: "מבחר הפנינים" },
    description: {
      en: "Pearls for every day, from a single drop to a full strand.",
      ar: "لآلئ لكل يوم، من لؤلؤة متدلية واحدة إلى عقد كامل.",
      he: "פנינים לכל יום, מפנינה נופלת אחת ועד שרשרת שלמה.",
    },
    featured: true,
    products: ["LX-ER-001", "LX-NK-002", "LX-GS-001", "LX-HR-001"],
  },
  {
    code: "everyday_gold",
    slug: "everyday-gold",
    title: { en: "Everyday gold", ar: "ذهب كل يوم", he: "זהב של כל יום" },
    description: {
      en: "Pieces made to be worn together and rarely taken off.",
      ar: "قطع صُممت لتُرتدى معًا ونادرًا ما تُنزع.",
      he: "תכשיטים שנועדו לענידה יחד, וכמעט לא יורדים.",
    },
    featured: false,
    products: ["LX-RG-001", "LX-RG-002", "LX-ER-002", "LX-NK-001", "LX-BR-001"],
  },
];

const demoRelations: Array<[string, string[]]> = [
  ["LX-ER-001", ["LX-NK-002", "LX-GS-001", "LX-HR-001"]],
  ["LX-NK-002", ["LX-ER-001", "LX-GS-001"]],
  ["LX-RG-001", ["LX-RG-002", "LX-RG-003"]],
  ["LX-BG-001", ["LX-AC-002", "LX-BG-002"]],
];

export const demoCategoryDescriptions: Record<string, L> = {
  jewelry: {
    en: "Necklaces, earrings, rings and bracelets in gold, gold vermeil and sterling silver.",
    ar: "قلائد وأقراط وخواتم وأساور من الذهب والفضة المطلية بالذهب والفضة الإسترليني.",
    he: "שרשראות, עגילים, טבעות וצמידים מזהב, כסף מצופה זהב וכסף סטרלינג.",
  },
  necklaces: {
    en: "Pendants, pearls and fine chains, with the length of every piece.",
    ar: "دلايات ولآلئ وسلاسل رفيعة، مع ذكر الطول لكل قطعة.",
    he: "תליונים, פנינים ושרשראות עדינות, עם האורך של כל פריט.",
  },
  earrings: {
    en: "Hoops, drops and studs for every day and for evenings.",
    ar: "أقراط حلقية ومتدلية وصغيرة لكل يوم وللسهرات.",
    he: "חישוקים, עגילים נופלים וצמודים ליום־יום ולערב.",
  },
  rings: {
    en: "Solitaires, bands and stacking rings in EU sizes 50 to 56.",
    ar: "خواتم سوليتير وحلقات وخواتم تُرتدى معًا، بمقاسات أوروبية من 50 إلى 56.",
    he: "סוליטרים, טבעות פשוטות וטבעות לשילוב, במידות אירופיות 50 עד 56.",
  },
  bracelets: {
    en: "Bangles and chains, with the wrist size each one fits.",
    ar: "أساور صلبة وسلاسل، مع مقاس المعصم المناسب لكل منها.",
    he: "צמידים קשיחים ושרשראות, עם מידת פרק היד שמתאימה לכל אחד.",
  },
  watches: {
    en: "Small, quiet watches with leather straps.",
    ar: "ساعات صغيرة وهادئة بأساور جلدية.",
    he: "שעונים קטנים ושקטים עם רצועות עור.",
  },
  bags: {
    en: "Small leather bags for evenings and for the essentials.",
    ar: "حقائب جلدية صغيرة للسهرات وللأغراض الأساسية.",
    he: "תיקי עור קטנים לערב ולדברים החשובים.",
  },
  hair: {
    en: "Clips and barrettes that hold.",
    ar: "مشابك وإكسسوارات شعر تثبت جيدًا.",
    he: "סיכות ותפסנים שמחזיקים.",
  },
  accessories: {
    en: "Sunglasses, card holders and the small things you carry every day.",
    ar: "نظارات شمسية وحافظات بطاقات وأشياء صغيرة ترافقك كل يوم.",
    he: "משקפי שמש, מחזיקי כרטיסים והדברים הקטנים שאת לוקחת כל יום.",
  },
  gift_sets: {
    en: "Pieces paired and boxed, ready to give.",
    ar: "قطع منسقة في علبة، جاهزة للإهداء.",
    he: "פריטים מותאמים באריזה, מוכנים למתנה.",
  },
};

const DAY = 24 * 60 * 60 * 1000;
const locales = ["en", "ar", "he"] as const;
const drawingWord: L = { en: "Drawing", ar: "رسم توضيحي", he: "איור" };
const listJoin: L = { en: ", ", ar: "، ", he: ", " };

/** Adds the demo catalogue. Returns how many products were added. */
export async function seedDemoCatalog(
  db: Database,
  now = new Date(),
): Promise<number> {
  return db.transaction(async (tx) => {
    const [tag] = await tx
      .insert(s.tags)
      .values({ code: "demo", name: { en: "Demo", ar: "تجريبي", he: "הדגמה" } })
      .onConflictDoUpdate({ target: s.tags.code, set: { code: "demo" } })
      .returning({ id: s.tags.id });

    const categoryRows = await tx
      .select({ id: s.categories.id, code: s.categories.code })
      .from(s.categories);
    const categoryId = new Map(categoryRows.map((row) => [row.code, row.id]));

    const valueRows = await tx
      .select({
        id: s.attributeValues.id,
        code: s.attributeValues.code,
        name: s.attributeValues.name,
        attribute: s.attributes.code,
      })
      .from(s.attributeValues)
      .innerJoin(
        s.attributes,
        eq(s.attributes.id, s.attributeValues.attributeId),
      );
    const value = (attribute: string, code: string) => {
      const row = valueRows.find(
        (v) => v.attribute === attribute && v.code === code,
      );
      if (!row)
        throw new Error(
          `Attribute value ${attribute}.${code} is missing: run npm run db:seed first`,
        );
      return row;
    };

    let added = 0;
    const productIdBySku = new Map<string, string>();
    for (const [index, spec] of demoProducts.entries()) {
      const existing = await tx
        .select({ id: s.products.id })
        .from(s.products)
        .where(eq(s.products.sku, spec.sku));
      if (existing[0]) {
        productIdBySku.set(spec.sku, existing[0].id);
        continue;
      }
      const category = categoryId.get(spec.category);
      if (!category)
        throw new Error(
          `Category ${spec.category} is missing: run npm run db:seed first`,
        );

      const [product] = await tx
        .insert(s.products)
        .values({
          sku: spec.sku,
          status: "active",
          isFeatured: spec.featured ?? false,
          hsCode: spec.hsCode,
          weightGrams: spec.weightGrams,
          publishedAt: new Date(now.getTime() - spec.publishedDaysAgo * DAY),
        })
        .returning({ id: s.products.id });
      if (!product) throw new Error(`Product ${spec.sku} was not created`);
      productIdBySku.set(spec.sku, product.id);
      added++;

      await tx.insert(s.productTranslations).values(
        locales.map((locale) => ({
          productId: product.id,
          locale,
          title: spec.title[locale] ?? spec.title.en,
          slug: spec.slug,
          subtitle: spec.subtitle[locale] ?? spec.subtitle.en,
          description: spec.description[locale] ?? spec.description.en,
          materialsText: spec.materials[locale] ?? spec.materials.en,
          careText: spec.care[locale] ?? spec.care.en,
        })),
      );
      await tx.insert(s.productCategories).values({
        productId: product.id,
        categoryId: category,
        isPrimary: true,
        sort: index,
      });
      await tx
        .insert(s.productTags)
        .values({ productId: product.id, tagId: tag!.id });
      for (const [attribute, code] of spec.facts ?? []) {
        await tx.insert(s.productAttributeValues).values({
          productId: product.id,
          attributeValueId: value(attribute, code).id,
        });
      }

      const firstVariantForArt = new Map<
        string,
        { id: string; options: Record<string, string> }
      >();
      for (const [sort, variantSpec] of spec.variants.entries()) {
        const suffix = Object.values(variantSpec.options)
          .map((code) =>
            code
              .replace(/^(eu_|cm_)/, "")
              .replace(/_/g, "")
              .slice(0, 6)
              .toUpperCase(),
          )
          .join("-");
        const [variant] = await tx
          .insert(s.productVariants)
          .values({
            productId: product.id,
            sku: `${spec.sku}-${suffix}`,
            isDefault: sort === 0,
            sort,
            weightGrams: spec.weightGrams,
          })
          .returning({ id: s.productVariants.id });
        if (!variant) throw new Error(`Variant of ${spec.sku} was not created`);
        for (const [attribute, code] of Object.entries(variantSpec.options)) {
          await tx.insert(s.variantAttributeValues).values({
            variantId: variant.id,
            attributeValueId: value(attribute, code).id,
          });
        }
        const prices = variantSpec.prices ?? spec.prices;
        await tx.insert(s.variantPrices).values(
          (Object.keys(prices.price) as Array<keyof Money>).map((currency) => ({
            variantId: variant.id,
            currencyCode: currency,
            priceMinor: prices.price[currency] * 100,
            salePriceMinor: prices.sale ? prices.sale[currency] * 100 : null,
          })),
        );
        await tx
          .insert(s.inventory)
          .values({ variantId: variant.id, onHand: variantSpec.stock });
        if (variantSpec.stock > 0) {
          await tx.insert(s.inventoryMovements).values({
            variantId: variant.id,
            onHandDelta: variantSpec.stock,
            reason: "receive",
            note: "Demo catalogue",
          });
        }
        if (!firstVariantForArt.has(variantSpec.art))
          firstVariantForArt.set(variantSpec.art, {
            id: variant.id,
            options: variantSpec.options,
          });
      }

      let sort = 0;
      const pictures: Array<{
        art: string;
        variant?: { id: string; options: Record<string, string> };
      }> = [
        ...[...firstVariantForArt.entries()].map(([art, variant]) => ({
          art,
          variant,
        })),
        ...(spec.extraArt ?? []).map((art) => ({ art })),
      ];
      for (const { art, variant } of pictures) {
        // Variant-specific pictures only when the product comes in more than one look.
        const linkedVariant =
          firstVariantForArt.size > 1 ? variant?.id : undefined;
        const look = variant
          ? Object.entries(variant.options)
              .filter(
                ([attribute]) =>
                  attribute === "metal" || attribute === "colour",
              )
              .map(([attribute, code]) => value(attribute, code).name)
          : [];
        const alt = (detail: boolean): Partial<L> =>
          Object.fromEntries(
            locales.map((locale) => {
              const words = [
                spec.title[locale] ?? spec.title.en,
                ...look.map((name) => name[locale] ?? name.en),
              ];
              const suffix = detail
                ? { en: " (close-up)", ar: " (عن قرب)", he: " (תקריב)" }[locale]
                : "";
              return [
                locale,
                `${drawingWord[locale]}: ${words.join(listJoin[locale])}${suffix}`,
              ];
            }),
          );
        await tx.insert(s.productImages).values([
          {
            productId: product.id,
            variantId: linkedVariant,
            storageKey: `/demo/${art}.svg`,
            width: 800,
            height: 1000,
            alt: alt(false),
            sort: sort++,
          },
          {
            productId: product.id,
            variantId: linkedVariant,
            storageKey: `/demo/${art}-detail.svg`,
            width: 800,
            height: 1000,
            alt: alt(true),
            sort: sort++,
          },
        ]);
      }
    }

    for (const [sku, related] of demoRelations) {
      const productId = productIdBySku.get(sku);
      if (!productId) continue;
      await tx
        .insert(s.productRelations)
        .values(
          related
            .map((relatedSku, sort) => ({
              productId,
              relatedProductId: productIdBySku.get(relatedSku)!,
              kind: "complete_the_look" as const,
              sort,
            }))
            .filter((row) => row.relatedProductId),
        )
        .onConflictDoNothing();
    }

    for (const [sort, collection] of demoCollections.entries()) {
      const [row] = await tx
        .insert(s.collections)
        .values({
          code: collection.code,
          isActive: true,
          isFeatured: collection.featured,
          sort,
        })
        .onConflictDoNothing()
        .returning({ id: s.collections.id });
      if (!row) continue;
      await tx.insert(s.collectionTranslations).values(
        locales.map((locale) => ({
          collectionId: row.id,
          locale,
          title: collection.title[locale] ?? collection.title.en,
          slug: collection.slug,
          description:
            collection.description[locale] ?? collection.description.en,
        })),
      );
      await tx.insert(s.collectionProducts).values(
        collection.products
          .map((sku, position) => ({
            collectionId: row.id,
            productId: productIdBySku.get(sku)!,
            sort: position,
          }))
          .filter((item) => item.productId),
      );
    }

    // Category descriptions only where the owner has not written one.
    for (const [code, description] of Object.entries(
      demoCategoryDescriptions,
    )) {
      const id = categoryId.get(code);
      if (!id) continue;
      for (const locale of locales) {
        await tx
          .update(s.categoryTranslations)
          .set({ description: description[locale] ?? description.en })
          .where(
            and(
              eq(s.categoryTranslations.categoryId, id),
              eq(s.categoryTranslations.locale, locale),
              isNull(s.categoryTranslations.description),
            ),
          );
      }
    }

    return added;
  });
}

/** Whether demo products exist (the storefront then says so in a local preview). */
export async function demoProductCount(db: Database): Promise<number> {
  const rows = await db
    .select({ productId: s.productTags.productId })
    .from(s.productTags)
    .innerJoin(s.tags, eq(s.tags.id, s.productTags.tagId))
    .where(inArray(s.tags.code, ["demo"]));
  return rows.length;
}
