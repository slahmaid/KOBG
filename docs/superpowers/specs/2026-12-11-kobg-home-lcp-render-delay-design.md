# KOBG homepage LCP render-delay — design

**Status:** design approved in chat (2026-12-11); awaiting founder review of this file before `writing-plans`.  
**Approach:** Critical CSS for above-the-fold home (Approach 1) + light JS deferral.  
**Success criterion:** Balanced — improve mobile LCP without visible layout flash / ugly first paint on the hero.

---

## Goal

Reduce **LCP render delay** on the homepage after image discovery was already fixed (`hero-loop-poster-m.avif` + preload / `fetchpriority`).

Lab baseline (local, 390×844, Slow 4G, CPU 4×): LCP ≈ **4.5 s**, with render delay ≈ **59%** of LCP. Full `styles.min.css` (~229 KB) is render-blocking today.

## Scope

### In scope
- `index.html` only for the critical-CSS loading pattern (other pages keep today’s full CSS link for this pass).
- Inline **critical CSS** covering header + hero feature panel + lead + sac/sparring path panels as shown in the first viewport (mobile and desktop hero grid).
- Load full `styles.min.css` asynchronously after critical CSS, with `<noscript>` fallback.
- Keep existing LCP poster preload and `<picture class="feature-poster">` / video fade-in behavior.
- Light JS: defer or idle-load `assets/search-index.js` so it does not contend with LCP; do not break search-on-first-open.

### Out of scope
- Pass 1–7 conversion copy / frozen homepage lead (no DR).
- Prices, stock, Apps Script, Meta Pixel semantics.
- Splitting CSS for every HTML page in this pass.
- Redesigning the hero or changing brand layout.

## Architecture

```
index.html <head>
  1. font preload (unchanged)
  2. hero poster AVIF preload (unchanged)
  3. <style id="critical-css"> …inlined critical rules… </style>
  4. <link rel="stylesheet" href="styles.min.css?v=HASH"
         media="print" onload="this.media='all'">
     + noscript full stylesheet fallback
     + tiny onload-failure safeguard setting media=all
  5. Meta Pixel noscript (unchanged)
```

**Source of truth:** `styles.css` → `styles.min.css` via `_ops/build-min.js`.

**Critical slice artifact:** checked-in file (e.g. `assets/critical-home.css` or `_ops/critical-home.css`), either:
- maintained as an extract from `styles.css`, and
- inlined into `index.html` by extending `build-min.js` (preferred) or a dedicated `_ops` step documented in `_ops/README.md` / `CHANGES-perf-seo.md`.

Critical CSS must be sufficient that first paint of header + hero + lead + path panels matches the intended composed look before full CSS arrives.

## Components

### Critical CSS includes
- `:root` tokens and base rules needed above the fold
- `.header` chrome (logo, burger, cart affordance)
- `.hero`, `.panel`, `.panel--feature`, `.feature-poster`, `.feature-video`
- `.hero-lead-stack`, lead typography, `.hero-trust`, badge
- `.panel--tall` sac/sparring panels, labels, discover CTA as visible in first viewport
- Font-face only as needed to avoid severe lead text reflow (`font-display: swap` remains)

### Critical CSS excludes
- FAQ, footer, full cart drawer, reviews, giveaway deep styles, catalog-only rules

### JS
- `script.min.js` remains end-of-body
- `search-index.js`: defer / idle / on-first-search-open (implementation detail in plan); search must work when opened
- Lenis remains after load
- Video sources remain `window.load`; poster stays LCP element

### Fallbacks
- `<noscript>` full CSS
- Safeguard if `onload` does not fire

## Verification

1. Chrome DevTools: 390×844, Slow 4G, CPU 4×, ignore-cache reload on `http://localhost:8080/`
2. Compare LCP to ~4.5 s baseline; confirm LCP resource still hero poster AVIF/img
3. Screenshot around FCP/LCP: hero must look composed (not unstyled)
4. Manual: desktop + mobile no FOUC; search works; cart add/open works; `prefers-reduced-motion` keeps poster, no autoplay video
5. `node _ops/build-min.js` keeps hashes + critical inline process documented

Non-goals: Lighthouse 100; other pages’ CSS strategy; Meta changes.

## Risks

| Risk | Mitigation |
|------|------------|
| FOUC / wrong hero first paint | Critical set sized to hero; visual check before ship |
| Critical CSS drifts from `styles.css` | Build inject + doc; re-extract when hero styles change |
| Search broken if index deferred too aggressively | Load on first open or idle with fallback |
| Larger HTML from inline CSS | Keep critical slice tight; only home |

## Decision rights

No founder DR required for this technical perf pass (no claims, prices, or stock). Founder reviews this spec before implementation plans.
