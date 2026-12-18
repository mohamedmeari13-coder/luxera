import { intlLocale, isLocale, type Locale } from "@/i18n/config";

/*
 * Words for the papers that go to the customer (order summary, packing slip), in the order's own
 * language. The summary is not a tax invoice: Israeli tax invoices come from approved invoicing
 * software with an allocation number, which phase G connects; until then the paper says so.
 */

const words = {
  en: {
    summary: "Order summary",
    slip: "Packing slip",
    notTax: "This is not a tax invoice.",
    order: "Order",
    placed: "Placed",
    paid: "Paid",
    from: "From",
    billTo: "Bill to",
    shipTo: "Deliver to",
    piece: "Piece",
    qty: "Qty",
    price: "Price",
    total: "Total",
    subtotal: "Pieces",
    discount: "Discount",
    delivery: "Delivery",
    tax: "Tax",
    taxIncluded: "Includes tax of",
    duties: "Duties",
    grandTotal: "Total",
    paidWith: "Paid with",
    refunded: "Refunded",
    giftMessage: "Gift message",
    packed: "Packed",
    pieces: "Pieces in this order",
    thanks: "Thank you for your order.",
    contact: "Questions about your order:",
  },
  ar: {
    summary: "ملخص الطلب",
    slip: "قائمة محتويات الطرد",
    notTax: "هذه ليست فاتورة ضريبية.",
    order: "الطلب",
    placed: "تاريخ الطلب",
    paid: "تاريخ الدفع",
    from: "من",
    billTo: "عنوان الفاتورة",
    shipTo: "التوصيل إلى",
    piece: "القطعة",
    qty: "الكمية",
    price: "السعر",
    total: "المجموع",
    subtotal: "القطع",
    discount: "الخصم",
    delivery: "التوصيل",
    tax: "الضريبة",
    taxIncluded: "يشمل ضريبة بقيمة",
    duties: "الرسوم الجمركية",
    grandTotal: "الإجمالي",
    paidWith: "طريقة الدفع",
    refunded: "المبلغ المُعاد",
    giftMessage: "رسالة الهدية",
    packed: "تم التغليف",
    pieces: "عدد القطع في الطلب",
    thanks: "شكرًا لطلبك.",
    contact: "لأي سؤال عن طلبك:",
  },
  he: {
    summary: "סיכום הזמנה",
    slip: "רשימת תכולת החבילה",
    notTax: "מסמך זה אינו חשבונית מס.",
    order: "הזמנה",
    placed: "תאריך ההזמנה",
    paid: "תאריך התשלום",
    from: "מאת",
    billTo: "כתובת לחיוב",
    shipTo: "משלוח אל",
    piece: "פריט",
    qty: "כמות",
    price: "מחיר",
    total: "סה״כ",
    subtotal: "פריטים",
    discount: "הנחה",
    delivery: "משלוח",
    tax: "מס",
    taxIncluded: "כולל מס בסך",
    duties: "מכס",
    grandTotal: "סה״כ לתשלום",
    paidWith: "אמצעי תשלום",
    refunded: "הוחזר",
    giftMessage: "ברכה למתנה",
    packed: "נארז",
    pieces: "מספר הפריטים בהזמנה",
    thanks: "תודה על הזמנתך.",
    contact: "לשאלות על ההזמנה:",
  },
} satisfies Record<Locale, Record<string, string>>;

export type PaperWords = (typeof words)["en"];

export function paperWords(locale: string): { locale: Locale; t: PaperWords } {
  const chosen: Locale = isLocale(locale) ? locale : "en";
  return { locale: chosen, t: words[chosen] };
}

export function paperDate(locale: Locale, at: Date): string {
  return new Intl.DateTimeFormat(intlLocale[locale], {
    dateStyle: "long",
    timeZone: "Asia/Jerusalem",
  }).format(at);
}

export function paperCountry(locale: Locale, code: string): string {
  try {
    return (
      new Intl.DisplayNames(intlLocale[locale], { type: "region" }).of(code) ??
      code
    );
  } catch {
    return code;
  }
}
