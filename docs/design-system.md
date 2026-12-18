# LUXÉRA design system

The living version of this document is the brand guide page: run the site and open
`/en/brand` (or `/ar/brand`, `/he/brand` to see every component right-to-left). It is hidden on a
deployed site unless `BRAND_GUIDE_PUBLIC=true`.

## The idea

LUXÉRA sells jewellery and accessories that are worn close to the skin, and the design borrows from the
world of fine jewellery rather than from fashion e-commerce templates: the **hallmark** stamped inside a
ring, the **facet** of a cut stone, the warm light of **gold foil** on a gift box. Everything else stays
quiet so the pieces are the colour on the page.

One element is allowed to be bold: the gold-foil wordmark, with one slow light sweep when the home page
opens. The rest of the interface is pearl, sand and onyx, thin lines and generous space.

## Logo

- **Wordmark**: LUXÉRA in Bellefair capitals, widely tracked. The accent on the É is drawn as a small
  faceted gem, not a typed accent, and is the brand's signature. Always written in Latin letters, left to
  right, on Arabic and Hebrew pages too (the brand name is not translated).
- **Monogram**: a Didone L under a facet inside an octagon. Used where the wordmark does not fit: browser
  tab, app icon, social avatar, packaging seal, footer.
- **Tones**: foil (on pearl or ivory, large sizes only), onyx (everything else), pearl (on onyx or
  photography).
- **Clear space**: at least the height of the É on every side. Minimum width 96px for the wordmark,
  16px for the monogram.
- **Do not**: recolour outside the three tones, add shadows or outlines, set the name in another face,
  stretch it, or put the foil version on a busy photograph.
- Screen readers hear "LUXÉRA" once; the drawn version is hidden from them.

## Colour

| Name            | Hex       | Use                                            | Contrast on pearl |
| --------------- | --------- | ---------------------------------------------- | ----------------- |
| Pearl           | `#F7F3EB` | Page background                                |                   |
| Ivory           | `#FBF8F2` | Raised surfaces: cards, menus, fields          |                   |
| Sand            | `#E9DDC9` | Image backgrounds, quiet panels                |                   |
| Sand deep       | `#D9C7AA` | Pressed and hover states on sand               |                   |
| Champagne       | `#C8A96E` | Hairlines, swatches, the foil. **Never text**  | 2:1               |
| Champagne light | `#E8D6AE` | Selection, highlights                          |                   |
| Gold ink        | `#7F5E2A` | Gold-coloured text and the keyboard focus ring | 5.4:1             |
| Onyx            | `#16130F` | Text, solid buttons                            | 17:1              |
| Onyx soft       | `#2B261F` | Hover on solid buttons                         |                   |
| Taupe           | `#6A6155` | Secondary text, hints                          | 5.5:1             |
| Stroke          | `#8A8072` | Field borders, icons in controls               | 3.5:1             |
| Line            | `#DCD1BF` | Dividers that carry no meaning                 |                   |

**Status colours are gemstones**, each with a pale wash for backgrounds:
Garnet `#9A2A38` (errors), Emerald `#2D6A4F` (success), Topaz `#8A5A0E` (attention), Sapphire `#2B4A7B`
(information). Status is never shown by colour alone: every notice has an icon and words.

All text meets WCAG 2.2 AA (4.5:1); field borders and icons meet 3:1.

## Typography

Each script has its own faces, chosen automatically by the language of the element, so an English
sentence inside an Arabic page is set in the English faces.

| Script | Display (headings, prices, wordmark) | Text (everything else) |
| ------ | ------------------------------------ | ---------------------- |
| Latin  | Bellefair                            | Jost                   |
| Hebrew | Bellefair (it has Hebrew letters)    | Assistant              |
| Arabic | Markazi Text                         | Readex Pro             |

- Scale: a perfect fourth from a 16px body: 11, 12, 14, **16**, 19, 22, 28, 38, 50, 68px.
- Body line height 1.6 (1.8 for Arabic, which needs room for its marks); headings 1.12 (1.35 in Arabic).
- Line length at most about 70 characters.
- Small labels may be tracked (letter-spaced) in Latin and Hebrew. **Arabic is never letter-spaced**:
  it breaks the joins between letters.
