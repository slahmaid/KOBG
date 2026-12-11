# Homepage LCP render-delay (critical CSS) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cut homepage LCP render-delay by inlining critical above-the-fold CSS and loading full `styles.min.css` non-blocking, without FOUC on the hero.

**Architecture:** Maintain `assets/critical-home.css` as the hero/header extract. Extend `_ops/build-min.js` to minify it and inject/replace `<style id="critical-css">` in `index.html`, while rewriting the homepage full stylesheet link to the async `media="print" onload` pattern. `styles.css` remains source of truth for the full site. Keep `assets/search-index.js` before `script.min.js` (cart/`KOBG_SEARCH`).

**Tech Stack:** Static HTML/CSS/JS, Node `_ops/build-min.js` (clean-css), Chrome DevTools for lab verify.

## Global Constraints

- Balanced success: improve LCP without ugly/wrong hero first paint (no FOUC).
- Homepage lead stays frozen: « Vos gants Rival pour le sac ou le sparring. Choisissez selon votre entraînement. »
- Spec: `docs/superpowers/specs/2026-12-11-kobg-home-lcp-render-delay-design.md`
- Other pages keep blocking full CSS this pass (only `index.html` gets critical + async full CSS).
- Never invent claims/prices/stock; no Apps Script changes.
- After CSS/JS edits: `$env:NODE_PATH="..\kobg-tools\node_modules"; node _ops/build-min.js`
- Lab profile: 390×844, Slow 4G, CPU 4× vs ~4.5 s LCP baseline; LCP resource remains hero poster AVIF/img.

## File map

| File | Responsibility |
|------|----------------|
| `assets/critical-home.css` | Hand-maintained extract of above-fold rules (source for critical) |
| `_ops/build-min.js` | Minify critical + inject into `index.html`; async CSS link on home only |
| `index.html` | Hosts `<style id="critical-css">` + async full CSS + noscript |
| `styles.css` / `styles.min.css` | Full site styles (unchanged responsibility) |
| `_ops/CHANGES-perf-seo.md` | Ship note |
| `_ops/README.md` | Doc how to refresh critical CSS |

---

### Task 1: Critical CSS source file + assert harness

**Files:**
- Create: `assets/critical-home.css`
- Create: `_ops/assert-critical-home.js`
- Test: run assert script

**Interfaces:**
- Consumes: selectors/rules from `styles.css` (copy, do not import)
- Produces: `assets/critical-home.css` readable by Task 2 build step; assert exits 0 when file exists, non-empty, contains required markers

- [ ] **Step 1: Write the failing assert**

Create `_ops/assert-critical-home.js`:

```js
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const file = path.join(ROOT, 'assets/critical-home.css');
const must = [':root', '.header', '.hero', '.panel--feature', '.feature-poster', '.headline--lead', '.panel--tall'];
if (!fs.existsSync(file)) { console.error('missing assets/critical-home.css'); process.exit(1); }
const css = fs.readFileSync(file, 'utf8');
if (css.length < 800) { console.error('critical-home.css too small'); process.exit(1); }
for (const m of must) if (!css.includes(m)) { console.error('missing marker', m); process.exit(1); }
console.log('assert-critical-home: ok', css.length, 'bytes');
```

- [ ] **Step 2: Run assert — expect FAIL (file missing)**

Run: `node _ops/assert-critical-home.js`  
Expected: exit 1, `missing assets/critical-home.css`

- [ ] **Step 3: Create `assets/critical-home.css`**

Copy the minimal rules from `styles.css` needed for first paint (not the whole file). Include at least:

1. Both `@font-face` Archivo blocks (same URLs as `styles.css`)
2. `:root { ... }` token block (same variables)
3. Universal box-sizing reset + `html, body` + `body { background, color, font-family, ... }`
4. `img`, `picture:not([class])`, `a`, `button`, `ul` basics used in header/hero
5. `.page` frame height rules used by home
6. `.header` and immediate children needed for bar/logo/burger/cart/search chrome (include sticky positioning)
7. `.hero` grid + `.panel` + `.panel--feature` + `.feature-poster` + `.feature-video` (+ `.is-ready` opacity rules)
8. `.hero-lead-stack`, `.headline`, `.headline--lead`, `.headline--badge`, `.hero-trust`, badge bits
9. `.panel--tall`, `.panel--tall-sac`, `.panel--tall-spar`, `.panel--tall-white`, `.panel-label*`, `.discover-btn`
10. Mobile media queries that rearrange hero grid (the same `@media (max-width: 860px) and (orientation: portrait), (max-width: 560px), (max-aspect-ratio: 4/5)` blocks that set `.panel--feature { grid-column: 1 / -1 }` etc.)

