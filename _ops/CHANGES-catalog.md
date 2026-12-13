# Standalone catalog (`/catalog`)

A separate ad-landing page, not part of the official site chrome. Clean URL: `https://knockoutboxinggear.com/catalog`.

- **Kept out of** the main nav, the footer and `sitemap.xml`. The official pages look as they did before the earlier `/catalogue` page (giveaway work is unchanged).
- **Layout:** a sticky header with only the centred KOBG logo (links to the homepage) and a small cart icon/badge on the right (needed so the existing cart code can run; "Commander" still goes straight to `/commande`). No nav, no site search, no announcement or giveaway bar, no footer, no trust boxes, no hero copy.
- **Bento:** three tiles — Gants de sparring, Gants de sac, Protecteurs corporels — using the site's category photos. A tap scrolls to that section.
- **Products only, 2 per row** (mobile and desktop). Only those three collections. Pattes d'ours and coquilles are excluded.
- **In stock only,** live from `assets/search-index.js`: no out-of-stock sizes, no colours with nothing in stock, no models with no in-stock colour, no products without a price (RB1 Ultra). A restock in the index appears here with no other edit.
- **Commander** (colour swatches, in-stock size chips, quantity) adds the line with the site's `addToCart` and goes to `/commande`. Meta Pixel: ViewCategory, ViewContent (once per colour), CustomizeProduct, AddToCart, then InitiateCheckout on `/commande`.
- **`noindex, follow`:** this is an ad landing, not a second official catalogue in Google. Ads and links still work; it will not compete with `/gants` and the product pages in organic search. It is not listed in `robots.txt` (a disallows would get in the way of ad crawlers).
- Body class `page-catalog`: `script.js` skips the giveaway bar and tolerates the missing official nav. The WhatsApp float is hidden.
- Colour swatches: `SW` at the top of `assets/catalog.js` (same values as the product pages). After editing `styles.css` / `script.js` run `NODE_PATH=../kobg-tools/node_modules node _ops/build-min.js`.

The earlier `/catalogue` page, `assets/catalogue.js` and `_ops/CHANGES-catalogue.md` were removed. That URL now 404s (GitHub Pages has no redirects).

## 2026-12-05: premium dark theme
- `/catalog` was restyled with a dark premium theme. Every rule is scoped to `.page-catalog` / `.cg-*` at the end of `styles.css`.
- The page uses the light logo (`assets/kobg-mark-light.svg`), a "Distributeur officiel Rival · Maroc" line, a trust strip, a numbered bento and numbered section headers.
- Product cards are dark with a light spotlight stage for the photos. The model names use Archivo `wdth` 70 / 900 (the existing self-hosted font, so no new font files).
- Motion: an image crossfade on colour change, IntersectionObserver reveals, and a light sweep and zoom on the bento. All of it is disabled under `prefers-reduced-motion`.
- `script.js`: the giveaway block now exits early on `page-catalog`, so the cart drawer shows no "1 achat = 1 chance" note on this page.

## 2026-12-05: no cart, order sheets
- `/catalog` has no cart at all: no icon, no badge, no drawer, no toast, and nothing is written to `kobg-cart-v1`. In `script.js`, missing cart elements are detached stand-ins (`cartEl()`), so the shared cart code runs on nothing.
- The grid lists every in-stock colour as its own card, the way `/gants` does: photo, title + colour, price and **Commander**. A colour is left out when it has no price, is marked `inStock: false`, or has no size left.
- **Commander** opens one bottom sheet (`<dialog id="cgSheet">`), built the same way as the refund-policy sheet: backdrop, slide-up, handle (drag down to close), Esc and backdrop close, focus trap, scroll lock. It has three steps:
  1. **Product:** a swipeable photo carousel (the product page's photos), the in-stock colours and sizes (a single size is preselected), quantity, and the key info from the product page. **Continuer** asks for a size until one is chosen.
  2. **Order form:** a summary plus the SAME form as `commande`, wired by `script.js` (`codForm(..., { inline: true })`): same rules, honeypot, unfinished-order capture, order number, ad source, Meta ids and order server. It waits for the server's answer, with the same retries as merci, and shows any refusal in place. There is a back button to step 1.
  3. **Thank-you:** the receipt (number, date, name, phone, city, items, total, cash on delivery, next steps) and the merci Instagram DM block (`#gwMerci`, `GiveawayDMClick`). The DM block only shows while the giveaway runs.
- **Meta Pixel:**
  - ViewContent when the sheet opens or the colour changes (once per colour).
  - CustomizeProduct on colour or size changes.
  - AddToCart on Continuer.
  - InitiateCheckout when the form step opens.
  - Purchase once the server confirms the order, through `pxPurchase()`: the same helper merci uses now, with the same localStorage dedup and event id = order number (the Conversions API id).
- Photos and key info come from `assets/catalog-data.js`, generated by `_ops/build-catalog-data.js` from the product pages. **Re-run it after adding or editing a product page.**
- The order payload has the same shape as a `/commande` order, with `source: 'catalogue'`.

## 2026-12-05: 5 product cards per row on desktop
- `/catalog` product grid: 2 columns on phones, 3 from 700px, 4 from 900px, 5 from 1100px (so 1280 and 1440). The main column widens to 1520px with 48–56px side padding so the five cards stay a comfortable size. Titles, prices and the Commander button are scaled to that card width. The bento grows only a little (860–880px) and stays centred above the wider grid.

## 2026-12-13: smoother browsing and order sheet on phones
- Scrolling: the dark background gradient is no longer `background-attachment: fixed` (it repainted on every scroll frame on iOS).
- Images: the first row of product cards loads eagerly (the rest stay lazy); the category tiles are explicitly eager with `fetchpriority=high`. The order-sheet photo carousel uses new 640 px AVIF copies (`assets/p/g/<name>-m.avif`, made by `_ops/make-card-sizes.js`, flagged `gm` in `assets/catalog-data.js`) below 900 px, about 1/3 of the bytes of the 1000 px photos.
- Category tiles: handled by `catalog.js` — smooth scroll landing 12 px under the sticky header (instant with reduced motion), hash kept in history, focus moves to the section title, and the tile of the section on screen is marked (`is-active`, `aria-current`).
- Order sheet: opening adds a history entry, so the phone back button / back swipe closes the sheet instead of leaving the page (ignored while an order is being sent); X, backdrop, Esc, swipe and "Retour au catalogue" drop that entry again. The page behind is locked with the iOS-safe `position: fixed` technique and the scroll position is restored on close. Swipe down to close now also works from the sheet content when it is scrolled to the top (touch events, follows the finger, flick closes). `aria-modal="true"` on the dialog.
- On-screen keyboard: `visualViewport` keeps the sheet within the visible area and scrolls the focused field into view.
- Phone field (catalog form only, the shared rules in `script.js` are unchanged): `+212 06…`, `00212…`, `6…`/`7…` without the 0, Arabic-Indic digits, dots, slashes and invisible spaces are rewritten to `06…`/`07…` before validation. Enter in Nom / Ville moves to the next field instead of submitting.
- Tap targets of at least 44 px (card titles, carousel arrows and dots, "Voir la fiche produit", legal and account links) and pressed feedback on touch.
- Unchanged: design, French copy, product data, layout, noindex, the order request and the Meta Pixel events (ViewCategory, ViewContent, CustomizeProduct, AddToCart, InitiateCheckout, Purchase).