- No all-capitals labels except the wordmark.

## Hallmarks

The octagonal **hallmark** cartouche shows a purity fact as a jeweller would stamp it: `925`, `18K`,
`14K`, `316L`. It appears on product cards and pages only when the fact is true for that product (stored
on the attribute value), never as decoration.

## Layout and direction

- One layout for both directions: spacing and alignment use logical properties (start/end, not
  left/right). Arrows and the return icon mirror in Arabic and Hebrew; the bag, heart, search and other
  icons do not.
- Page width up to 1440px with a fluid gutter. Product grids: 2 columns on phones, 3 on tablets, 4 on
  desktops.
- Controls have a 2px radius: precise, not soft. Buttons are 48px tall (56px large); the 36px small size
  is for dense desktop toolbars only, never for the main action on a phone.

## Components

All in `src/components`, all shown on the brand guide.

- **Button**: solid (onyx, the main action on a screen), outline, quiet (text), foil (reserved for the
  single payment button: "Pay ₪1,240"). Shows a busy state while working and is disabled meanwhile, so it
  cannot be pressed twice.
- **Fields**: text, select, checkbox. Visible label always above; hint and error linked to the field for
  screen readers; optional fields are marked "optional" instead of required ones with an asterisk.
- **Notice**: success, attention, information, error, in the gemstone colours, announced to screen
  readers.
- **Price**: the amount in the visitor's currency; a sale shows the old price struck through and is read
  aloud as "Was …, now …".
- **Badge**: New, Sale, Low stock, Sold out.
- **Rating**: stars with the number written out for screen readers.
- **Breadcrumbs**, **Accordion** (details, materials, care), **Swatches** (metal and colour as real
  radio buttons), **Product card** (4:5 image on sand, wishlist heart, hallmark, price, low-stock line).
- **Icons**: one 1.5px-stroke set drawn for the brand, 20 icons, in `ui/Icon.tsx`.

Catalogue pieces (phase B):

- **Header**: search at the start, wordmark centred, language and currency at the end; on large screens
  the categories sit in a bar under it, the current one underlined in gold. On phones a menu button opens
  the categories with their sub-categories; it closes on Escape, on a tap outside and on any link.
- **Listing**: title and description, sub-category chips, filters in a side column (behind a "Filter"
  button on phones), sort at the top of the results, three cards across, "Previous / Page 2 of 3 / Next".
  Empty states say what happened and offer one way on ("Clear filters" or "Back to all pieces").
- **Product page**: pictures on the left (start side), with thumbnails; title, price with its hallmark,
  options, stock line in the stone colours, then description and the Materials / Care / Details rows.
  Sold-out sizes stay choosable but are struck through and read as "sold out".
- **Home**: the foil wordmark, then category tiles, New in, the featured collection on onyx, and what
  the purity stamps mean.

Account, bag and checkout (phase C):

- **Header**: an account icon and a bag icon with the number of pieces. On phones the language and
  currency move into the menu, as a row of the three languages and the currency picker.
- **Forms**: one column, the label above each field, errors under the field and the first wrong field
  focused. What was typed stays after an error (passwords excepted). A password field has a "Show
  password" text button. Email and phone are written left to right even on Arabic and Hebrew pages.
- **Add to bag**: one solid button under the options, only when the chosen option is in stock and
  priced; afterwards a notice with a "View bag" link.
- **Bag**: pieces on the start side, each with picture, options, unit price, a quantity picker that
  saves on change, "Remove" and the line total; the subtotal with "Checkout" in a panel on the end side
  (under the pieces on phones).
- **Checkout**: the four numbered steps in one column (they are a real sequence), the order summary
  beside them. A finished step collapses to a summary with "Change"; delivery methods are radio cards
  with price, days and "Store's flat rate".
- **Account area**: links (Account, Details, Addresses, Sign out) in a side column on large screens and
  a row above the page on smaller ones; addresses as cards, the default first and marked.

Payment and orders (phase D):

- **Payment step**: providers as radio cards (name, then what can be paid with, in the page's language,
  e.g. "Card or PayPal"), a sentence naming the chosen provider's secure page, and the one foil button of
  the flow, "Pay ₪1,869". In test mode a sapphire notice says no real money is taken. With no provider
  ready, a notice and no button. While leaving for the provider: "Opening the secure payment page…"
  with a "Continue to the payment page" button for browsers without JavaScript.