Keep file under ~25–40 KB uncompressed if possible; omit FAQ/footer/cart-drawer/reviews.

Header comment:

```css
/* Critical homepage above-the-fold extract. Source of truth for full styles: styles.css.
   Rebuild inject: node _ops/build-min.js. Re-extract when hero/header CSS changes. */
```

- [ ] **Step 4: Run assert — expect PASS**

Run: `node _ops/assert-critical-home.js`  
Expected: `assert-critical-home: ok … bytes`

- [ ] **Step 5: Commit**

```bash
git add assets/critical-home.css _ops/assert-critical-home.js
git commit -m "chore: add homepage critical CSS extract and assert"
```

---

### Task 2: Extend `build-min.js` to inject critical CSS + async home CSS link

**Files:**
- Modify: `_ops/build-min.js`
- Modify: `index.html` (via build, and seed markers if needed)
- Test: `node _ops/build-min.js --check` and grep `index.html`

**Interfaces:**
- Consumes: `assets/critical-home.css`
- Produces: In `index.html`, exactly one `<style id="critical-css">…</style>` whose body is minified critical CSS; homepage full CSS link uses async pattern; other pages unchanged pattern (blocking `styles.min.css?v=`)

- [ ] **Step 1: Write failing check for home markers**

Add to end of `check()` in `_ops/build-min.js` (or a dedicated block after the existing loop):

```js
  const index = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  if (!/<style id="critical-css">[\s\S]*?<\/style>/.test(index)) {
    bad.push('index.html missing <style id="critical-css">');
  }
  if (!/rel="stylesheet"[^>]*styles\.min\.css\?v=[^"]+"[^>]*media="print"/.test(index)
      && !/media="print"[^>]*styles\.min\.css\?v=/.test(index)) {
    // accept either attribute order
    if (!/styles\.min\.css\?v=[^"]+"[^>]*media="print"/.test(index) && !/media="print"[^>]*href="[^"]*styles\.min\.css/.test(index)) {
      bad.push('index.html full CSS link is not async (media=print)');
    }
  }
  if (!/<noscript>\s*<link rel="stylesheet" href="\/?styles\.min\.css\?v=[^"]+/.test(index)) {
    bad.push('index.html missing noscript full CSS fallback');
  }
```

Also ensure existing page `?v=` checks still run.

- [ ] **Step 2: Run `--check` — expect FAIL on new markers**

Run: `$env:NODE_PATH="..\kobg-tools\node_modules"; node _ops/build-min.js --check`  
Expected: mentions missing critical-css and/or async media=print (exit 1)

- [ ] **Step 3: Implement build injection**

In `build()` after CSS/JS minify + before or after page `?v=` rewrite:

1. Minify `assets/critical-home.css` with same CleanCSS settings as full CSS.
2. Replace or insert in `index.html` only:

```html
<style id="critical-css">/* CRITICAL_HOME */MINIFIED</style>
```

Use replace of existing `#critical-css` block if present; else insert immediately **before** the full `styles.min.css` link.

3. On `index.html` only, rewrite the full stylesheet link to:

```html
<link rel="stylesheet" href="styles.min.css?v=HASH" media="print" onload="this.media='all'">
<script>!function(l){l&&l.addEventListener&&l.addEventListener('load',function(){l.media==='print'&&(l.media='all')});}(document.querySelector('link[href*="styles.min.css"]'));</script>
<noscript><link rel="stylesheet" href="styles.min.css?v=HASH"></noscript>
```

(Keep `?v=` hash equal to the same `versions['styles.min.css']` used elsewhere.)

4. Do **not** apply async pattern to other `*.html` pages.

- [ ] **Step 4: Seed `index.html` once if needed, then build**

