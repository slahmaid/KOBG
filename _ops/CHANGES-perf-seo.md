## 2026-12-11 — Homepage critical CSS (LCP render-delay)
- Inlined `assets/critical-home.css` into `index.html` via `build-min.js`
- Full `styles.min.css` loads async on home only (`media=print` + `assets/async-css.js` + noscript; CSP-safe, no inline handlers)
- Lab (390×844, Slow 4G, CPU 4×): LCP ~4509 ms → **~2805 ms**; render-delay ~2.6 s → ~1.0 s; LCP still hero poster AVIF

# Changes — Best practices / SEO audit / TBT (1 Dec 2026)

Edited files:

- `assets/meta-pixel.js` — Meta Pixel (fbevents.js + Meta's config script) now loads at the visitor's first interaction
  (touch, scroll, click, key, mouse move) or immediately when a conversion is sent (Purchase, AddToCart,
  InitiateCheckout, AddPaymentInfo, CompleteRegistration, Lead, Contact). PageView / ViewContent are queued and sent then.
  Removes the console errors (Meta's config tried to reach servers the CSP blocks) and the pixel's main-thread work.
- `styles.css` (+ rebuilt `styles.min.css`, `styles.min.css.map`, `?v=` updated in 61 pages by `_ops/build-min.js`) —
  footer newsletter consent text 11.5px → 12px (Lighthouse mobile "legible font sizes" check on category pages).
- All 107 public `.html` pages (not `admin.html`):
  - JSON-LD `@graph` split into one `<script type="application/ld+json">` per entity (same data);
  - `<link rel="alternate" hreflang="fr-MA">` + `hreflang="x-default"` added next to each canonical;
  - every `<img alt="">` now has a descriptive alt + `aria-hidden="true"` (screen readers still skip them);
    the Meta Pixel `<noscript>` image got an alt.
- `_ops/README.md` — notes on the pixel loading, JSON-LD, hreflang, alt texts, no `defer`.
- `_ops/CHANGES-perf-seo.md` — this file.