- **Return page**: one column, a heading that says where things stand ("Confirming your payment", "The
  payment didn't go through", "Payment cancelled", "This checkout expired") and one action.
- **Order page**: "Thank you" in gold above the order number once paid; pieces with pictures on the
  start side; totals, delivery address, delivery and how it was paid ("visa ending in 4242", installments)
  in the ivory panel. Test orders carry a topaz notice.
- **Account orders**: a list of order number, total, date and status, each a link to its order.

Shipping and tracking (phase E):

- **Delivery methods** priced by a carrier sit among the store's own rates in the same radio cards. They
  name the carrier's service (e.g. "UPS Worldwide Saver") and say whose price it is: "Price from UPS for
  this parcel", and, when the carrier gives one, "UPS estimates delivery on Thu 17 Dec" (or between two
  dates). They never show the store's day counts. A carrier method that cannot be priced is not shown.
- **Tracking panel** on the order page, above the pieces: a heading "Tracking"; per parcel (numbered
  only when there are several) the status in the display face, the carrier's own estimate or the
  delivery date, and a four-step bar (booked, on its way, out for delivery, delivered) in gold ink on
  the line colour, with the current step's word in onyx. The bar is decorative (`aria-hidden`): the
  status above it says the same in words. A problem replaces the bar with a topaz notice. The tracking
  number is left to right and selectable, with "Track it on UPS's site" (or, for carriers without a
  tracking address, "Enter this number on HFD's website to follow it"). "History" opens the carrier's
  events, newest first, with time and place; the carrier's own words are kept as written (in English)
  and isolated so they read correctly in Arabic and Hebrew, with a note that updates appear as the
  carrier reports them. The panel is shown with sample parcels in the brand guide.
- **Shipping emails**: "Your LUXÉRA order LX-… is on its way" with the carrier and tracking number and
  the carrier's link, and "… has arrived"; each with a "View your order" button.
- **Admin panel** (phase F): the same colours and type, quieter. A sand side column with the wordmark,
  the mode ("Test payments") and the sections; pearl pages with a large serif page title and one line
  saying what the page is for. Content sits in panels with a hairline border; lists are plain tables
  with figures aligned right. State is shown with small pills: emerald for done or on, topaz for
  waiting or needing attention, garnet for failed or refused, sapphire for information. Forms say
  "Saved." (or the reason it was refused) under the button; anything that cannot be undone, or that
  signs someone out, asks once more with "Yes, …" before it runs. The panel is in English, left to
  right; Arabic and Hebrew text inside it keeps its own direction.
- **Order papers**: A4, the store's name set in the display serif, the order's language and direction,
  no prices on the packing slip; a toolbar with a Print button that is left off the printed page.

## Photography

- Products on warm sand or ivory, soft daylight from one side, real shadow. No pure white backgrounds,
  no grey studio sweep.
- 4:5 portrait for the catalogue; the piece fills about two thirds of the frame. Same angle and distance
  for every product in a category.
- One worn photo per product showing scale (on a hand, ear, neck or wrist).
- Every photo needs alt text in all three languages that says what the piece is, not "image of".
- Until real photos exist, the brand guide and the local demo catalogue use drawn stand-ins (alt text
  starts "Drawing:", and every page of the demo says "Local preview"); no stock photos are passed off as
  the product.

## Motion

- One orchestrated moment: the foil sweep on the home page wordmark (2.6s, once).
- Everything else moves only in answer to the visitor: menus opening, a heart filling, a button showing
  it is busy. Durations 150–300ms with a soft ease.
- With "reduce motion" switched on in the device settings, all motion stops.

## Voice

- Plain, warm and precise. Say what the piece is made of and how to wear and care for it.
- In Arabic and Hebrew the customer is addressed in the feminine.
- Buttons say what happens ("Add to bag", "Pay ₪1,240"). Errors say what went wrong and how to fix it,
  without apologising.
- No invented claims: no "handmade", "ethically sourced", "lifetime warranty" or delivery promises unless
  the owner confirms them.
