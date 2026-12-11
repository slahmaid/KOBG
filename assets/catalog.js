/* KOBG - /catalog : standalone ad-landing page (not in the main nav, footer or sitemap). No cart on this page.
   Grid: every in-stock colour (variant) of gants de sparring, gants de sac and protecteurs corporels is its own card
   (photo, title, price, Commander). Out-of-stock colours (no price, inStock false, or no size left) are never listed.
   Commander opens the order sheet: 1 product (photos, colours, sizes, quantity, key info) -> 2 order form (the SAME
   form, rules and order server as commande, wired by script.js through window.KOBG_CG) -> 3 thank-you receipt with the
   automatic giveaway entry confirm. Data: window.KOBG_SEARCH (prices, sizes, stock) and window.KOBG_CATALOG_DATA
   (assets/catalog-data.js: product page photos and key info, built by _ops/build-catalog-data.js).
   Load BEFORE script.min.js (script.js reads window.KOBG_CG at load). Same-origin file: the CSP forbids inline scripts. */
(function () {
  'use strict';
  // Also loaded by _ops/build-catalog-html.js (Node), which writes the same grid into catalog.html so the page paints
  // without waiting for this file (audit H3, mobile LCP). In the browser the pre-rendered grid is kept when it matches.
  var NODE = typeof module === 'object' && module && module.exports && typeof document === 'undefined';
  var root = NODE ? null : document.getElementById('cgRoot');
  var data = window.KOBG_SEARCH;
  if ((!NODE && !root) || !Array.isArray(data) || !data.length) return;
  var INFO = window.KOBG_CATALOG_DATA || {};
  var MAX_QTY = 10;
  var SW = {
    'Noir': '#141414', 'Blanc': '#f2f2f2', 'Rouge': '#c8102e', 'Bleu': '#1f3f9c', 'Or': '#c9a227', 'Argent': '#b8bcc2',
    'Vert': '#1e8f4e', 'Néon': '#c6f000',
    'Noir/Rouge': 'linear-gradient(135deg, #141414 50%, #c8102e 50%)',
    'Noir/Bleu': 'linear-gradient(135deg, #141414 50%, #1f3f9c 50%)',
    'Noir/Or': 'linear-gradient(135deg, #141414 50%, #c9a227 50%)',
    'Vert/Noir': 'linear-gradient(135deg, #1e8f4e 50%, #141414 50%)',
    'Bleu/Argent': 'linear-gradient(135deg, #1f3f9c 50%, #b8bcc2 50%)',
    'Vert/Or': 'linear-gradient(135deg, #1e8f4e 50%, #c9a227 50%)',
    'Rouge/Argent': 'linear-gradient(135deg, #c8102e 50%, #b8bcc2 50%)',
    'Blanc/Or': 'linear-gradient(135deg, #f2f2f2 50%, #c9a227 50%)',
    'Rouge/Blanc/Bleu': 'linear-gradient(135deg, #c8102e 0% 33%, #f2f2f2 33% 67%, #1f3f9c 67% 100%)'
  };
  var ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="miter"/></svg>';
  var CHEV_L = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var CHEV_R = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var MINUS_I = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
  var PLUS_I = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';

  var esc = function (v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var slug = function (s) { return String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); };
  var sizeSlug = function (s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-'); };   // same as script.js (order line ids)
  var fmt = function (n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + '\u00a0DH'; };
  var nbsp = function (s) { return esc(s).replace(/ /g, '&nbsp;'); };
  var px = function (ev, params) { try { if (typeof window.fbq === 'function') window.fbq('track', ev, params || {}); } catch (e) { /* pixel blocked */ } };
  var pxCustom = function (ev, params) { try { if (typeof window.fbq === 'function') window.fbq('trackCustom', ev, params || {}); } catch (e) { /* pixel blocked */ } };
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var CATS = [
    { key: 'Gants de sparring', id: 'gants-de-sparring', label: 'Gants de sparring' },
    { key: 'Gants de sac', id: 'gants-de-sac', label: 'Gants de sac' },
    { key: 'Protecteur corporel', id: 'protecteurs-corporels', label: 'Protecteurs corporels' }
  ];
  var freeSizes = function (v) { var so = v.soldOut || []; return (v.sizes || []).filter(function (s) { return so.indexOf(s) < 0; }); };
  var orderable = function (v) {
    if (!(+v.price > 0) || v.inStock === false) return false;
    return (v.sizes || []).length ? freeSizes(v).length > 0 : true;
  };

  // models (for the colour switch in the sheet) hold their in-stock colours only
  var models = [], byKey = {}, variants = [];
  data.forEach(function (p) {
    if (!orderable(p)) return;
    var cat = null;
    for (var i = 0; i < CATS.length; i++) if (CATS[i].key === p.coll) cat = CATS[i];
    if (!cat) return;
    var k = p.coll + '|' + p.short;
    if (!byKey[k]) { byKey[k] = { id: slug(p.short), cat: cat, short: p.short, variants: [] }; models.push(byKey[k]); }
    var m = byKey[k];
    var v = { p: p, m: m, id: p.id, name: p.name, short: p.short, colour: p.colour, price: +p.price, img: p.img, url: p.url, free: freeSizes(p), sized: (p.sizes || []).length > 0 };
    m.variants.push(v);
  });
  models.forEach(function (m) { m.variants.forEach(function (v) { variants.push(v); }); });
  var byId = {};
  variants.forEach(function (v) { byId[v.id] = v; });

  var picture = function (src, alt, attrs) {
    var avif = /\.jpg$/.test(src) ? src.replace(/\.jpg$/, '.avif') : '';
    return '<picture>' + (avif ? '<source type="image/avif" srcset="' + esc(avif) + '">' : '') +
      '<img src="' + esc(src) + '" alt="' + esc(alt) + '" ' + (attrs || '') + ' decoding="async" draggable="false"></picture>';
  };
  // grid cards: 360/640/720 px copies (assets/p/<name>-s / -m; audit L7), when build-catalog-data.js found them
  var CARD_SIZES = '(max-width: 600px) 47vw, (max-width: 860px) 31vw, (max-width: 1060px) 23vw, (max-width: 1800px) 18vw, 330px';
  var cardPicture = function (v, alt, attrs) {
    var d = INFO[v.id];
    if (!(d && d.s)) return picture(v.img, alt, attrs);
    var b = v.img.replace(/\.jpg$/, '');
    var set = function (ext) { return esc(b + '-s.' + ext) + ' 360w, ' + esc(b + '-m.' + ext) + ' 640w, ' + esc(b + '.' + ext) + ' 720w'; };
    return '<picture><source type="image/avif" srcset="' + set('avif') + '" sizes="' + CARD_SIZES + '">' +
      '<img src="' + esc(v.img) + '" srcset="' + set('jpg') + '" sizes="' + CARD_SIZES + '" alt="' + esc(alt) + '" ' + (attrs || '') + ' decoding="async" draggable="false"></picture>';
  };
  var gallery = function (v) {
    var d = INFO[v.id];
    var g = d && d.g && d.g.length ? d.g.slice() : [];
    if (!g.length && v.img) g.push(v.img);
    return { list: g, avif: !d || d.avif !== false };
  };

  // ---------- grid ----------
  var html = '', counts = {}, num = 0;
  CATS.forEach(function (c) {
    var list = variants.filter(function (v) { return v.m.cat.id === c.id; });
    if (!list.length) return;
    var nModels = models.filter(function (m) { return m.cat.id === c.id; }).length;
    counts[c.id] = { products: list.length, models: nModels };
    num++;
    html += '<section class="cg-group" id="' + c.id + '" data-cat="' + c.id + '" aria-labelledby="' + c.id + '-h">' +
      '<header class="cg-group-head cg-reveal">' +
        '<p class="cg-group-meta"><span class="cg-group-num">0' + num + '</span><span class="cg-group-line" aria-hidden="true"></span>' +
        '<span class="cg-group-n">' + list.length + ' produit' + (list.length > 1 ? 's' : '') + ' en stock</span></p>' +
        '<h2 class="cg-group-h" id="' + c.id + '-h">' + esc(c.label) + '</h2>' +
      '</header><div class="cg-grid">' +
      list.map(function (v) {
        return '<article class="cg-card cg-reveal" id="cg-' + esc(v.id) + '" data-vid="' + esc(v.id) + '">' +
          '<button type="button" class="cg-media" data-open tabindex="-1" aria-hidden="true"><span class="cg-pic">' +
            cardPicture(v, v.name + ' ' + v.colour, 'width="720" height="900" loading="lazy"') + '</span></button>' +
          '<div class="cg-body">' +
            '<h3 class="cg-name"><button type="button" class="cg-link" data-open aria-haspopup="dialog">' + esc(v.short) +
              '<span class="cg-name-c">' + esc(v.colour) + '</span></button></h3>' +
            '<p class="cg-price"><strong>' + fmt(v.price) + '</strong></p>' +
            '<button type="button" class="cg-order" data-open aria-haspopup="dialog" aria-label="Commander ' + esc(v.short + ' ' + v.colour) + '"><span>Commander</span>' + ARROW + '</button>' +
          '</div></article>';
      }).join('') + '</div></section>';
  });
  // signature of the grid: equal to data-sig on #cgRoot when catalog.html already holds this exact grid
  var sig = (function (s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36) + '-' + s.length; })(html);
  if (NODE) { module.exports = { html: html, sig: sig, counts: counts }; return; }
  if (root.getAttribute('data-sig') !== sig) { root.innerHTML = html; root.setAttribute('data-sig', sig); }
  [].forEach.call(document.querySelectorAll('[data-cat-n]'), function (el) {
    var c = counts[el.getAttribute('data-cat-n')];
    if (c) el.textContent = c.products + ' produit' + (c.products > 1 ? 's' : '');
  });
  window.KOBG_CATALOG = { variants: variants.map(function (v) { return v.id; }), models: models.length, counts: counts };

  // scroll reveals (content stays visible without JS / with reduced motion)
  if (!reduce && 'IntersectionObserver' in window) {
    // already on screen (pre-rendered, painted before this file ran): shown as they are, never faded out and back in
    var vh = window.innerHeight || 800;
    [].forEach.call(document.querySelectorAll('.cg-reveal'), function (el) { if (el.getBoundingClientRect().top < vh) el.classList.add('is-in'); });
    document.documentElement.classList.add('cg-anim');
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (en) { if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); } });
    }, { rootMargin: '0px 0px -40px 0px', threshold: 0.01 });
    [].forEach.call(document.querySelectorAll('.cg-reveal'), function (el, i) {
      if (el.classList.contains('is-in')) return;
      if (el.classList.contains('cg-card')) el.style.setProperty('--d', ((i % 2) * 90) + 'ms');
      io.observe(el);
    });
  }
  document.addEventListener('DOMContentLoaded', function () {
    pxCustom('ViewCategory', { content_name: 'Catalog', content_category: 'Catalog', content_type: 'product' });
  });

  // ---------- order sheet ----------
  var dlg = document.getElementById('cgSheet');
  var hasDialog = !!(dlg && window.HTMLDialogElement && typeof dlg.showModal === 'function');
  root.addEventListener('click', function (e) {
    var b = e.target.closest('[data-open]');
    if (!b) return;
    var card = b.closest('.cg-card');
    var v = card && byId[card.getAttribute('data-vid')];
    if (!v) return;
    if (!hasDialog) { location.href = v.url; return; }   // very old browsers: the product page has its own order form
    open(v, b);
  });
  if (!hasDialog) return;

  var H = null;                                   // helpers from script.js (formatDH, phonePretty, …), set by ready()
  var st = { v: null, size: '', qty: 1, step: 1 };
  var $ = function (id) { return document.getElementById(id); };
  var body = $('cgBody'), s1 = $('cgStep1'), s2 = $('cgStep2'), s3 = $('cgStep3');
  var seenVC = {}, seenATC = {}, seenIC = {};
  var lastFocus = null, closing = 0;

  var item = function () {
    var v = st.v;
    if (!v || (v.sized && v.free.indexOf(st.size) < 0)) return null;
    var q = Math.max(1, Math.min(MAX_QTY, st.qty | 0));
    return { id: v.sized ? v.id + '--' + sizeSlug(st.size) : v.id, name: v.name, colour: v.colour, size: v.sized ? st.size : '',
      qty: q, unitPrice: v.price, lineTotal: q * v.price };
  };
  var pxItem = function (it) {
    return { content_ids: [it.id], content_name: [it.name, it.colour, it.size].filter(Boolean).join(' '), content_type: 'product',
      contents: [{ id: it.id, quantity: it.qty, item_price: it.unitPrice }], num_items: it.qty, value: it.lineTotal, currency: 'MAD' };
  };
  var viewContent = function (v) {
    if (seenVC[v.id]) return;
    seenVC[v.id] = 1;
    px('ViewContent', { content_ids: [v.id], content_name: v.name + ' ' + v.colour, content_type: 'product', value: v.price, currency: 'MAD' });
  };

  // --- step 1: product ---
  function renderProduct(keepScroll) {
    var v = st.v, m = v.m, gal = gallery(v), d = INFO[v.id] || {};
    var top = body.scrollTop;
    var slides = gal.list.map(function (src, i) {
      return '<li class="cg-car-slide" id="cgSlide' + i + '" role="group" aria-roledescription="photo" aria-label="Photo ' + (i + 1) + ' sur ' + gal.list.length + '">' +
        picture(src, v.name + ' ' + v.colour + ' — photo ' + (i + 1), 'width="1000" height="1000"' + (i ? ' loading="lazy"' : ' fetchpriority="high"')) + '</li>';
    }).join('');
    var multi = gal.list.length > 1;
    var sw = m.variants.length > 1 ? '<div class="cg-opt"><p class="cg-opt-h">Couleur <strong>' + esc(v.colour) + '</strong></p><div class="cg-sws" role="group" aria-label="Couleur">' +
      m.variants.map(function (x) {
        return '<button type="button" class="cg-sw" data-sw="' + esc(x.id) + '" style="--sw:' + (SW[x.colour] || '#ddd') + '" aria-pressed="' + (x === v) + '" aria-label="' + esc(x.colour) + '" title="' + esc(x.colour) + '"></button>';
      }).join('') + '</div></div>' : '<div class="cg-opt"><p class="cg-opt-h">Couleur <strong>' + esc(v.colour) + '</strong></p></div>';
    var sizes = v.sized ? '<fieldset class="cg-opt cg-sizes" id="cgSizes"><legend class="cg-opt-h">Taille <strong>' + esc(st.size || '') + '</strong></legend><div class="cg-size-list">' +
      v.free.map(function (s) {
        return '<label class="cg-size-btn"><input type="radio" name="cgSize" value="' + esc(s) + '"' + (s === st.size ? ' checked' : '') + '><span>' + nbsp(s) + '</span></label>';
      }).join('') + '</div><p class="cg-err" id="cgSizeErr" role="alert" hidden>Choisissez une taille pour continuer.</p></fieldset>' : '';
    var keys = (d.keys || []).filter(function (k) { return k[1] || k[0]; });
    var info = (d.lead || keys.length) ? '<div class="cg-keys"><p class="cg-opt-h">L’essentiel</p>' + (d.lead ? '<p class="cg-lead">' + esc(d.lead) + '</p>' : '') +
      (keys.length ? '<ul>' + keys.map(function (k) { return '<li>' + (k[0] ? '<strong>' + esc(k[0]) + '</strong> ' : '') + esc(k[1]) + '</li>'; }).join('') + '</ul>' : '') + '</div>' : '';
    s1.innerHTML =
      '<div class="cg-p">' +
        '<div class="cg-car" role="region" aria-roledescription="carrousel" aria-label="Photos ' + esc(v.short + ' ' + v.colour) + '">' +
          '<ul class="cg-car-track" id="cgTrack" tabindex="0" aria-label="Faites glisser pour voir les photos">' + slides + '</ul>' +
          (multi ? '<button type="button" class="cg-car-arrow cg-car-prev" data-car="-1" aria-label="Photo précédente">' + CHEV_L + '</button>' +
            '<button type="button" class="cg-car-arrow cg-car-next" data-car="1" aria-label="Photo suivante">' + CHEV_R + '</button>' +
            '<div class="cg-car-dots" role="group" aria-label="Choisir une photo">' + gal.list.map(function (_, i) {
              return '<button type="button" class="cg-dot" data-dot="' + i + '" aria-label="Photo ' + (i + 1) + '"' + (i ? '' : ' aria-current="true"') + '></button>';
            }).join('') + '</div>' : '') +
        '</div>' +
        '<div class="cg-p-info">' +
          '<p class="cg-eyebrow"><span>Rival</span> ' + esc(m.cat.label) + '</p>' +
          '<h3 class="cg-sh-h cg-p-name">' + esc(v.short) + ' <span>' + esc(v.colour) + '</span></h3>' +
          '<p class="cg-p-price"><strong>' + fmt(v.price) + '</strong><span>Livraison gratuite · Paiement à la livraison</span></p>' +
          sw + sizes +
          '<div class="cg-opt"><p class="cg-opt-h" id="cgQtyH">Quantité</p><div class="cg-qty" role="group" aria-labelledby="cgQtyH">' +
            '<button type="button" class="cg-qty-btn" data-step="-1" aria-label="Diminuer la quantité">' + MINUS_I + '</button>' +
            '<output class="cg-qty-val" id="cgQty" aria-live="polite">' + st.qty + '</output>' +
            '<button type="button" class="cg-qty-btn" data-step="1" aria-label="Augmenter la quantité">' + PLUS_I + '</button></div></div>' +
          info +
          '<p class="cg-more"><a href="' + esc(v.url) + '" target="_blank" rel="noopener">Voir la fiche produit complète</a></p>' +
        '</div>' +
      '</div>' +
      '<div class="cg-cta"><p class="cg-cta-total"><span>Total</span><strong id="cgCtaTotal">' + fmt(v.price * st.qty) + '</strong></p>' +
        '<button type="button" class="cg-next" id="cgContinue"><span>Continuer</span>' + ARROW + '</button></div>';
    $('cgSheetTitle').textContent = 'Commander ' + v.short + ' ' + v.colour;
    setupCarousel();
    if (keepScroll) body.scrollTop = top;
  }
  function setupCarousel() {
    var track = $('cgTrack');
    if (!track) return;
    var dots = s1.querySelectorAll('.cg-dot');
    var n = track.children.length;
    var idx = function () { return Math.round(track.scrollLeft / Math.max(1, track.clientWidth)); };
    var paint = function () {
      var i = idx();
      [].forEach.call(dots, function (d, k) { if (k === i) d.setAttribute('aria-current', 'true'); else d.removeAttribute('aria-current'); });
      var p = s1.querySelector('.cg-car-prev'), nx = s1.querySelector('.cg-car-next');
      if (p) p.disabled = i <= 0;
      if (nx) nx.disabled = i >= n - 1;
    };
    var raf = 0;
    track.addEventListener('scroll', function () { cancelAnimationFrame(raf); raf = requestAnimationFrame(paint); }, { passive: true });
    track.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); go(idx() + (e.key === 'ArrowRight' ? 1 : -1)); }
    });
    paint();
  }
  function go(i) {
    var track = $('cgTrack');
    if (!track) return;
    i = Math.max(0, Math.min(track.children.length - 1, i));
    track.scrollTo({ left: i * track.clientWidth, behavior: reduce ? 'auto' : 'smooth' });
  }
  function needSize() {
    var err = $('cgSizeErr'), box = $('cgSizes');
    if (!err) return;
    err.hidden = false;
    box.classList.remove('is-error'); void box.offsetWidth; box.classList.add('is-error');
    box.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    var first = box.querySelector('input');
    if (first) first.focus({ preventScroll: true });
  }
  s1.addEventListener('click', function (e) {
    var t;
    if ((t = e.target.closest('[data-car]'))) { var tr = $('cgTrack'); go(Math.round(tr.scrollLeft / tr.clientWidth) + (+t.getAttribute('data-car'))); return; }
    if ((t = e.target.closest('[data-dot]'))) { go(+t.getAttribute('data-dot')); return; }
    if ((t = e.target.closest('[data-sw]'))) {
      var nv = byId[t.getAttribute('data-sw')];
      if (!nv || nv === st.v) return;
      st.v = nv;
      if (nv.sized) { if (nv.free.indexOf(st.size) < 0) st.size = nv.free.length === 1 ? nv.free[0] : ''; } else st.size = '';
      renderProduct(true);
      var again = s1.querySelector('[data-sw="' + nv.id + '"]');
      if (again) again.focus({ preventScroll: true });
      viewContent(nv);
      px('CustomizeProduct', { content_ids: [nv.id], content_name: nv.name + ' ' + nv.colour, content_type: 'product', value: nv.price, currency: 'MAD' });
      return;
    }
    if ((t = e.target.closest('.cg-qty-btn'))) {
      st.qty = Math.max(1, Math.min(MAX_QTY, st.qty + (+t.getAttribute('data-step'))));
      $('cgQty').textContent = st.qty;
      $('cgCtaTotal').textContent = fmt(st.v.price * st.qty);
      return;
    }
    if (e.target.closest('#cgContinue')) {
      var it = item();
      if (!it) { needSize(); return; }
      var k = it.id + '|' + it.qty;
      if (!seenATC[k]) { seenATC[k] = 1; px('AddToCart', pxItem(it)); }   // the shopper confirmed product, size and quantity
      setStep(2);
    }
  });
  s1.addEventListener('change', function (e) {
    if (e.target.name !== 'cgSize') return;
    st.size = e.target.value;
    var lg = s1.querySelector('.cg-sizes legend strong');
    if (lg) lg.textContent = st.size;
    var err = $('cgSizeErr');
    if (err) err.hidden = true;
    $('cgSizes').classList.remove('is-error');
    px('CustomizeProduct', { content_ids: [st.v.id], content_name: [st.v.name, st.v.colour, st.size].join(' '), content_type: 'product', value: st.v.price, currency: 'MAD' });
  });

  // --- step 2: summary + order form ---
  function renderSummary() {
    var it = item(), v = st.v;
    var t = H && H.calcTotals ? H.calcTotals(it.lineTotal) : { sub: it.lineTotal, shipping: 0, total: it.lineTotal };
    $('cgSum').innerHTML =
      '<p class="cg-opt-h">Récapitulatif</p>' +
      '<div class="cg-sum-item">' + picture(v.img, '', 'width="720" height="900"') +
        '<div><p class="cg-sum-name">' + esc(v.short) + '</p>' +
        '<p class="cg-sum-var">' + esc([v.colour, it.size].filter(Boolean).join(' · ')) + '</p>' +
        '<p class="cg-sum-q">' + it.qty + ' × ' + fmt(it.unitPrice) + '</p></div>' +
        '<strong class="cg-sum-line">' + fmt(it.lineTotal) + '</strong></div>' +
      '<dl class="cg-sum-rows">' +
        '<div><dt>Sous-total</dt><dd>' + fmt(t.sub) + '</dd></div>' +
        '<div><dt>Livraison</dt><dd>' + (t.shipping ? fmt(t.shipping) : 'Gratuite') + '</dd></div>' +
        '<div><dt>Paiement</dt><dd>À la livraison, en espèces</dd></div>' +
        '<div class="cg-sum-total"><dt>Total à payer à la livraison</dt><dd>' + fmt(t.total) + '</dd></div>' +
      '</dl>';
    var k = it.id + '|' + it.qty;
    if (!seenIC[k]) { seenIC[k] = 1; px('InitiateCheckout', pxItem(it)); }
  }

  // --- step 3: receipt ---
  function done(order) {
    var f = (H && H.formatDH) || fmt;
    var tel = H && H.phonePretty ? H.phonePretty(order.telephone || '') : (order.telephone || '');
    var when = '';
    try { when = new Date(order.date || Date.now()).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' }); } catch (e) { when = ''; }
    var items = (order.items || []).map(function (x) {
      return '<li><span><strong>' + esc(x.name) + '</strong><small>' + esc([x.colour, x.size].filter(Boolean).join(' · ')) + '</small></span>' +
        '<span class="cg-r-q">' + esc(x.qty) + ' × ' + f(+x.unitPrice || 0) + '</span><strong>' + f(+x.lineTotal || 0) + '</strong></li>';
    }).join('');
    $('cgReceipt').innerHTML =
      (order.test ? '<p class="cg-test">Mode test : cette commande n’a été envoyée à personne.</p>' : '') +
      '<div class="cg-r-top"><div><p class="cg-opt-h">N° de commande</p><p class="cg-r-id" id="cgOrderId">' + esc(order.orderId) + '</p></div>' +
        (when ? '<div><p class="cg-opt-h">Date</p><p class="cg-r-date">' + esc(when) + '</p></div>' : '') + '</div>' +
      '<ul class="cg-r-items">' + items + '</ul>' +
      '<dl class="cg-sum-rows">' +
        '<div><dt>Sous-total</dt><dd>' + f(+order.subtotal || 0) + '</dd></div>' +
        (order.discount ? '<div><dt>Réduction</dt><dd>-' + f(+order.discount) + '</dd></div>' : '') +
        '<div><dt>Livraison</dt><dd>' + (order.delivery ? f(+order.delivery) : 'Gratuite') + '</dd></div>' +
        (order.points ? '<div><dt>Points fidélité</dt><dd>-' + f(+order.points) + '</dd></div>' : '') +
        '<div class="cg-sum-total"><dt>À payer à la livraison</dt><dd>' + f(+order.total || 0) + '</dd></div>' +
      '</dl>' +
      '<dl class="cg-r-cust">' +
        [['Nom', order.nom], ['Téléphone', tel], ['Ville de livraison', order.ville], ['Paiement', 'À la livraison, en espèces, au livreur']]
          .filter(function (r) { return r[1]; }).map(function (r) { return '<div><dt>' + r[0] + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('') +
      '</dl>' +
      '<ol class="cg-r-next">' +
        '<li><strong>Nous vous appelons</strong> pour confirmer votre commande et votre adresse (du lundi au vendredi, de 9&nbsp;h à 19&nbsp;h).</li>' +
        '<li><strong>Expédition sous 24 à 48&nbsp;h</strong> après confirmation, livraison sous 24 à 72&nbsp;h selon votre ville.</li>' +
        '<li><strong>Paiement à la livraison</strong>&nbsp;: préparez le montant exact pour le livreur.</li>' +
      '</ol>';
    if (H && H.gwMerci) H.gwMerci(order.orderId); else { var gw = $('gwMerci'); if (gw) gw.hidden = true; }
    st.done = true;
    setStep(3);
  }

  // --- steps, open / close (same pattern as the refund-policy sheet, assets/refund.js) ---
  function setStep(n) {
    st.step = n;
    dlg.setAttribute('data-step', n);
    [s1, s2, s3].forEach(function (s, i) {
      s.hidden = i + 1 !== n;
      s.classList.remove('is-enter');
      if (i + 1 === n && !reduce) { void s.offsetWidth; s.classList.add('is-enter'); }
    });
    [].forEach.call(dlg.querySelectorAll('.cg-steps li'), function (li) {
      var k = +li.getAttribute('data-s');
      li.classList.toggle('is-on', k === n);
      li.classList.toggle('is-done', k < n);
      if (k === n) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
    $('cgBack').hidden = n !== 2;
    if (n === 2) { renderSummary(); if (H && H.showAlert) H.showAlert(''); }
    body.scrollTop = 0;
    var target = n === 1 ? null : (n === 2 ? s2 : s3);
    if (target) target.focus({ preventScroll: true });
  }
  function reset() {
    st = { v: null, size: '', qty: 1, step: 1 };
    $('cgReceipt').innerHTML = '';
    var gw = $('gwMerci'); if (gw) gw.hidden = true;
  }
  function open(v, trigger) {
    if (closing) { clearTimeout(closing); closing = 0; dlg.close(); }
    if (st.done) reset();
    st.v = v;
    st.size = v.sized && v.free.length === 1 ? v.free[0] : '';
    st.qty = 1;
    renderProduct(false);
    lastFocus = trigger || document.activeElement;
    dlg.classList.remove('is-out');
    if (!dlg.open) dlg.showModal();
    setStep(1);
    document.documentElement.classList.add('sheet-open');
    if (window.kobgLenis && window.kobgLenis.stop) window.kobgLenis.stop();
    $('cgClose').focus({ preventScroll: true });
    requestAnimationFrame(function () { requestAnimationFrame(function () { dlg.classList.add('is-in'); }); });
    viewContent(v);
  }
  function close() {
    if (!dlg.open || closing) return;
    var sub = dlg.querySelector('.cod-submit');
    if (sub && sub.classList.contains('is-loading')) return;     // an order is being sent
    dlg.classList.remove('is-in'); dlg.classList.add('is-out');
    panel.style.transform = '';
    closing = setTimeout(function () { dlg.close(); }, reduce ? 0 : 300);
  }
  var panel = dlg.querySelector('.cg-panel');
  $('cgClose').addEventListener('click', close);
  $('cgDoneClose').addEventListener('click', close);
  $('cgBack').addEventListener('click', function () { setStep(1); var c = $('cgContinue'); if (c) c.focus({ preventScroll: true }); });
  dlg.addEventListener('click', function (e) { if (e.target === dlg) close(); });
  dlg.addEventListener('cancel', function (e) { e.preventDefault(); close(); });
  dlg.addEventListener('close', function () {
    clearTimeout(closing); closing = 0;
    dlg.classList.remove('is-in', 'is-out');
    document.documentElement.classList.remove('sheet-open');
    if (window.kobgLenis && window.kobgLenis.start) window.kobgLenis.start();
    if (st.done) reset();
    if (lastFocus && lastFocus.isConnected) lastFocus.focus({ preventScroll: true });
  });
  // focus trap (showModal already makes the page inert; this keeps Tab cycling inside the sheet)
  dlg.addEventListener('keydown', function (e) {
    if (e.key !== 'Tab') return;
    var f = [].filter.call(dlg.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([tabindex="-1"]), output, [tabindex="0"]'),
      function (el) { return el.offsetParent !== null && !el.closest('[hidden]') && el.tabIndex >= 0 && el.tagName !== 'OUTPUT'; });
    if (!f.length) return;
    var first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  // drag the handle down to close (touch)
  (function () {
    var head = dlg.querySelector('.cg-sh-head'), y0 = null, dy = 0;
    head.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' || e.target.closest('button')) return;
      y0 = e.clientY; dy = 0; panel.style.transition = 'none';
      head.setPointerCapture(e.pointerId);
    });
    head.addEventListener('pointermove', function (e) {
      if (y0 == null) return;
      dy = Math.max(0, e.clientY - y0);
      panel.style.transform = 'translateY(' + dy + 'px)';
    });
    var end = function () {
      if (y0 == null) return;
      y0 = null; panel.style.transition = '';
      if (dy > 110) close(); else panel.style.transform = '';
    };
    head.addEventListener('pointerup', end);
    head.addEventListener('pointercancel', end);
  })();

  // bridge for script.js (it owns the order form: validation, order number, send, Purchase)
  window.KOBG_CG = {
    item: function () { return st.step >= 2 ? item() : null; },
    ready: function (helpers) { H = helpers; },
    done: done
  };
})();
