#!/usr/bin/env node
/*
 * Minified copies of the two files every page loads (≈ 26 KB less to download on a first visit, after gzip):
 *   styles.css -> styles.min.css (+ .map)      script.js -> script.min.js (+ .map)
 * Pages link the .min files with ?v=<hash of their content>; this script updates that in every page, so a new
 * build is never hidden by a browser cache and there is no version to bump by hand.
 *
 * ALWAYS EDIT styles.css / script.js (never the .min files), then run this script before publishing.
 * Each .min file starts with the hash of the source it was built from; the local preview (_ops/dev-server.js)
 * shows a red banner while a .min file is out of date, and --check fails.
 *
 * Needs clean-css and terser, installed outside the site so node_modules is never published:
 *   npm install --prefix ../kobg-tools clean-css terser
 *   NODE_PATH=../kobg-tools/node_modules node _ops/build-min.js        (PowerShell: $env:NODE_PATH="..\kobg-tools\node_modules"; node _ops/build-min.js)
 * Options: --check (exit 1 when a .min file or a page's ?v= is out of date; writes nothing; needs no packages)
 *
 * It also writes one smaller stylesheet per page template from styles.min.css (styles.home.min.css, styles.product.min.css…,
 * see _ops/css-groups.js; needs purgecss too: npm install --prefix ../kobg-tools purgecss@6), and every page links the
 * one of its template (audit M5). styles.min.css stays complete (admin preview, any page outside the templates).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const CHECK = process.argv.includes('--check');
const FILES = [
  { src: 'styles.css', out: 'styles.min.css', ref: /(href=")(\/?)styles(?:\.min)?\.css(?:\?v=[^"]*)?"/g },
  { src: 'script.js', out: 'script.min.js', ref: /(src=")(\/?)script(?:\.min)?\.js(?:\?v=[^"]*)?"/g },
];

// line endings ignored: a Windows checkout (git autocrlf) has CRLF where the build saw LF, and is still up to date
const sha = (buf, n) => crypto.createHash('sha256').update(buf.toString().replace(/\r\n/g, '\n')).digest('hex').slice(0, n);
const read = (f) => fs.readFileSync(path.join(ROOT, f));
// first line of every .min file: /*! <source> <sha256 of the source, 12 hex> … */  (read back by --check and dev-server.js)
const stamp = (f) => `/*! ${f.src} ${sha(read(f.src), 12)} - built by _ops/build-min.js: edit ${f.src}, not this file */`;
const builtFrom = (f) => {
  const p = path.join(ROOT, f.out);
  if (!fs.existsSync(p)) return null;
  const m = fs.readFileSync(p, 'utf8').slice(0, 200).match(/^\/\*! \S+ ([0-9a-f]{12}) /);
  return m && m[1];
};
const pages = () => fs.readdirSync(ROOT).filter((x) => x.endsWith('.html'));
const GROUPS = require('./css-groups.js');
// a page's stylesheet link, whichever build wrote it: styles.css, styles.min.css or styles.<template>.min.css
const CSS_REF = /(href=")(\/?)styles(?:\.(?:home|product|shop|catalog|checkout|info))?(?:\.min)?\.css(?:\?v=[^"]*)?"/g;
const groupCss = (g) => `styles.${g}.min.css`;
// the pages' other scripts (assets/*.js) also get ?v=<hash of the file>, so a long browser/CDN cache never serves an old
// copy (docs/cloudflare-setup.md). Not go.js: the old-address stubs and meta-pixel.js find it by its exact src ending.
const JS_REF = /(src=")(\/?)assets\/([a-z0-9-]+)\.js(?:\?v=[^"]*)?"/g;
const jsVer = (name) => (name === 'go' || !fs.existsSync(path.join(ROOT, 'assets', name + '.js')) ? null : sha(read('assets/' + name + '.js'), 10));
const versionJs = (html) => html.replace(JS_REF, (m, a, slash, name) => { const v = jsVer(name); return v ? `${a}${slash}assets/${name}.js?v=${v}"` : m; });

