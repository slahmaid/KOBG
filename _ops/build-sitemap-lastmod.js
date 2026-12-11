#!/usr/bin/env node
// Sets every <lastmod> of sitemap.xml to the real date of its page (audit L3): the date of the last git commit that
// changed that page's .html file, or today when the file has uncommitted changes. Run before publishing, after the
// pages changed:  node _ops/build-sitemap-lastmod.js        (--check: exit 1 when a date is out of date; writes nothing)
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const CHECK = process.argv.includes('--check');
const git = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
const today = new Date().toISOString().slice(0, 10);
const dirty = new Set(git(['status', '--porcelain']).split('\n').filter(Boolean).map((l) => l.slice(3).trim()));
const file = path.join(ROOT, 'sitemap.xml');
const before = fs.readFileSync(file, 'utf8');
let bad = 0;
const after = before.replace(/<loc>https:\/\/knockoutboxinggear\.com\/([^<]*)<\/loc>(\s*)<lastmod>[^<]*<\/lastmod>/g, (m, slug, sp) => {
  const page = (slug.replace(/\/$/, '') || 'index') + '.html';
  if (!fs.existsSync(path.join(ROOT, page))) { console.warn('no file for', slug); return m; }
  const date = dirty.has(page) ? today : (git(['log', '-1', '--format=%cs', '--', page]) || today);
  const out = '<loc>https://knockoutboxinggear.com/' + slug + '</loc>' + sp + '<lastmod>' + date + '</lastmod>';
  if (out !== m) bad++;
  return out;
});
if (CHECK) { if (bad) { console.error(bad + ' lastmod value(s) out of date -> run: node _ops/build-sitemap-lastmod.js'); process.exit(1); } console.log('sitemap.xml lastmod values are up to date'); }
else { if (after !== before) fs.writeFileSync(file, after); console.log('sitemap.xml: ' + bad + ' lastmod value(s) updated'); }
