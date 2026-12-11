'use strict';
/*
 * Per-template stylesheets (audit M5). styles.css stays the one file to edit; build-min.js writes styles.min.css (all of
 * it) and, from it, one smaller copy per page template, keeping only the rules whose selectors can match that template:
 *   styles.home.min.css (index) · styles.product.min.css (fiches produit) · styles.shop.min.css (catégories, recherche, 404)
 *   styles.catalog.min.css (/catalog) · styles.checkout.min.css (commande, merci, compte) · styles.info.min.css (à propos,
 *   contact, pages légales, règlement)
 * "Can match" is decided by PurgeCSS against the template's HTML pages AND every script those pages load (script.js and
 * the assets/*.js they link), so a class that JavaScript adds later (cart, sheets, menus, giveaway bar, states like
 * is-open) is always kept.
 * Classes built from a variable are listed in SAFE below: add a pattern there when you build a class name in code.
 */
const fs = require('fs');
const path = require('path');
const GROUPS = ['home', 'product', 'shop', 'catalog', 'checkout', 'info'];
const SAFE = { standard: [/^is-/, /^has-/, /^acct-badge--/, /^lenis/], deep: [], greedy: [] };
function groupOf(file, html) {
  if (file === 'index.html') return 'home';
  if (file === 'catalog.html') return 'catalog';
  if (/<body[^>]*class="[^"]*\bpp-page\b/.test(html)) return 'product';
  if (/^(commande|merci|compte)\.html$/.test(file)) return 'checkout';
  if (/^(a-propos|contact|reglement-tirage-rb10)\.html$/.test(file) || /<body[^>]*class="[^"]*\blegal-page\b/.test(html)) return 'info';
  if (/^(gants|accessoires|protecteur-corporel|recherche|404)\.html$/.test(file)) return 'shop';
  return null;                                   // admin, old-address stubs: no styles.css
}
// the scripts a page links (script.min.js counts as its source script.js)
function scripts(ROOT, html) {
  const out = new Set([path.join(ROOT, 'script.js')]);
  for (const m of html.matchAll(/<script[^>]*\ssrc="\/?([^"?]+)/g)) {
    const f = m[1] === 'script.min.js' ? 'script.js' : m[1];
    if (fs.existsSync(path.join(ROOT, f))) out.add(path.join(ROOT, f));
  }
  return out;
}
async function build(ROOT, fullCss, pages) {
  let PurgeCSS;
  try { ({ PurgeCSS } = require('purgecss')); } catch (e) {
    throw new Error('purgecss is missing. Install it outside the site:  npm install --prefix ../kobg-tools purgecss@6');
  }
  const byGroup = {};
  for (const p of pages) {
    const html = fs.readFileSync(path.join(ROOT, p), 'utf8');
    const g = groupOf(p, html);
    if (!g) continue;
    const b = (byGroup[g] = byGroup[g] || { pages: [], js: new Set() });
    b.pages.push(path.join(ROOT, p));
    scripts(ROOT, html).forEach((f) => b.js.add(f));
  }
  const out = {};
  for (const g of GROUPS) {
    if (!byGroup[g]) continue;
    const [r] = await new PurgeCSS().purge({
      content: [...byGroup[g].pages, ...byGroup[g].js],
      css: [{ raw: fullCss }],
      safelist: SAFE,
      keyframes: false, fontFace: false, variables: false, rejected: false,
    });
    out[g] = r.css;
  }
  return out;
}
module.exports = { GROUPS, groupOf, build };
