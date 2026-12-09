#!/usr/bin/env node
/*
 * Catalog integrity check: every assets/search-index.js entry must have a matching
 * PDP HTML file ({url}.html) with body.pp-page, and every pp-page PDP should appear
 * in the search index. Exit 1 on mismatch.
 *
 *   node _ops/check-catalog.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const indexPath = path.join(ROOT, 'assets', 'search-index.js');
const src = fs.readFileSync(indexPath, 'utf8');
const sandbox = { window: {} };
vm.runInNewContext(src, sandbox);
const items = sandbox.window.KOBG_SEARCH;
if (!Array.isArray(items) || !items.length) {
  console.error('check-catalog: KOBG_SEARCH missing or empty');
  process.exit(1);
}

const byUrl = new Map();
const missing = [];
const bad = [];
for (const p of items) {
  if (!p || !p.url || !p.id) {
    bad.push(p);
    continue;
  }
  byUrl.set(p.url, p);
  const file = path.join(ROOT, `${p.url}.html`);
  if (!fs.existsSync(file)) missing.push(p.url);
  else {
    const html = fs.readFileSync(file, 'utf8');
    if (!/\bpp-page\b/.test(html)) bad.push(`${p.url}.html (no pp-page)`);
  }
}

const orphan = fs.readdirSync(ROOT)
  .filter((f) => f.endsWith('.html'))
  .filter((f) => {
    const html = fs.readFileSync(path.join(ROOT, f), 'utf8');
    return /\bpp-page\b/.test(html);
  })
  .map((f) => f.replace(/\.html$/, ''))
  .filter((slug) => !byUrl.has(slug));

let ok = true;
console.log(`check-catalog: ${items.length} search-index products, ${byUrl.size} unique urls`);
if (missing.length) {
  ok = false;
  console.error(`Missing PDP HTML (${missing.length}):`);
  missing.forEach((u) => console.error('  -', u + '.html'));
}
if (orphan.length) {
  ok = false;
  console.error(`PDP HTML not in search-index (${orphan.length}):`);
  orphan.forEach((u) => console.error('  -', u + '.html'));
}
if (bad.length) {
  ok = false;
  console.error('Invalid entries:', bad);
}
if (ok) console.log('OK — search-index and PDP files match.');
process.exit(ok ? 0 : 1);
