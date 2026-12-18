import { and, eq, sql } from "drizzle-orm";
import { permissionList, systemRoles } from "../../lib/auth/permissions";
import { countryCodes, euMemberStates } from "../../lib/geo/countries";
import {
  marketDefaults,
  marketForCountry,
  type MarketCode,
} from "../../lib/geo/markets";
import { baseCurrency, currencyCodes } from "../../lib/money/currencies";
import { providerCapabilities } from "../../lib/payments/capabilities";
import { environments, type LocalizedText } from "../schema/_shared";
import type { Database } from "../connect";
import * as s from "../schema";

/*
 * Reference data every installation needs: currencies, markets, countries, staff roles, the
 * category tree, product attributes and the provider/carrier switchboard (all switched off).
 * Safe to run again: it only adds what is missing and never overwrites what staff changed.
 * It adds no products, prices, tax rates or shipping prices: those are the owner's facts.
 */

const marketNames: Record<MarketCode, LocalizedText> = {
  IL: { en: "Israel", ar: "إسرائيل", he: "ישראל" },
  EU: { en: "European Union", ar: "الاتحاد الأوروبي", he: "האיחוד האירופי" },
  UK: { en: "United Kingdom", ar: "المملكة المتحدة", he: "הממלכה המאוחדת" },
  INTL: { en: "International", ar: "دولي", he: "בינלאומי" },
};

type CategorySeed = {
  code: string;
  slug: string;
  name: LocalizedText;
  children?: CategorySeed[];
};

export const categoryTree: CategorySeed[] = [
  {
    code: "jewelry",
    slug: "jewelry",
    name: { en: "Jewelry", ar: "مجوهرات", he: "תכשיטים" },
    children: [
      {
        code: "necklaces",
        slug: "necklaces",
        name: { en: "Necklaces", ar: "قلائد", he: "שרשראות" },
      },
      {
        code: "earrings",
        slug: "earrings",
        name: { en: "Earrings", ar: "أقراط", he: "עגילים" },
      },
      {
        code: "rings",
        slug: "rings",
        name: { en: "Rings", ar: "خواتم", he: "טבעות" },
      },
      {
        code: "bracelets",
        slug: "bracelets",
        name: { en: "Bracelets", ar: "أساور", he: "צמידים" },
      },
    ],
  },
  {
    code: "watches",
    slug: "watches",
    name: { en: "Watches", ar: "ساعات", he: "שעונים" },
  },
  {
    code: "bags",
    slug: "bags",
    name: { en: "Bags", ar: "حقائب", he: "תיקים" },
  },
  {
    code: "hair",
    slug: "hair-accessories",
    name: { en: "Hair accessories", ar: "إكسسوارات الشعر", he: "אביזרי שיער" },
  },
  {
    code: "accessories",
    slug: "fashion-accessories",
    name: {
      en: "Fashion accessories",
      ar: "إكسسوارات الأزياء",
      he: "אביזרי אופנה",
    },
  },
  {
    code: "gift_sets",
    slug: "gift-sets",
    name: { en: "Gift sets", ar: "أطقم الهدايا", he: "מארזי מתנה" },
  },
];

type AttributeSeed = {
  code: string;
  kind: (typeof s.attributeKinds)[number];
  name: LocalizedText;
  isVariantOption: boolean;
  values: Array<{
    code: string;
    name: LocalizedText;
    swatchHex?: string;
    hallmark?: string;
  }>;
};

