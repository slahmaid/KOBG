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
  if (/\/(commande|compte|merci|admin)$/.test(path)) return;

  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    // iPhone / iPad : les notifications web n'existent que si le site a été ajouté à l'écran d'accueil (iOS 16.4+).
    return;
  }
  if (Notification.permission !== 'default') return;   // déjà accepté ou déjà refusé dans le navigateur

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

  var sdkReady = null;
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
        if (Notification.permission === 'granted') save({ state: 'accepted', until: 0 });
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