function check() {
  const bad = [];
  for (const f of FILES) {
    if (builtFrom(f) !== sha(read(f.src), 12)) { bad.push(`${f.out} is out of date (built from another ${f.src})`); continue; }
    if (f.src.endsWith('.css')) continue;                                  // stylesheets: per template, checked below
    const v = sha(read(f.out), 10);
    for (const p of pages()) {
      const html = fs.readFileSync(path.join(ROOT, p), 'utf8');
      for (const m of html.matchAll(f.ref)) if (m[0] !== `${m[1]}${m[2]}${f.out}?v=${v}"`) { bad.push(`${p} links ${m[0]} instead of ${f.out}?v=${v}`); break; }
    }
  }
  const cssSrc = sha(read('styles.css'), 12);
  for (const p of pages()) {
    const html = fs.readFileSync(path.join(ROOT, p), 'utf8');
    const g = GROUPS.groupOf(p, html);
    const want = g ? groupCss(g) : 'styles.min.css';
    const file = path.join(ROOT, want);
    if (!fs.existsSync(file) || !fs.readFileSync(file, 'utf8').startsWith(`/*! styles.css ${cssSrc} `)) { bad.push(`${want} is out of date`); continue; }
    const v = sha(fs.readFileSync(file), 10);
    for (const m of html.matchAll(CSS_REF)) if (m[0] !== `${m[1]}${m[2]}${want}?v=${v}"`) { bad.push(`${p} links ${m[0]} instead of ${want}?v=${v}`); break; }
    if (versionJs(html) !== html) bad.push(`${p} links an assets/*.js without its current ?v=`);
  }
  const index = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  if (!/<style id="critical-css">[\s\S]*?<\/style>/.test(index)) {
    bad.push('index.html missing <style id="critical-css">');
  }
  if (!/styles\.home\.min\.css\?v=[^"]+"[^>]*media="print"/.test(index) && !/media="print"[^>]*href="[^"]*styles\.home\.min\.css/.test(index)) {
    bad.push('index.html full CSS link is not async (media=print)');
  }
  if (!/<noscript>\s*<link rel="stylesheet" href="\/?styles\.home\.min\.css\?v=[^"]+/.test(index)) {
    bad.push('index.html missing noscript full CSS fallback');
  }
  if (!/<script src="assets\/async-css\.js(?:\?v=[0-9a-f]+)?"><\/script>/.test(index)) {
    bad.push('index.html missing assets/async-css.js (CSP-safe media=all switch)');
  }
  if (bad.length) { console.error(bad.join('\n') + '\n-> run: node _ops/build-min.js'); process.exit(1); }
  console.log('styles.min.css and script.min.js are up to date, and every page links them.');
}

