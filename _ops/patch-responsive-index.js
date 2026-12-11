#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const file = path.join(__dirname, '..', 'index.html');
let html = fs.readFileSync(file, 'utf8');

const HERO_SIZES = '(max-width: 860px) and (orientation: portrait) 100vw, (max-width: 560px) 100vw, (max-aspect-ratio: 4/5) 100vw, 50vw';
const GLOVE_SIZES = '(max-width: 560px) 50vw, (max-width: 860px) and (orientation: portrait) 50vw, (max-aspect-ratio: 4/5) 50vw, 25vw';
const CARD_SIZES = '(max-width: 560px) 80vw, (max-width: 860px) and (orientation: portrait) 45vw, 320px';

html = html.replace(
  /<link rel="preload" href="assets\/hero-loop-poster\.jpg" as="image" fetchpriority="high">/,
  `<link rel="preload" as="image" type="image/avif" href="assets/hero-loop-poster-m.avif" imagesrcset="assets/hero-loop-poster-m.avif 900w, assets/hero-loop-poster.avif 1600w" imagesizes="${HERO_SIZES}" fetchpriority="high">`
);

html = html.replace(
  /<video class="feature-video" poster="assets\/hero-loop-poster\.jpg" autoplay muted loop playsinline preload="none" disablepictureinpicture aria-hidden="true"><source data-src="assets\/hero-loop\.webm" type="video\/webm"><source data-src="assets\/hero-loop\.mp4" type="video\/mp4"><img src="assets\/hero-loop-poster\.jpg" alt="([^"]*)" aria-hidden="true" width="1600" height="670" fetchpriority="high" decoding="async"><\/video>/,
  (_, alt) =>
    `<picture class="feature-poster">` +
    `<source type="image/avif" srcset="assets/hero-loop-poster-m.avif 900w, assets/hero-loop-poster.avif 1600w" sizes="${HERO_SIZES}">` +
    `<img src="assets/hero-loop-poster-m.jpg" srcset="assets/hero-loop-poster-m.jpg 900w, assets/hero-loop-poster.jpg 1600w" sizes="${HERO_SIZES}" alt="${alt}" aria-hidden="true" width="1600" height="670" fetchpriority="high" decoding="async">` +
    `</picture>` +
    // no poster attr: the <picture class="feature-poster"> is the LCP still; avoids a second JPEG fetch
    `<video class="feature-video" autoplay muted loop playsinline preload="none" disablepictureinpicture aria-hidden="true">` +
    `<source data-src="assets/hero-loop.webm" type="video/webm">` +
    `<source data-src="assets/hero-loop.mp4" type="video/mp4">` +
    `</video>`
);

for (const g of ['glove-rival-rb10-pair', 'glove-rival-rs100-pair']) {
  const re = new RegExp(
    `<picture><source type="image/avif" srcset="assets/${g}\\.avif"><img src="assets/${g}\\.jpg" width="1000" height="1000" alt="([^"]*)"([^>]*)></picture>`,
    'g'
  );
  html = html.replace(re, (_, alt, rest) =>
    `<picture>` +
    `<source type="image/avif" srcset="assets/${g}-m.avif 750w, assets/${g}.avif 1000w" sizes="${GLOVE_SIZES}">` +
    `<img src="assets/${g}.jpg" srcset="assets/${g}-m.jpg 750w, assets/${g}.jpg 1000w" sizes="${GLOVE_SIZES}" width="1000" height="1000" alt="${alt}"${rest}></picture>`
  );
}

html = html.replace(
  /<picture><source type="image\/avif" srcset="(assets\/p\/([^"]+?)\.avif)"><img src="(assets\/p\/\2\.jpg)" alt="([^"]*)" width="720" height="900"([^>]*)><\/picture>/g,
  (full, avif, base, jpg, alt, rest) => {
    if (base.endsWith('-m')) return full;
    return (
      `<picture>` +
      `<source type="image/avif" srcset="assets/p/${base}-m.avif 640w, ${avif} 720w" sizes="${CARD_SIZES}">` +
      `<img src="${jpg}" srcset="assets/p/${base}-m.jpg 640w, ${jpg} 720w" sizes="${CARD_SIZES}" alt="${alt}" width="720" height="900"${rest}></picture>`
    );
  }
);

fs.writeFileSync(file, html);
console.log('feature-poster', (html.match(/feature-poster/g) || []).length);
console.log('hero-m preload', html.includes('hero-loop-poster-m.avif'));
console.log('rb10-m', (html.match(/glove-rival-rb10-pair-m/g) || []).length);
console.log('rs100-m', (html.match(/glove-rival-rs100-pair-m/g) || []).length);
console.log('product -m.avif', (html.match(/assets\/p\/[^"\s]+-m\.avif/g) || []).length);
