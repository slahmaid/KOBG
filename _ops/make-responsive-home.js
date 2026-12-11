#!/usr/bin/env node
/*
 * One-shot responsive variants for home LCP / bandwidth:
 *   hero-loop-poster-m.{jpg,avif} @ 900w
 *   hero-loop-poster.avif (full)
 *   glove-rival-*-pair-m.{jpg,avif} @ 750w
 *   assets/p/*-m.{jpg,avif} @ 640w (product cards ~320 CSS px @ 2x)
 *
 *   $env:NODE_PATH="..\kobg-tools\node_modules"; node _ops/make-responsive-home.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

let sharp;
try { sharp = require('sharp'); } catch (e) {
  console.error('Install sharp: npm install --prefix ../kobg-tools sharp');
  process.exit(1);
}

const ROOT = path.resolve(__dirname, '..');
const AVIF = { quality: 64, effort: 6, chromaSubsampling: '4:2:0' };
const JPEG = { quality: 82, mozjpeg: true };

async function writeVariant(srcRel, outStem, width) {
  const src = path.join(ROOT, srcRel);
  if (!fs.existsSync(src)) { console.warn('missing', srcRel); return null; }
  const jpgOut = path.join(ROOT, outStem + '.jpg');
  const avifOut = path.join(ROOT, outStem + '.avif');
  const img = sharp(src).rotate();
  const meta = await img.metadata();
  const targetW = Math.min(width, meta.width || width);
  const jpgBuf = await sharp(src).rotate().resize({ width: targetW, withoutEnlargement: true }).jpeg(JPEG).toBuffer();
  const avifBuf = await sharp(jpgBuf).avif(AVIF).toBuffer();
  fs.writeFileSync(jpgOut, jpgBuf);
  fs.writeFileSync(avifOut, avifBuf);
  console.log(`${outStem}: ${targetW}w  jpg=${jpgBuf.length} avif=${avifBuf.length} (src ${meta.width}x${meta.height})`);
  return { width: targetW, jpg: jpgBuf.length, avif: avifBuf.length };
}

async function ensureFullAvif(srcRel) {
  const src = path.join(ROOT, srcRel);
  const out = src.replace(/\.jpe?g$/i, '.avif');
  if (!fs.existsSync(src)) return;
  if (fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(src).mtimeMs) {
    console.log('keep', path.relative(ROOT, out));
    return;
  }
  const buf = await sharp(src).avif(AVIF).toBuffer();
  fs.writeFileSync(out, buf);
  console.log(`${path.relative(ROOT, out)}: full avif=${buf.length}`);
}

(async () => {
  await ensureFullAvif('assets/hero-loop-poster.jpg');
  await writeVariant('assets/hero-loop-poster.jpg', 'assets/hero-loop-poster-m', 900);

  for (const g of ['glove-rival-rb10-pair', 'glove-rival-rs100-pair']) {
    await ensureFullAvif(`assets/${g}.jpg`);
    await writeVariant(`assets/${g}.jpg`, `assets/${g}-m`, 750);
  }

  const pDir = path.join(ROOT, 'assets', 'p');
  for (const name of fs.readdirSync(pDir).filter((f) => /\.jpe?g$/i.test(f) && !/-m\.jpe?g$/i.test(f))) {
    const base = name.replace(/\.jpe?g$/i, '');
    await writeVariant(`assets/p/${name}`, `assets/p/${base}-m`, 640);
  }
})().catch((e) => { console.error(e); process.exit(1); });