export const attributeSeeds: AttributeSeed[] = [
  {
    code: "metal",
    kind: "metal",
    name: { en: "Metal", ar: "المعدن", he: "מתכת" },
    isVariantOption: true,
    values: [
      {
        code: "gold_18k",
        name: { en: "18k gold", ar: "ذهب عيار 18", he: "זהב 18 קראט" },
        swatchHex: "#D4AF6A",
        hallmark: "18K",
      },
      {
        code: "gold_14k",
        name: { en: "14k gold", ar: "ذهب عيار 14", he: "זהב 14 קראט" },
        swatchHex: "#D9BC85",
        hallmark: "14K",
      },
      {
        code: "silver_925",
        name: { en: "Sterling silver", ar: "فضة إسترليني", he: "כסף סטרלינג" },
        swatchHex: "#C9CACB",
        hallmark: "925",
      },
      {
        code: "gold_vermeil",
        name: {
          en: "Gold vermeil",
          ar: "فضة مطلية بالذهب",
          he: "כסף מצופה זהב",
        },
        swatchHex: "#D8B878",
        hallmark: "925",
      },
      {
        code: "gold_plated",
        name: { en: "Gold plated", ar: "مطلي بالذهب", he: "ציפוי זהב" },
        swatchHex: "#DCC08A",
      },
      {
        code: "stainless_steel",
        name: { en: "Stainless steel", ar: "ستانلس ستيل", he: "פלדת אל־חלד" },
        swatchHex: "#B5B6B8",
        hallmark: "316L",
      },
    ],
  },
  {
    code: "colour",
    kind: "color",
    name: { en: "Colour", ar: "اللون", he: "צבע" },
    isVariantOption: true,
    values: [
      {
        code: "gold",
        name: { en: "Gold", ar: "ذهبي", he: "זהב" },
        swatchHex: "#CBA962",
      },
      {
        code: "silver",
        name: { en: "Silver", ar: "فضي", he: "כסף" },
        swatchHex: "#C4C6C8",
      },
      {
        code: "rose_gold",
        name: { en: "Rose gold", ar: "ذهبي وردي", he: "זהב ורוד" },
        swatchHex: "#D4A393",
      },
      {
        code: "black",
        name: { en: "Black", ar: "أسود", he: "שחור" },
        swatchHex: "#1C1A17",
      },
      {
        code: "ivory",
        name: { en: "Ivory", ar: "عاجي", he: "שנהב" },
        swatchHex: "#F3ECDD",
      },
      {
        code: "champagne",
        name: { en: "Champagne", ar: "شمبانيا", he: "שמפניה" },
        swatchHex: "#E3CFA4",
      },
      {
        code: "beige",
        name: { en: "Beige", ar: "بيج", he: "בז׳" },
        swatchHex: "#D9C7AE",
      },
      {
        code: "cognac",
        name: { en: "Cognac", ar: "كونياك", he: "קוניאק" },
        swatchHex: "#8A5A35",
      },
    ],
  },
  {
    code: "stone",
    kind: "stone",
    name: { en: "Stone", ar: "الحجر", he: "אבן" },
    isVariantOption: false,
    values: [
      { code: "pearl", name: { en: "Pearl", ar: "لؤلؤ", he: "פנינה" } },
      { code: "diamond", name: { en: "Diamond", ar: "ألماس", he: "יהלום" } },
      {
        code: "cubic_zirconia",
        name: { en: "Cubic zirconia", ar: "زركون", he: "זירקון" },
      },
      { code: "crystal", name: { en: "Crystal", ar: "كريستال", he: "קריסטל" } },
      { code: "emerald", name: { en: "Emerald", ar: "زمرد", he: "אזמרגד" } },
      {
        code: "sapphire",
        name: { en: "Sapphire", ar: "ياقوت أزرق", he: "ספיר" },
      },
      {
        code: "mother_of_pearl",
        name: { en: "Mother of pearl", ar: "صدف", he: "אם הפנינה" },
      },
    ],
  },
  {
    code: "ring_size",
    kind: "size",
    name: { en: "Ring size", ar: "مقاس الخاتم", he: "מידת טבעת" },
    isVariantOption: true,
    values: ["48", "50", "52", "54", "56", "58"].map((size) => ({
      code: `eu_${size}`,
      name: { en: size, ar: size, he: size },
    })),
  },
  {
    code: "chain_length",
    kind: "length",
    name: { en: "Chain length", ar: "طول السلسلة", he: "אורך שרשרת" },
    isVariantOption: true,
    values: ["40", "45", "50"].map((cm) => ({
      code: `cm_${cm}`,
      name: { en: `${cm} cm`, ar: `${cm} سم`, he: `${cm} ס״מ` },
    })),
  },
];

const providerNames: Record<
  (typeof s.paymentProviderCodes)[number],
  LocalizedText
> = {
  payplus: { en: "PayPlus" },
  tranzila: { en: "Tranzila" },
  cardcom: { en: "Cardcom" },
  grow: { en: "Grow" },
  paypal: { en: "PayPal" },
  stripe: { en: "Stripe" },
};

const carrierNames: Record<(typeof s.carrierCodes)[number], LocalizedText> = {
  hfd: { en: "HFD" },
  israel_post: { en: "Israel Post", ar: "بريد إسرائيل", he: "דואר ישראל" },
  dhl_express: { en: "DHL Express" },
  ups: { en: "UPS" },
  fedex: { en: "FedEx" },
};

