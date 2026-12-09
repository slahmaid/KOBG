#!/usr/bin/env node
/*
 * Scaffold a new colour-variant PDP from an existing sibling page + search-index entry.
 * Use when adding a colour to a line that already has a pp-page (avoids hand-copying 700+ lines).
 *
 * Prerequisites:
 *   1. Add the product object to assets/search-index.js (id, name, short, colour, coll, price, img, url, …)
 *   2. Put the card image at assets/p/{id}.jpg (and gallery later)
 *   3. Run: node _ops/scaffold-product.js <url-slug>
 *      e.g. node _ops/scaffold-product.js rb10-intelli-shock-violet
 *
 * The script finds a sibling PDP (same product family prefix), clones it, and rewrites
 * title/meta/canonical/swatch current/colour/price/data-* for the new entry. Review the
 * file, add gallery photos, then: node _ops/build-catalog-data.js && node _ops/optimize-images.js
 * and add the card to gants/index/recherche as needed.
 *
 * Options:
 *   --from=<slug>   force template PDP (default: closest sibling by shared url prefix)
 *   --force         overwrite an existing {url}.html
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flags = Object.fromEntries(
  process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v === undefined ? true : v];
  })
);

const slug = args[0];
if (!slug) {
  console.error('Usage: node _ops/scaffold-product.js <url-slug> [--from=sibling-slug] [--force]');
  process.exit(1);
}

const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'assets', 'search-index.js'), 'utf8'), sandbox);
const items = sandbox.window.KOBG_SEARCH || [];
const product = items.find((p) => p.url === slug);
if (!product) {
  console.error(`No search-index entry with url="${slug}". Add it to assets/search-index.js first.`);
  process.exit(1);
}

const outFile = path.join(ROOT, `${slug}.html`);
if (fs.existsSync(outFile) && !flags.force) {
  console.error(`${slug}.html already exists. Pass --force to overwrite.`);
  process.exit(1);
}

function familyKey(url) {
  return String(url).replace(/-(noir|blanc|rouge|bleu|or|argent|vert|neon|neon|vert-noir|noir-rouge|noir-bleu|noir-or|rouge-blanc-bleu)(-.*)?$/i, '');
}

const fam = familyKey(slug);
const siblings = items.filter((p) => p.url !== slug && familyKey(p.url) === fam);
const fromSlug = flags.from || (siblings.map((p) => p.url).find((u) => fs.existsSync(path.join(ROOT, `${u}.html`))));
if (!fromSlug) {
  console.error(`No sibling PDP found for family "${fam}". Pass --from=<existing-slug>.`);
  process.exit(1);
}
const fromFile = path.join(ROOT, `${fromSlug}.html`);
if (!fs.existsSync(fromFile)) {
  console.error(`Template ${fromSlug}.html not found.`);
  process.exit(1);
}
const fromProduct = items.find((p) => p.url === fromSlug) || {};
let html = fs.readFileSync(fromFile, 'utf8');

const esc = (s) => String(s == null ? '' : s);
const priceTxt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + '\u00a0DH';
const title = `${product.name} ${product.colour}`.replace(/\s+/g, ' ').trim();
const shortTitle = `${product.short || product.name} ${product.colour}`.trim();

const replacements = [
  [fromSlug, slug],
  [esc(fromProduct.id), esc(product.id)],
  [esc(fromProduct.colour), esc(product.colour)],
  [esc(fromProduct.img), esc(product.img)],
];

// longest-first to avoid partial collisions
replacements.sort((a, b) => b[0].length - a[0].length);
for (const [a, b] of replacements) {
  if (!a || a === b) continue;
  html = html.split(a).join(b);
}

// Title / description / OG when colour already swapped may still need price refresh
html = html.replace(
  /(<meta name="description" content="[^"]*?à )\d[\d\s\u00a0]*DH/i,
  `$1${String(product.price).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} DH`
);
html = html.replace(
  /(<p class="pp-price"><strong>)[^<]+(<\/strong><\/p>)/,
  `$1${priceTxt(product.price)}$2`
);
html = html.replace(
  /(data-price=")[^"]*(")/g,
  `$1${product.price}$2`
);

fs.writeFileSync(outFile, html);
console.log(`Wrote ${slug}.html from ${fromSlug}.html`);
console.log('Next:');
console.log('  1. Check gallery paths, swatches (aria-current), JSON-LD, sold-out sizes');
console.log('  2. Add cards on category / home / recherche (data-pid=' + product.id + ')');
console.log('  3. node _ops/build-catalog-data.js');
console.log('  4. node _ops/optimize-images.js  (after photos exist)');
console.log('  5. node _ops/check-catalog.js');