If `index.html` still has a blocking-only CSS link, manually change it to include an empty:

```html
<style id="critical-css"></style>
```

above the stylesheet link so the builder has an anchor — or implement insert-before-link without seed.

Run: `$env:NODE_PATH="..\kobg-tools\node_modules"; node _ops/build-min.js`  
Expected: builds OK; `index.html` contains non-empty `#critical-css` and `media="print"`.

- [ ] **Step 5: Run `--check` — expect PASS**

Run: `$env:NODE_PATH="..\kobg-tools\node_modules"; node _ops/build-min.js --check`  
Expected: success message, exit 0

- [ ] **Step 6: Commit**

```bash
git add _ops/build-min.js index.html
git commit -m "perf: inject critical CSS and async full stylesheet on homepage"
```

---

### Task 3: Visual FOUC guard + docs

**Files:**
- Modify: `_ops/CHANGES-perf-seo.md` (prepend entry)
- Modify: `_ops/README.md` (short “Critical CSS” subsection)
- Test: manual + DevTools (commands below)

**Interfaces:**
- Consumes: Task 2 `index.html` output
- Produces: documented refresh process; verified no FOUC

- [ ] **Step 1: Local preview**

Run: `node _ops/dev-server.js`  
Open `http://localhost:8080/`

- [ ] **Step 2: FOUC check**

Hard reload on mobile width (~390) and desktop. Hero must show composed header + poster + lead without a flash of unstyled/misplaced panels. If FOUC: add missing rules to `assets/critical-home.css`, re-run `build-min.js`, repeat.

- [ ] **Step 3: Lab LCP**

Using Chrome DevTools plugin/CLI:

```bash
chrome-devtools new_page "http://localhost:8080/"
chrome-devtools emulate <pageId> --viewport "390x844x2,mobile,touch" --cpuThrottlingRate 4 --networkConditions "Slow 4G"
chrome-devtools performance_start_trace <pageId> --reload true --autoStop true --ignoreCache true
```

Record LCP ms, render-delay share, LCP URL. Expect LCP resource still `hero-loop-poster-m.avif` (or poster img). Expect LCP improved vs ~4500 ms and/or lower render-delay share. If FOUC or LCP regresses badly, fix critical extract.

- [ ] **Step 4: Smoke**

- Open header search and type — suggestions still work (`KOBG_SEARCH` present)
- Add a product to cart from a path/PDP available on home
- Toggle `prefers-reduced-motion` if easy — poster remains, video stays off

- [ ] **Step 5: Docs**

Prepend to `_ops/CHANGES-perf-seo.md`:

```markdown
## 2026-12-11 — Homepage critical CSS (LCP render-delay)
- Inlined `assets/critical-home.css` into `index.html` via `build-min.js`
- Full `styles.min.css` loads async on home only (`media=print` + noscript)
- Lab: (fill LCP before/after)
```

Add to `_ops/README.md`:

```markdown
### Homepage critical CSS
Edit `assets/critical-home.css` when header/hero first-paint styles change, then:
`$env:NODE_PATH="..\kobg-tools\node_modules"; node _ops/build-min.js`
Assert: `node _ops/assert-critical-home.js`
```

- [ ] **Step 6: Commit**

```bash
git add _ops/CHANGES-perf-seo.md _ops/README.md assets/critical-home.css index.html
git commit -m "docs: record homepage critical CSS LCP pass"
```

---

## Spec coverage self-check

| Spec requirement | Task |
|------------------|------|
| Inline critical CSS for header/hero/lead/path panels | Task 1–2 |
| Async full `styles.min.css` + noscript | Task 2 |
| Keep poster preload / feature-poster | unchanged; Task 3 verifies |
| Light JS: search-index must not break cart | Keep order before `script.min.js` (no defer of index after script); noted in Architecture |
| Other pages unchanged CSS strategy | Task 2 index-only |
| Lab verify + no FOUC | Task 3 |
| build-min keeps hashes / process documented | Task 2–3 |

## Placeholder scan

None intentional. Search-index “idle load” from early brainstorming is **intentionally dropped** in favor of preserving `KOBG_SEARCH` before `script.min.js` (cart price map). That matches “balanced / no breakage.”