async function build() {
  let CleanCSS, terser;
  try { CleanCSS = require('clean-css'); terser = require('terser'); } catch (e) {
    console.error('clean-css / terser are missing. Install them outside the site:  npm install --prefix ../kobg-tools clean-css terser\n' +
      'then run:  NODE_PATH=../kobg-tools/node_modules node _ops/build-min.js');
    process.exit(1);
  }
  const versions = {};
  for (const f of FILES) {
    const source = read(f.src);
    let code, map;
    if (f.src.endsWith('.css')) {
      // whitespace and comments only: rules, selectors and values stay as written (checked rule by rule in Chrome's CSS
      // parser; the one rewrite left is "0px"/"0%" -> "0" where a bare 0 is valid, never inside calc/min/max/clamp).
      // The value rewrites minifiers do by default gain ~0.1 KB gzipped here and broke things: lightningcss drops
      // -webkit-backdrop-filter (Safari < 18 needs it); clean-css's full level 1 drops the 0.01ms reduced-motion durations
      const r = new CleanCSS({ level: { 1: { all: false, removeWhitespace: true, selectorsSortingMethod: 'none' } }, inline: false, rebase: false, sourceMap: true })
        .minify({ [f.src]: { styles: source.toString() } });
      if (r.errors.length) throw new Error(r.errors.join('\n'));
      r.warnings.forEach((w) => console.warn(`  ${f.src}: ${w}`));
      code = r.styles;
      map = JSON.parse(r.sourceMap.toString());
    } else {
      // default compress/mangle: top-level names (used by other scripts and by _ops tests) are kept as they are
      const r = await terser.minify(source.toString(), { compress: true, mangle: true, sourceMap: { filename: f.out } });
      code = r.code;
      map = JSON.parse(r.map);
    }
    map.file = f.out; map.sources = [f.src]; delete map.sourcesContent;          // the readable source is published next to it
    map.mappings = ';' + map.mappings;                                              // the stamp line comes first
    const tail = f.src.endsWith('.css') ? `\n/*# sourceMappingURL=${f.out}.map */\n` : `\n//# sourceMappingURL=${f.out}.map\n`;
    const out = `${stamp(f)}\n${code}${tail}`;
    fs.writeFileSync(path.join(ROOT, f.out), out);
    fs.writeFileSync(path.join(ROOT, f.out + '.map'), JSON.stringify(map));
    versions[f.out] = sha(out, 10);
    console.log(`${f.src} ${Math.round(source.length / 1024)} KB -> ${f.out} ${Math.round(out.length / 1024)} KB`);
  }
  // per-template stylesheets (audit M5), cut from the complete minified CSS
  const fullOut = fs.readFileSync(path.join(ROOT, 'styles.min.css'), 'utf8');
  const fullCode = fullOut.replace(/^\/\*![^\n]*\n/, '').replace(/\n\/\*# sourceMappingURL=[^*]*\*\/\n?$/, '');
  const cut = await GROUPS.build(ROOT, fullCode, pages());
  const cssStamp = stamp(FILES[0]).replace(' - built by', ' - template stylesheet built by');
  for (const [g, css] of Object.entries(cut)) {
    const out = `${cssStamp}\n${css}\n`;
    fs.writeFileSync(path.join(ROOT, groupCss(g)), out);
    versions[groupCss(g)] = sha(out, 10);
    console.log(`  ${groupCss(g)} ${Math.round(out.length / 1024)} KB`);
  }
  const criticalPath = path.join(ROOT, 'assets/critical-home.css');
  if (!fs.existsSync(criticalPath)) {
    console.error('missing assets/critical-home.css (required for homepage critical CSS)');
    process.exit(1);
  }
  const criticalSrc = fs.readFileSync(criticalPath, 'utf8');
  const criticalMin = new CleanCSS({ level: { 1: { all: false, removeWhitespace: true, selectorsSortingMethod: 'none' } }, inline: false, rebase: false })
    .minify(criticalSrc);
  if (criticalMin.errors.length) throw new Error(criticalMin.errors.join('\n'));
  criticalMin.warnings.forEach((w) => console.warn(`  critical-home.css: ${w}`));
  const criticalCss = criticalMin.styles.replace(/<\/style/gi, '<\\/style');
  console.log(`critical-home.css ${Math.round(criticalSrc.length / 1024)} KB -> inline ${Math.round(criticalCss.length / 1024)} KB`);

  let changed = 0;
  for (const p of pages()) {
    const file = path.join(ROOT, p);
    const before = fs.readFileSync(file, 'utf8');
    let html = before;
    for (const f of FILES) if (!f.src.endsWith('.css')) html = html.replace(f.ref, (m, a, slash) => `${a}${slash}${f.out}?v=${versions[f.out]}"`);
    const g = GROUPS.groupOf(p, html);
    const css = g && versions[groupCss(g)] ? groupCss(g) : 'styles.min.css';
    html = html.replace(CSS_REF, (m, a, slash) => `${a}${slash}${css}?v=${versions[css]}"`);
    if (p === 'index.html') html = injectHomeCritical(html, criticalCss, css, versions[css]);
    html = versionJs(html);
    if (html !== before) { fs.writeFileSync(file, html); changed++; }
  }
  console.log(`${changed} page(s) now link the new build.`);
}

/** Inline critical CSS + async full stylesheet on homepage only. */
function injectHomeCritical(html, criticalCss, cssName, cssVer) {
  const styleBlock = `<style id="critical-css">${criticalCss}</style>`;
  if (/<style id="critical-css">[\s\S]*?<\/style>/.test(html)) {
    html = html.replace(/<style id="critical-css">[\s\S]*?<\/style>/, styleBlock);
  } else {
    html = html.replace(
      /<link[^>]*href="\/?styles(?:\.home)?\.min\.css\?v=[^"]+"[^>]*>/,
      (m) => `${styleBlock}\n  ${m}`
    );
  }
  const asyncBlock =
    `<link rel="stylesheet" href="${cssName}?v=${cssVer}" media="print">\n` +
    `  <script src="assets/async-css.js"></script>\n` +
    `  <noscript><link rel="stylesheet" href="${cssName}?v=${cssVer}"></noscript>`;
  if (/assets\/async-css\.js/.test(html) || /media="print"[^>]*styles(?:\.home)?\.min\.css/.test(html) || /styles(?:\.home)?\.min\.css\?v=[^"]+"[^>]*media="print"/.test(html)) {
    html = html.replace(
      /<link[^>]*styles(?:\.home)?\.min\.css\?v=[^"]+"[^>]*(?:media="print"[^>]*)?>\s*(?:<script(?:\s[^>]*)?>[\s\S]*?<\/script>\s*)?(?:<script src="assets\/async-css\.js"><\/script>\s*)?(?:<noscript>\s*<link[^>]*styles(?:\.home)?\.min\.css[^>]*>\s*<\/noscript>)?/,
      asyncBlock
    );
  } else {
    html = html.replace(
      /<link rel="stylesheet" href="\/?styles(?:\.home)?\.min\.css\?v=[^"]+"\s*\/?>/,
      asyncBlock
    );
  }
  return html;
}

if (CHECK) check(); else build().catch((e) => { console.error(e); process.exit(1); });
