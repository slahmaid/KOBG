# Changes — site audit fixes (11 Dec 2026)

Branch `audit-fixes-2026-12`. Every item in the Dec 2026 audit of knockoutboxinggear.com (H1–L8). Prices, product data, copy and visual design are unchanged: before/after screenshots match, apart from the live countdown and the mobile hero video frame.

## High
- **H1 – giveaway bar no longer pushes the page down.** The static `div#gwBar` is in the HTML of the 60 shop pages, and a small inline script (CSP sha256 hash) sets `gw-on gw-bar-on` on `<html>` before first paint. It also fills in the countdown and handles the end date (31/12/2026 23:59 Morocco) and the 3-day dismissal. `script.js` reuses the bar and only builds it as a fallback. CSS hides it when `gw-bar-on` is missing. Not added on /catalog or the 404.
- **H2 – pixel on /commande.** `script-src` now has `https://connect.facebook.net`, and the existing inline hash is kept.
- **H3 – /catalog paints without JS.** `_ops/build-catalog-html.js` pre-renders the grid and tile counts into `catalog.html` (between `<!-- cg:start -->` and `<!-- cg:end -->`, with `data-sig`). `catalog.js` only re-renders when the data changes. Scripts are `defer`, and cards already on screen skip the entrance animation.

## Medium
- **M1 – Cloudflare.** This is DNS/CDN work, so there is no repo change for it. Step-by-step guide: `docs/cloudflare-setup.md`. `_headers` is updated to match.
- **M2 – lighter hero video on phones.** `assets/hero-loop-m.webm` (215 KB) and `hero-loop-m.mp4` (243 KB) are used under 860 px, with `preload="none"` and the sources added by `loadVideo`. The 1.3 MB mp4 stays as the desktop Safari fallback.
- **M3 – broken markup.** Fixed the `li class="product style=` quote (10) and `class="product data-tags=` (78; this also fixes colour filtering). The pixel `<noscript>` moved into `<body>`. Other validator errors fixed: `stroke-linejoin=square`, the `<aside role=dialog>` cart (now a div), `aria-disabled` on labels, `role=tabpanel` on forms (compte now has real tab panels), the `cod-sum` group, and the empty `data-tags` on recherche.
- **M4 – contrast.** `.about-band p` and `.contact-card--wa .contact-lbl` now use `var(--white)`.
- **M5 – CSS per template.** `_ops/css-groups.js` (PurgeCSS) writes `styles.{home,product,shop,catalog,checkout,info}.min.css`, and `build-min.js` links each page to its group. `styles.css` stays the only file to edit. Checked with 44 page/state screenshots: 0 pixel differences against the full stylesheet.
- **M6 – a11y.** `.features-grid` gets `tabindex=0` and an aria-label. The `.cg-logo` name now contains the visible text. /catalog has a visually hidden h1.

## Low
- **L1** – `/favicon.ico` (16/32/48) and `<link rel=icon sizes=any>`.
- **L2** – titles over 60 and descriptions over 160 characters are shortened (og/twitter tags match). Meaning is unchanged.
- **L3** – `_ops/build-sitemap-lastmod.js` sets lastmod from git dates. /catalog stays noindex and out of the sitemap.
- **L4** – **skipped on purpose.** `assets/reviews.js` has no reviews (`KOBG_REVIEWS = []`) and there is no MPN/GTIN, so adding rating, review or gtin data would mean inventing it.
- **L5** – the pixel also loads about 2.5 s after `load` (idle callback), as well as on first interaction or a conversion. There is still one init and one PageView. `connect-src` allows Meta's cloud endpoints, and `img-src` allows `connect.facebook.net`.
- **L6** – WhatsApp button wrapped in `<aside aria-label="Contact WhatsApp">`. Unique labels on `#plastrons-banner` and the 404 search forms. An "Aller au contenu" skip link on every page targets `<main id="main">`.
- **L7** – product cards get `-s` (360 px) images in srcset, and the cart, upsell and search thumbnails use `-xs` (160 px). Made by `_ops/make-card-sizes.js`. The /catalog protecteur tile is now AVIF.
- **L8** – manifest: `display: standalone`, `id`, maskable icon.

## Also
- Every `assets/*.js` reference is versioned (`?v=hash`) by `build-min.js`.
- `async-css.js` promotes any `styles.*.min.css`. The home critical CSS keeps the cart drawer hidden until the full CSS loads, which was a 0.06–0.08 CLS on slow loads.

## Build after editing
```
NODE_PATH=<dir with clean-css, terser, purgecss@6> node _ops/build-min.js
node _ops/build-catalog-data.js && node _ops/build-catalog-html.js   # after catalogue changes
node _ops/make-card-sizes.js                                          # after new product photos (needs sharp)
node _ops/build-sitemap-lastmod.js                                    # before publishing
```
`build-min.js`, `build-catalog-html.js` and `build-sitemap-lastmod.js` each accept `--check`.