export async function seedReferenceData(db: Database): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .insert(s.currencies)
      .values(
        currencyCodes.map((code, index) => ({
          code,
          isActive: true,
          isBase: code === baseCurrency,
          sort: index,
        })),
      )
      .onConflictDoNothing();

    await tx
      .insert(s.markets)
      .values(
        (Object.keys(marketDefaults) as MarketCode[]).map((code, index) => ({
          code,
          name: marketNames[code],
          defaultCurrency: marketDefaults[code].currency,
          defaultLocale: marketDefaults[code].locale,
          pricesIncludeTax: true,
          isActive: true,
          sort: index,
        })),
      )
      .onConflictDoNothing();

    await tx
      .insert(s.countries)
      .values(
        countryCodes.map((code) => ({
          code,
          marketCode: marketForCountry(code),
          isEuMember: euMemberStates.includes(code),
          isShippingEnabled: false,
        })),
      )
      .onConflictDoNothing();

    await tx
      .insert(s.permissions)
      .values(
        permissionList.map((p) => ({
          code: p.code,
          area: p.area,
          description: p.description,
        })),
      )
      .onConflictDoUpdate({
        target: s.permissions.code,
        set: {
          area: sql`excluded.area`,
          description: sql`excluded.description`,
        },
      });

    for (const role of systemRoles) {
      await tx
        .insert(s.roles)
        .values({
          code: role.code,
          name: role.name,
          description: role.description,
          isSystem: true,
        })
        .onConflictDoNothing();
      const [row] = await tx
        .select({ id: s.roles.id })
        .from(s.roles)
        .where(eq(s.roles.code, role.code));
      if (!row) throw new Error(`Role ${role.code} missing after insert`);
      // A new install gets the default bundle; later edits by the owner are kept.
      const existing = await tx
        .select()
        .from(s.rolePermissions)
        .where(eq(s.rolePermissions.roleId, row.id))
        .limit(1);
      if (existing.length === 0) {
        await tx.insert(s.rolePermissions).values(
          role.permissions.map((code) => ({
            roleId: row.id,
            permissionCode: code,
          })),
        );
      }
    }

    await insertCategories(tx, categoryTree, null);

    for (const [index, attribute] of attributeSeeds.entries()) {
      await tx
        .insert(s.attributes)
        .values({
          code: attribute.code,
          kind: attribute.kind,
          name: attribute.name,
          isVariantOption: attribute.isVariantOption,
          sort: index,
        })
        .onConflictDoNothing();
      const [row] = await tx
        .select({ id: s.attributes.id })
        .from(s.attributes)
        .where(eq(s.attributes.code, attribute.code));
      if (!row)
        throw new Error(`Attribute ${attribute.code} missing after insert`);
      await tx
        .insert(s.attributeValues)
        .values(
          attribute.values.map((value, sort) => ({
            attributeId: row.id,
            sort,
            ...value,
          })),
        )
        .onConflictDoNothing();
    }

    for (const environment of environments) {
      await tx
        .insert(s.paymentProviders)
        .values(
          s.paymentProviderCodes.map((code, sort) => ({
            code,
            environment,
            displayName: providerNames[code],
            supportedCurrencies: [
              ...providerCapabilities[code].defaultCurrencies,
            ],
            supportedMethods: [...providerCapabilities[code].defaultMethods],
            sort,
          })),
        )
        .onConflictDoNothing();
      // Rows made before currencies were set get the defaults once; an owner's choice is kept.
      for (const code of s.paymentProviderCodes) {
        await tx
          .update(s.paymentProviders)
          .set({
            supportedCurrencies: [
              ...providerCapabilities[code].defaultCurrencies,
            ],
            supportedMethods: [...providerCapabilities[code].defaultMethods],
          })
          .where(
            and(
              eq(s.paymentProviders.code, code),
              eq(s.paymentProviders.environment, environment),
              sql`${s.paymentProviders.supportedCurrencies} = '[]'::jsonb`,
            ),
          );
      }
      await tx
        .insert(s.shippingCarriers)
        .values(
          s.carrierCodes.map((code) => ({
            code,
            environment,
            displayName: carrierNames[code],
          })),
        )
        .onConflictDoNothing();
    }

    await tx
      .insert(s.systemSettings)
      .values([
        { key: "brand", value: { name: "LUXÉRA" } },
        { key: "store.base_currency", value: baseCurrency },
      ])
      .onConflictDoNothing();
  });
}

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

async function insertCategories(
  tx: Tx,
  nodes: CategorySeed[],
  parentId: string | null,
): Promise<void> {
  for (const [sort, node] of nodes.entries()) {
    await tx
      .insert(s.categories)
      .values({ code: node.code, parentId, sort })
      .onConflictDoNothing();
    const [row] = await tx
      .select({ id: s.categories.id })
      .from(s.categories)
      .where(eq(s.categories.code, node.code));
    if (!row) throw new Error(`Category ${node.code} missing after insert`);
    await tx
      .insert(s.categoryTranslations)
      .values(
        (Object.entries(node.name) as Array<[keyof LocalizedText, string]>).map(
          ([locale, name]) => ({
            categoryId: row.id,
            locale,
            name,
            slug: node.slug,
          }),
        ),
      )
      .onConflictDoNothing();
    if (node.children) await insertCategories(tx, node.children, row.id);
  }
}
