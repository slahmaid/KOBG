/*
 * KOBG — notifications web (OneSignal).
 * Demande discrète en deux temps : une carte du site propose les notifications ; la demande
 * d'autorisation du navigateur n'apparaît que si le visiteur clique sur « Activer ».
 * Tant que l'App ID OneSignal est le texte de remplacement ci-dessous, ce fichier ne fait rien
 * (aucun chargement de OneSignal, aucune carte, aucune erreur).
 */
(function () {
  'use strict';

  // ▼▼▼ ONESIGNAL APP ID — remplacer le texte entre guillemets par l'App ID de l'application OneSignal ▼▼▼
  var ONESIGNAL_APP_ID = '971c1c3c-9dc6-4de8-92a5-142d29df921b';
  // ▲▲▲ (format attendu : xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx) ▲▲▲

  var SDK_URL = 'https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js';
  var STORE_KEY = 'kobg-push-prompt-v1';
  var SESSION_KEY = 'kobg-push-first-seen';
  var DAY = 864e5;
  var SNOOZE_DECLINED = 30 * DAY;   // « Non merci » ou fermeture de la carte
  var SNOOZE_DISMISSED = 7 * DAY;   // carte fermée sans réponse (Échap, navigation)
  var DELAY_MS = 15000;             // jamais à l'arrivée : au moins 15 s après la première page vue
  var MIN_SCROLL = 240;             // et après un peu de lecture (défilement), ou 40 s sans défilement
  var FALLBACK_MS = 40000;

  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!UUID.test(ONESIGNAL_APP_ID)) return;            // pas encore configuré : rien ne se passe

  // Pages où la carte ne doit pas gêner (commande, compte, remerciement, administration)
  var path = location.pathname.replace(/\.html$/, '').replace(/\/$/, '');

  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    // iPhone / iPad : les notifications web n'existent que si le site a été ajouté à l'écran d'accueil (iOS 16.4+).
    return;
  }
  var excluded = /(^|\/)(commande|compte|merci|admin)$/.test(path);
  var sdkReady = null;

  // ---- Suivi du panier pour les rappels (visiteurs ayant accepté les notifications uniquement) ----
  // Étiquettes OneSignal (tags) posées sur l'abonné : cart_updated (heure de la dernière modification du panier,
  // en secondes), product_name, product_image, product_quantity, cart_count. Retirées quand le panier est vidé
  // ou quand une commande est confirmée (page merci, ou confirmation dans la page /catalog).
  // Un visiteur qui n'a pas accepté les notifications ne charge jamais OneSignal ici et n'est jamais étiqueté.
  var CART_KEY = 'kobg-cart-v1';
  var ORDER_KEY = 'kobg-last-order';
  var ORDERED_KEY = 'kobg-push-cart-ordered';   // empreinte du panier au moment de la dernière commande confirmée
  var SYNCED_KEY = 'kobg-push-cart-synced';     // empreinte du panier déjà transmise à OneSignal
  var CART_TAGS = ['cart_updated', 'product_name', 'product_image', 'product_quantity', 'cart_count'];
  var SITE_ORIGIN = 'https://knockoutboxinggear.com';

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }

  function readCart() {
    try {
      var data = JSON.parse(lsGet(CART_KEY) || '[]');
      if (!Array.isArray(data)) return [];
      return data.filter(function (it) {
        return it && it.id && it.name && isFinite(+it.price) && +it.qty > 0;
      });
    } catch (e) { return []; }
  }
  function fingerprint(cart) {
    return cart.map(function (it) { return it.id + 'x' + Math.floor(+it.qty); }).join('|');
  }
  function absUrl(u) {
    u = String(u || '').trim();
    if (!u) return '';
    if (/^https:\/\//i.test(u)) return u;
    if (/^(data:|blob:|http:\/\/)/i.test(u)) return '';
    return SITE_ORIGIN + (u.charAt(0) === '/' ? '' : '/') + u;
  }
  function cartTags(cart) {
    var first = cart[0];
    var lines = cart.length;
    var name = String(first.name).trim();
    if (lines > 1) name += ' + ' + (lines - 1) + (lines === 2 ? ' autre article' : ' autres articles');
    var count = cart.reduce(function (n, it) { return n + Math.max(1, Math.floor(+it.qty)); }, 0);
    var tags = {
      cart_updated: String(Math.floor(Date.now() / 1000)),
      product_name: name.slice(0, 200),
      product_quantity: String(Math.max(1, Math.floor(+first.qty))),
      cart_count: String(count)
    };
    var img = absUrl(first.img);
    if (img) tags.product_image = img;
    return tags;
  }

  var trackSdk = null;
  function loadTrackingSdk() {
    if (trackSdk) return trackSdk;
    if (sdkReady) { trackSdk = sdkReady; return trackSdk; }   // déjà chargé par la carte « Activer »
    trackSdk = new Promise(function (resolve, reject) {
      window.OneSignalDeferred = window.OneSignalDeferred || [];
      if (!document.querySelector('script[src="' + SDK_URL + '"]')) {
        var el = document.createElement('script');
        el.src = SDK_URL;
        el.defer = true;
        el.onerror = function () { reject(new Error('OneSignal SDK')); };
        document.head.appendChild(el);
      }
      window.OneSignalDeferred.push(async function (OneSignal) {
        try {
          var opts = { appId: ONESIGNAL_APP_ID };
          var h = location.hostname;
          if (h === 'localhost' || h === '127.0.0.1') opts.allowLocalhostAsSecureOrigin = true;
          await OneSignal.init(opts);
          resolve(OneSignal);
        } catch (e) { reject(e); }
      });
    });
    sdkReady = trackSdk;
    return trackSdk;
  }

  var tracking = false;
  var syncTimer = null;
  var syncing = Promise.resolve();
  var purchasedHere = false;   // commande confirmée sur cette page (/catalog) : ne pas réétiqueter le même panier

  function subscribed(OneSignal) {
    try {
      var ps = OneSignal.User && OneSignal.User.PushSubscription;
      return !!(ps && ps.optedIn && ps.id) && Notification.permission === 'granted';
    } catch (e) { return false; }
  }

  function orderedPrint() {
    if (purchasedHere) return fingerprint(readCart());
    return lsGet(ORDERED_KEY);
  }

  function syncCart() {
    syncing = syncing.then(function () {
      return loadTrackingSdk().then(function (OneSignal) {
        if (!subscribed(OneSignal)) return;          // pas d'abonnement actif : rien n'est envoyé
        var cart = readCart();
        var fp = fingerprint(cart);
        var ordered = orderedPrint();
        var wantTags = cart.length > 0 && fp !== ordered;
        var synced = lsGet(SYNCED_KEY);
        var current = {};
        try { current = OneSignal.User.getTags() || {}; } catch (e) {}
        if (!wantTags) {
          var has = CART_TAGS.some(function (k) { return k in current; });
          if (has || (synced && synced !== '-')) {
            OneSignal.User.removeTags(CART_TAGS);
            lsSet(SYNCED_KEY, '-');
          }
          return;
        }
        if (synced === fp && current.cart_updated) return;   // déjà transmis, panier inchangé
        var tags = cartTags(cart);
        if (!tags.product_image && 'product_image' in current) OneSignal.User.removeTags(['product_image']);
        OneSignal.User.addTags(tags);
        lsSet(SYNCED_KEY, fp);
      });
    }).catch(function () { /* OneSignal indisponible : nouvel essai à la prochaine modification ou visite */ });
    return syncing;
  }
  function scheduleSync() {
    if (!tracking) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncCart, 400);
  }

  function watchCartWrites() {
    // Le panier est écrit par script.js dans ce même onglet : l'événement « storage » ne s'y déclenche pas,
    // on observe donc les écritures de localStorage.
    try {
      var setItem = Storage.prototype.setItem;
      var removeItem = Storage.prototype.removeItem;
      var clear = Storage.prototype.clear;
      Storage.prototype.setItem = function (k, v) {
        setItem.apply(this, arguments);
        if (this === window.localStorage && k === CART_KEY) scheduleSync();
      };
      Storage.prototype.removeItem = function (k) {
        removeItem.apply(this, arguments);
        if (this === window.localStorage && k === CART_KEY) scheduleSync();
      };
      Storage.prototype.clear = function () {
        clear.apply(this, arguments);
        if (this === window.localStorage) scheduleSync();
      };
    } catch (e) {}
    window.addEventListener('storage', function (e) {
      if (e.key === CART_KEY || e.key === null) scheduleSync();
    });
  }

  function markOrdered() {
    purchasedHere = true;
    lsSet(ORDERED_KEY, fingerprint(readCart()));
    scheduleSync();
  }

  function watchOrders() {
    // Page merci : la commande est confirmée quand le récapitulatif enregistré n'est plus « en cours d'envoi ».
    // Si l'enregistrement échoue, script.js restaure le panier : il est alors réétiqueté.
    if (/(^|\/)merci$/.test(path)) {
      var check = function () {
        var o = null;
        try { o = JSON.parse(sessionStorage.getItem(ORDER_KEY) || 'null'); } catch (e) { o = null; }
        var qid = new URLSearchParams(location.search).get('commande') || '';
        if (!o || !o.orderId || (qid && o.orderId !== qid)) return false;
        var title = document.getElementById('merciTitle');
        if (title && /pas pu être enregistrée/.test(title.textContent || '')) {
          if (purchasedHere) { purchasedHere = false; lsSet(ORDERED_KEY, null); scheduleSync(); }
          return false;
        }
        if (o.pendingSend) return false;
        if (!purchasedHere) markOrdered();
        return true;
      };
      check();
      var n = 0;
      var iv = setInterval(function () { n++; check(); if (n > 120) clearInterval(iv); }, 500);
      if (window.MutationObserver && document.getElementById('merciTitle')) {
        new MutationObserver(check).observe(document.getElementById('merciTitle'), { childList: true, characterData: true, subtree: true });
      }
    }
    // /catalog : commande confirmée dans la page (étape « Merci pour votre commande »), sans passer par merci.
    var cgDone = document.getElementById('cgStep3');
    if (cgDone && window.MutationObserver) {
      var seen = !cgDone.hidden;
      new MutationObserver(function () {
        if (!cgDone.hidden && !seen) { seen = true; markOrdered(); }
        if (cgDone.hidden) seen = false;
      }).observe(cgDone, { attributes: true, attributeFilter: ['hidden'] });
    }
  }

  function startTracking() {
    if (tracking) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    tracking = true;
    watchCartWrites();
    watchOrders();
    // Panier modifié depuis la dernière commande : la commande ne bloque plus le suivi.
    var ordered = lsGet(ORDERED_KEY);
    if (ordered !== null && ordered !== fingerprint(readCart())) lsSet(ORDERED_KEY, null);
    syncCart();
  }

  if (Notification.permission === 'granted') { startTracking(); return; }
  if (Notification.permission !== 'default') return;   // déjà refusé dans le navigateur
  if (excluded) return;                                // commande, compte, merci : pas de carte

  function read() { try { return JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch (e) { return null; } }
  function save(state) { try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) {} }

  var saved = read();
  if (saved && saved.until && Date.now() < saved.until) return;
  if (saved && saved.state === 'accepted') return;

  var firstSeen = Date.now();
  try {
    var s = +sessionStorage.getItem(SESSION_KEY);
    if (s > 0) firstSeen = s; else sessionStorage.setItem(SESSION_KEY, String(firstSeen));
  } catch (e) {}

  function loadSdk() {
    if (sdkReady) return sdkReady;
    sdkReady = new Promise(function (resolve, reject) {
      window.OneSignalDeferred = window.OneSignalDeferred || [];
      var el = document.createElement('script');
      el.src = SDK_URL;
      el.defer = true;
      el.onerror = function () { reject(new Error('OneSignal SDK')); };
      document.head.appendChild(el);
      window.OneSignalDeferred.push(async function (OneSignal) {
        try {
          var opts = { appId: ONESIGNAL_APP_ID };
          var h = location.hostname;
          if (h === 'localhost' || h === '127.0.0.1') opts.allowLocalhostAsSecureOrigin = true;
          await OneSignal.init(opts);
          resolve(OneSignal);
        } catch (e) { reject(e); }
      });
    });
    return sdkReady;
  }

  var card = null;
  var answered = false;

  function overlayOpen() {
    var c = document.documentElement.classList;
    return c.contains('menu-open') || c.contains('cart-open') || !!document.querySelector('dialog[open]');
  }

  function hide(snoozeMs, state) {
    if (!card) return;
    answered = true;
    if (snoozeMs) save({ state: state, until: Date.now() + snoozeMs });
    card.classList.remove('is-on');
    var el = card;
    card = null;
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 400);
  }

  function show() {
    if (card || answered) return;
    if (document.visibilityState !== 'visible' || overlayOpen()) { setTimeout(show, 3000); return; }
    if (Notification.permission !== 'default') return;

    card = document.createElement('aside');
    card.className = 'kobg-push';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-labelledby', 'kobgPushTitle');
    card.setAttribute('aria-describedby', 'kobgPushText');
    card.innerHTML =
      '<button type="button" class="kobg-push-x" aria-label="Fermer">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>' +
      '</button>' +
      '<div class="kobg-push-head">' +
        '<span class="kobg-push-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3a6 6 0 0 0-6 6v3.2L4.5 15.5h15L18 12.2V9a6 6 0 0 0-6-6zM10 18.5a2 2 0 0 0 4 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></span>' +
        '<p class="kobg-push-title" id="kobgPushTitle">Notifications Knockout Boxing Gear</p>' +
      '</div>' +
      '<p class="kobg-push-text" id="kobgPushText">Souhaitez-vous recevoir nos notifications pour être informé des nouveautés et des actualités de la boutique&nbsp;? Vous pourrez les désactiver à tout moment.</p>' +
      '<div class="kobg-push-actions">' +
        '<button type="button" class="kobg-push-no">Non merci</button>' +
        '<button type="button" class="kobg-push-yes">Activer</button>' +
      '</div>';
    document.body.appendChild(card);

    card.querySelector('.kobg-push-no').addEventListener('click', function () { hide(SNOOZE_DECLINED, 'declined'); });
    card.querySelector('.kobg-push-x').addEventListener('click', function () { hide(SNOOZE_DECLINED, 'declined'); });
    card.addEventListener('keydown', function (e) { if (e.key === 'Escape') hide(SNOOZE_DECLINED, 'declined'); });
    card.querySelector('.kobg-push-yes').addEventListener('click', function () {
      var yes = card.querySelector('.kobg-push-yes');
      yes.disabled = true;
      // Seul ce clic déclenche la demande d'autorisation du navigateur.
      loadSdk().then(function (OneSignal) {
        return OneSignal.Notifications.requestPermission();
      }).then(function () {
        if (Notification.permission === 'granted') { save({ state: 'accepted', until: 0 }); startTracking(); }
        else save({ state: 'declined', until: Date.now() + SNOOZE_DECLINED });
        hide(0);
      }).catch(function () {
        save({ state: 'dismissed', until: Date.now() + SNOOZE_DISMISSED });
        hide(0);
      });
    });

    requestAnimationFrame(function () { requestAnimationFrame(function () { if (card) card.classList.add('is-on'); }); });
  }

  // Si le visiteur quitte la page avec la carte affichée sans répondre : on ne la remontre pas tout de suite.
  window.addEventListener('pagehide', function () {
    if (card && !answered) save({ state: 'dismissed', until: Date.now() + SNOOZE_DISMISSED });
  });

  var scrolled = (window.scrollY || 0) >= MIN_SCROLL;
  function ready() {
    var elapsed = Date.now() - firstSeen;
    return elapsed >= DELAY_MS && (scrolled || elapsed >= FALLBACK_MS);
  }
  function tick() {
    if (answered || card) return;
    if (ready()) { show(); return; }
    setTimeout(tick, 1000);
  }
  window.addEventListener('scroll', function () {
    if ((window.scrollY || 0) >= MIN_SCROLL) scrolled = true;
  }, { passive: true });
  setTimeout(tick, Math.max(0, DELAY_MS - (Date.now() - firstSeen)));
})();
