#!/usr/bin/env node
/*
 * Smaller copies of the product card photos (assets/p/<name>.jpg, 720x900), audit L7:
 *   <name>-s.jpg / -s.avif    360x450  card grids and carousels on 1x screens / small cards (srcset 360w, with -m 640w and the 720w original)
 *   <name>-xs.jpg / -xs.avif  160x200  thumbnails built by script.js (cart, upsell, search suggestions, "autres coloris")
 * Made only when missing or older than the JPEG. Also makes 640 px AVIF copies of the gallery photos
 * (assets/p/g/<name>-m.avif) for the /catalog order sheet carousel. Also gives the /catalog tile assets/cat/protecteur.jpg its AVIF twin.
 * Run after adding or replacing a product photo, with sharp installed outside the site (like optimize-images.js):
 *   NODE_PATH=../kobg-tools/node_modules node _ops/make-card-sizes.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
let sharp;
try { sharp = require('sharp'); } catch (e) { console.error('sharp is missing: npm install --prefix ../kobg-tools sharp'); process.exit(1); }
const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, 'assets/p');
const SIZES = [['-s', 360, 450], ['-xs', 160, 200]];
const AVIF = { quality: 64, effort: 6, chromaSubsampling: '4:2:0' };       // same settings as optimize-images.js
const JPEG = { quality: 80, mozjpeg: true };
const newer = (out, src) => fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(src).mtimeMs;
(async () => {
  let made = 0;
  const srcs = fs.readdirSync(DIR).filter((f) => f.endsWith('.jpg') && !/-(m|s|xs)\.jpg$/.test(f));
  for (const f of srcs) {
    const src = path.join(DIR, f);
    for (const [suf, w, h] of SIZES) {
      const base = path.join(DIR, f.replace(/\.jpg$/, suf));
      if (!newer(base + '.jpg', src)) { await sharp(src).resize(w, h, { fit: 'cover' }).jpeg(JPEG).toFile(base + '.jpg'); made++; }
      if (!newer(base + '.avif', src)) { await sharp(src).resize(w, h, { fit: 'cover' }).avif(AVIF).toFile(base + '.avif'); made++; }
    }
  }
  // /catalog order sheet carousel: 640 px AVIF copies of the gallery photos it shows (assets/p/g/<name>-m.avif)
  const GDIR = path.join(ROOT, 'assets/p/g');
  const DATA = path.join(ROOT, 'assets/catalog-data.js');
  if (fs.existsSync(GDIR) && fs.existsSync(DATA)) {
    const used = new Set([...fs.readFileSync(DATA, 'utf8').matchAll(/"(assets\/p\/g\/[^"]+\.jpg)"/g)].map((m) => path.basename(m[1])));
    for (const f of fs.readdirSync(GDIR).filter((f) => used.has(f))) {
      const src = path.join(GDIR, f);
      const out = path.join(GDIR, f.replace(/\.jpg$/, '-m.avif'));
      const meta = await sharp(src).metadata();
      if (meta.width > 640 && !newer(out, src)) { await sharp(src).resize(640, 640, { fit: 'inside', withoutEnlargement: true }).avif({ ...AVIF, quality: 58 }).toFile(out); made++; }
    }
  }
  const tile = path.join(ROOT, 'assets/cat/protecteur.jpg');
  if (fs.existsSync(tile) && !newer(tile.replace(/\.jpg$/, '.avif'), tile)) { await sharp(tile).avif(AVIF).toFile(tile.replace(/\.jpg$/, '.avif')); made++; }
  console.log(srcs.length + ' card photos, ' + made + ' file(s) written');
})().catch((e) => { console.error(e); process.exit(1); });
