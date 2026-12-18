/*
 * The words of the error page (app/[locale]/error.tsx). They live apart from the dictionaries because
 * that page runs in the browser on every page: importing the dictionaries there would send the
 * whole store's wording, in three languages, to every visitor. The dictionaries use this too.
 */
export const errorText = {
  en: {
    title: "Something went wrong on our side",
    body: "Nothing was charged and nothing was lost. Try again in a moment.",
    retry: "Try again",
    reference: "Reference: {code}",
  },
  ar: {
    title: "حدث خطأ من جهتنا",
    body: "لم يُخصم أي مبلغ ولم يضع شيء. حاولي مرة أخرى بعد لحظات.",
    retry: "حاولي مرة أخرى",
    reference: "رقم المرجع: {code}",
  },
  he: {
    title: "משהו השתבש אצלנו",
    body: "לא בוצע חיוב ושום דבר לא אבד. נסי שוב בעוד רגע.",
    retry: "ניסיון נוסף",
    reference: "מספר אסמכתה: {code}",
  },
} as const;
