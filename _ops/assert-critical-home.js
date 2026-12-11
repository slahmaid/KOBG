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
