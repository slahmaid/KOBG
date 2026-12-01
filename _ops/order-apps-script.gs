/* Knockout Boxing Gear — commandes (paiement à la livraison) + API du panneau admin (admin).
   Google Apps Script web app, rattaché au Google Sheet des commandes. Mise en place : _ops/README.md.

   Propriétés du script (Paramètres du projet › Propriétés du script) :
     ADMIN_KEY       clé du panneau admin, 12 caractères minimum (ou lancez generateAdminKey() une fois)
     NOTIFY_EMAIL    facultatif : remplace l'adresse qui reçoit un e-mail à chaque nouvelle commande
                     (par défaut : constante NOTIFY_EMAIL ci-dessous, info@knockoutboxinggear.com)
     SPREADSHEET_ID  facultatif : seulement si le script n'est PAS ouvert depuis le Google Sheet
     META_CAPI_TOKEN facultatif : jeton « API Conversions » du Meta Pixel (Gestionnaire d'évènements › Paramètres ›
                     API Conversions › Générer un jeton). Présent : chaque commande est aussi signalée à Meta par le
                     serveur (évènement Purchase, même identifiant que celui du navigateur : compté une seule fois).
     META_TEST_CODE  facultatif : code « Tester les évènements » (TEST12345), le temps de vérifier ; à retirer ensuite

   Security model (the site is static, so everything that matters is enforced here):
   - prices, discount and delivery are RE-COMPUTED from the catalog the site publishes
     (assets/search-index.js); a total edited in the browser is never stored as such;
   - every field is validated, trimmed, length-capped and neutralised before it reaches the
     sheet (no =, +, -, @ formulas, no control characters);
   - rate limits: 5 orders / hour / phone number, 40 orders / 10 min overall;
   - admin: key compared in constant time, 15 min lock after 5 wrong keys, the browser only
     ever keeps a signed, expiring session token (rotating ADMIN_KEY revokes every session);
   - customer accounts (optional, onglet « Clients ») : salted PBKDF2 passwords, hashed expiring
     session tokens, lock after 5 wrong passwords, password reset by e-mail (see "customer accounts");
   - loyalty points (onglet « Points », see "loyalty points"): the balance is the sum of a ledger
     written only here, under the script lock; points used at checkout are checked against it
     (never the browser's figure), credited / reverted / refunded when the admin changes a status;
   - « Roue de la chance » (onglet « Roue », see "prize wheel"): the result is drawn HERE with a
     cryptographic random source and handed out as an HMAC-signed token; a prize can be claimed once
     per spin, account, e-mail and phone number; the won discount is checked again at checkout. */

// ===================== CONFIG =====================
const VERSION = '2026-12-01.1';
const SITE_URL = 'https://knockoutboxinggear.com/';             // where the shop is published (custom domain, served at the root)
const CATALOG_URL = SITE_URL + 'assets/search-index.js';         // source of truth for prices and sizes
// same file read from the GitHub repo when the site can't be reached from Google's servers ('' = no backup)
const CATALOG_BACKUP_URL = 'https://raw.githubusercontent.com/slahmaid/KOBG/main/assets/search-index.js';
let catalogErr_ = [], catalogFrom_ = '';                          // last read: what failed, which address worked (for setup's log)
// keep these three in sync with the CONFIG block of script.js
const PROMO_CODES = {};                                         // promo codes removed (the 10 % KOBG26 code no longer exists); any code sent is refused
const SHIPPING_FEE = 0;                                         // delivery is free for every order
const FREE_SHIPPING_FROM = 2000;                                 // unused while SHIPPING_FEE is 0
// loyalty programme (also in the CONFIG block of script.js): 1 point = 1 DH off a future order;
// every full LOYALTY.step DH actually paid on delivered orders (cumulative, the remainder carries over) earns LOYALTY.reward points
const LOYALTY = { step: 1500, reward: 50 };
// Meta Conversions API (server-side Purchase). Same pixel as assets/meta-pixel.js; off until META_CAPI_TOKEN is set.
const META_PIXEL_ID = '1671515294502023';
const META_GRAPH_VERSION = 'v23.0';
// address that gets an e-mail for every new order (a NOTIFY_EMAIL Script Property, if set, replaces it; '' = no e-mail)
const NOTIFY_EMAIL = 'info@knockoutboxinggear.com';
// ==================================================

const TZ = 'Africa/Casablanca';
const SHEET_ORDERS = 'Commandes';
const SHEET_ADMIN = 'Gestion';
const STATUSES = ['Nouvelle', 'Confirmée', 'Expédiée', 'Livrée', 'Annulée', 'Retournée'];
const ORDER_HEAD = ['Reçue le', 'N° commande', 'Nom', 'Téléphone', 'Ville', 'Articles', 'Taille', 'Couleur', 'Nb articles',
  'Sous-total (DH)', 'Code promo', 'Remise (%)', 'Livraison (DH)', 'Total (DH)'];
// "Gestion" columns are found by header name (accents/case ignored), so an older layout keeps working
const ADMIN_COLS = {
  id: ['N° commande', 'n commande', 'n de commande', 'numero de commande', 'commande', 'id'],
  statut: ['Statut', 'status', 'etat'],
  note: ['Note interne', 'note', 'notes'],
  maj: ['Mis à jour le', 'mise a jour', 'maj', 'modifie le'],
  hist: ['Historique', 'history'],
};
const LIMITS = {
  body: 32 * 1024, lines: 30, qty: 99, units: 200,
  perPhone: 5, perPhoneSec: 3600, global: 40, globalSec: 600,
  adminKeyMin: 12, adminFails: 5, adminLockSec: 900,
  sessionShort: 12 * 3600, sessionLong: 30 * 86400,
  note: 1000, hist: 60,
};
const ID_RE = /^KOBG-\d{6}-[A-Z0-9]{4}$/;
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// ---------- entry points ----------
function doGet() {
  return ok_({ service: 'kobg-orders' });
}

function doPost(e) {
  const raw = (e && e.postData && e.postData.contents) || '';
  if (!raw || raw.length > LIMITS.body) return fail_('bad_request');
  let b;
  try { b = JSON.parse(raw); } catch (err) { return fail_('bad_request'); }
  if (!b || typeof b !== 'object' || Array.isArray(b)) return fail_('bad_request');
  const ctx = { authed: false };
  try {
    if (b.action == null) return order_(b);
    if (b.action === 'lead' || b.action === 'notify') return lead_(b);
    if (b.action === 'subscribe') return subscribe_(b);
    if (b.action === 'review') return review_(b);
    return ACCOUNT_ACTIONS.indexOf(String(b.action)) >= 0 ? account_(b) : admin_(b, ctx);
  } catch (err) {
    console.error(err && err.stack || err);
    // only a signed-in admin gets details; shoppers get a generic error
    return ctx.authed ? fail_('server', { detail: String(err && err.message || err).slice(0, 200) }) : fail_('server');
  }
}

// ---------- orders (shop) ----------
function order_(b) {
  const f = { nom: clean_(b.nom, 80), ville: clean_(b.ville, 60), tel: phone_(b.telephone) };
  if (f.nom.length < 3 || !/\p{L}.*\p{L}/u.test(f.nom)) return fail_('bad_field', { field: 'nom' });
  if (f.ville.length < 2 || !/\p{L}/u.test(f.ville)) return fail_('bad_field', { field: 'ville' });
  if (!f.tel) return fail_('bad_field', { field: 'telephone' });

  const cat = catalog_();
  const priced = lines_(b.items, cat);
  if (priced.error) return fail_(priced.error, priced.data);
  const lines = priced.lines;

  let t = totals_(lines.reduce((n, l) => n + l.lineTotal, 0), b.promoCode);
  const units = lines.reduce((n, l) => n + l.qty, 0);
  const warn = [];
  if (!cat) warn.push('⚠ Prix NON vérifiés (catalogue du site injoignable) : contrôlez le total avant d’expédier.');
  if (b.promoCode && !t.pct) warn.push('Code promo refusé : ' + clean_(b.promoCode, 20) + '.');

  // loyalty points the customer wants to use: a whole number of DH, checked against the ledger below
  const want = wantPoints_(b.points);
  if (want < 0) return fail_('bad_points');

  // signed in (compte)? the order is linked to the account; a stale token simply means a guest order
  // (unless points were asked for: those need the account, so the browser is told to sign in again)
  const acct = b.session ? session_(b.session) : null;
  if (want && !acct) return fail_('auth');
  // « Roue de la chance » discount: { wheel: true } asks for the account's won discount (checked in the lock)
  const wantWheel = b.wheel === true;
  if (wantWheel && !acct) return fail_('auth');
  const acctNote = acct ? ['Client connecté : ' + acct.user.email + (acct.user.adresse ? ' · adresse enregistrée : ' + acct.user.adresse
    + (acct.user.ville ? ', ' + acct.user.ville : '') : '')] : [];

  let id = ID_RE.test(String(b.orderId || '')) ? String(b.orderId) : '';
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return fail_('busy');
  let reply;
  try {
    const ss = book_();
    const sh = ordersSheet_(ss);
    const ids = columnB_(sh);
    const dupAt = id ? ids.indexOf(id) : -1;
    if (dupAt >= 0) {
      const ex = extras_(sh);
      const v = sh.getRange(dupAt + 2, 1, 1, ex.width).getValues()[0];
      if (tel_(v[3]) === f.tel) {         // same order sent twice (double tap, network retry): don't store it again
        const used = ex.pts ? num_(v[ex.pts - 1]) : 0;
        return ok_({ duplicate: true, orderId: id, subtotal: num_(v[9]), promoCode: str_(v[10]), discountPct: num_(v[11]),
          discount: Math.round(num_(v[9]) * num_(v[11]) / 100), delivery: num_(v[12]), points: used, total: num_(v[13]),
          linked: !!(ex.acct && str_(v[ex.acct - 1])) });
      }
      id = '';                            // someone else's number: give this order its own
    }
    if (!id) do { id = newId_(); } while (ids.indexOf(id) >= 0);

    const cache = CacheService.getScriptCache();
    const kTel = 'rl:t:' + f.tel, nTel = Number(cache.get(kTel) || 0);
    if (nTel >= LIMITS.perPhone) return fail_('too_many');
    const nAll = Number(cache.get('rl:all') || 0);
    if (nAll >= LIMITS.global) return fail_('busy');

    // wheel discount: read INSIDE the lock too, so it can only be used by one order
    const W = acct ? wheelRows_(ss) : null;
    let wheelRow = null;
    if (wantWheel) {
      wheelRow = wheelActive_(W.rows, acct.user.id);
      if (!wheelRow) return fail_('bad_wheel');
      if (t.pct) warn.push('Code promo ' + t.code + ' non appliqué : remise « Roue de la chance » utilisée (non cumulable).');
      t = totals_(t.sub, '', wheelRow.value);
    }
    if (acct) {
      const gift = W.rows.filter((r) => r.client === acct.user.id && r.kind === 'cadeau' && r.status !== WS.given)[0];
      if (gift) acctNote.push('🎁 Cadeau « Roue de la chance » à remettre à ce client : ' + gift.label + ' (marquez-le « remis » dans sa fiche client).');
    }

    // points: read the balance INSIDE the lock, so two orders can't spend the same points
    let used = 0, ledger = null;
    if (want) {
      ledger = ledger_(ss);
      const bal = pointsOf_(ledger, acct.user.id).balance;
      const max = Math.max(0, Math.min(bal, t.total));
      if (want > max) return fail_('bad_points', { balance: bal, max: max });
      used = want;
    }
    const paid = t.total - used;             // what the courier collects (and what counts for future points)
    if (Number(b.total) !== paid) warn.push('⚠ Total recalculé par le serveur : ' + paid + ' DH (le navigateur annonçait ' + clean_(b.total, 12) + ' DH).');
    if (used) acctNote.push('Points fidélité utilisés : ' + used + ' DH (déjà déduits du total à encaisser).');
    if (wheelRow) acctNote.push('Remise « Roue de la chance » -' + wheelRow.value + ' % sur les articles (tirage ' + wheelRow.spin + ').');

    const now = new Date();
    const recu = fmt_(now, 'dd/MM/yyyy HH:mm');
    const row = [
      now, id, cell_(f.nom), "'" + f.tel, cell_(f.ville),
      listCell_(lines.map((l) => l.name + (l.qty > 1 ? ' x' + l.qty : ''))),
      listCell_(lines.map((l) => l.size)),
      listCell_(lines.map((l) => l.colour)),
      units, t.sub, t.pct ? t.code : '', t.pct, t.delivery, paid,
    ];
    const put = (col, v) => { while (row.length < col) row.push(''); row[col - 1] = v; };
    if (acct) put(acctCol_(sh, true), "'" + acct.user.id);
    if (used) put(extraCol_(sh, ORDER_PTS_COL, true), used);
    const src = adSource_(b.adSource);
    if (src) put(extraCol_(sh, ORDER_SRC_COL, true), src);
    sh.appendRow(row);
    try { leadsOrdered_(ss, f.tel, id); } catch (e) { console.error(e && e.stack || e); }   // never blocks the order
    if (wheelRow) wheelWrite_(W, wheelRow, { status: WS.used, order: id, note: 'Utilisée sur la commande ' + id });
    let balance = null;
    if (used) balance = addPoints_(ledger, { client: acct.user, order: id, type: 'utilisation', pts: -used, motif: 'Utilisés sur la commande ' + id }).balance;
    else if (acct) balance = pointsOf_(ledger_(ss), acct.user.id).balance;
    const g = gestion_(ss);
    const hist = [{ at: recu, to: 'Nouvelle', by: 'site' }].concat(warn.map((w) => ({ at: recu, note: w, by: 'serveur' })));
    writeGestion_(g, { id: id, statut: 'Nouvelle', note: warn.concat(acctNote).join('\n'), maj: recu, hist: hist });

    cache.put(kTel, String(nTel + 1), LIMITS.perPhoneSec);
    cache.put('rl:all', String(nAll + 1), LIMITS.globalSec);
    reply = { orderId: id, items: lines, subtotal: t.sub, promoCode: t.pct ? t.code : '', discountPct: t.pct,
      discount: t.discount, delivery: t.delivery, points: used, total: paid, adjusted: warn.length > 0, linked: !!acct,
      wheel: wheelRow ? wheelRow.value : 0 };
    if (balance != null) reply.balance = balance;
  } finally {
    lock.releaseLock();
  }
  // Answer as soon as the row is stored. E-mail + Meta CAPI run after the HTTP response when a
  // trigger can be scheduled; otherwise they run now (tests, or a deploy without ScriptApp scopes).
  followupOrder_(reply, f, lines, Object.assign({}, t, { points: reply.points, total: reply.total }), warn.concat(acctNote), b);
  return ok_(reply);
}

function followupOrder_(reply, f, lines, t, warn, b) {
  const job = { orderId: reply.orderId, nom: f.nom, tel: f.tel, ville: f.ville, lines: lines, t: t, warn: warn || [],
    px: b && b.px, page: b && b.page };
  try {
    if (typeof ScriptApp === 'undefined' || !ScriptApp.newTrigger) {
      runOrderFollowupJob_(job);
      return;
    }
    const cache = CacheService.getScriptCache();
    const props = PropertiesService.getScriptProperties();
    cache.put('fu:' + job.orderId, JSON.stringify(job), 21600);
    const lk = LockService.getScriptLock();
    if (lk.tryLock(2000)) {
      try {
        let ids = [];
        try { ids = JSON.parse(props.getProperty('FOLLOWUP_IDS') || '[]'); } catch (e) { ids = []; }
        if (ids.indexOf(job.orderId) < 0) ids.push(job.orderId);
        if (ids.length > 40) ids = ids.slice(-40);
        props.setProperty('FOLLOWUP_IDS', JSON.stringify(ids));
      } finally { lk.releaseLock(); }
    }
    let scheduled = false;
    const triggers = ScriptApp.getProjectTriggers();
    for (let i = 0; i < triggers.length; i++) {
      if (triggers[i].getHandlerFunction() === 'runOrderFollowups_') { scheduled = true; break; }
    }
    if (!scheduled) ScriptApp.newTrigger('runOrderFollowups_').timeBased().after(1000).create();
  } catch (err) {
    console.warn('follow-up différé impossible, envoi immédiat : ' + (err && err.message || err));
    try { runOrderFollowupJob_(job); } catch (e) { console.error(e && e.stack || e); }
  }
}

function runOrderFollowupJob_(job) {
  if (!job || !job.orderId) return;
  notify_(job.orderId, { nom: job.nom, tel: job.tel, ville: job.ville }, job.lines, job.t, job.warn || []);
  capi_({ orderId: job.orderId, items: job.lines, total: job.t && job.t.total }, { nom: job.nom, tel: job.tel, ville: job.ville }, { px: job.px, page: job.page });
}

function runOrderFollowups_() {
  ScriptApp.getProjectTriggers().forEach((t) => {
    if (t.getHandlerFunction() === 'runOrderFollowups_') {
      try { ScriptApp.deleteTrigger(t); } catch (e) { /* already gone */ }
    }
  });
  const props = PropertiesService.getScriptProperties();
  const cache = CacheService.getScriptCache();
  let ids = [];
  const lk = LockService.getScriptLock();
  if (lk.tryLock(10000)) {
    try {
      try { ids = JSON.parse(props.getProperty('FOLLOWUP_IDS') || '[]'); } catch (e) { ids = []; }
      props.deleteProperty('FOLLOWUP_IDS');
    } finally { lk.releaseLock(); }
  }
  const leftover = [];
  ids.forEach((id) => {
    const raw = cache.get('fu:' + id);
    if (!raw) return;
    try {
      runOrderFollowupJob_(JSON.parse(raw));
      cache.remove('fu:' + id);
    } catch (e) {
      console.error(e && e.stack || e);
      leftover.push(id);
    }
  });
  if (leftover.length) {
    const lk2 = LockService.getScriptLock();
    if (lk2.tryLock(2000)) {
      try {
        let cur = [];
        try { cur = JSON.parse(props.getProperty('FOLLOWUP_IDS') || '[]'); } catch (e) { cur = []; }
        leftover.forEach((id) => { if (cur.indexOf(id) < 0) cur.push(id); });
        props.setProperty('FOLLOWUP_IDS', JSON.stringify(cur));
      } finally { lk2.releaseLock(); }
    }
    try { ScriptApp.newTrigger('runOrderFollowups_').timeBased().after(30000).create(); } catch (e) { /* quota */ }
  }
}

// ---------- follow-ups (shop), onglet « Relances » ----------
// action 'lead':   an order form where the visitor typed a valid phone number but did not confirm (sent once the
//                  phone is valid, again when the form changes). One open line per phone: later sends update it.
// action 'notify': « Prévenez-moi » on a sold-out colour or size. One line per phone + product + size.
// When that phone places an order, its open 'lead' lines get Statut « Commandé (N°) », so the team only calls the
// others. The team writes anything else in Statut (« Appelé », « Pas intéressé »…): such a line is never touched again.
const SHEET_LEADS = 'Relances';
const LEAD_HEAD = ['Date', 'Type', 'Téléphone', 'Nom', 'Ville', 'Articles', 'Taille', 'Couleur', 'Total (DH)', 'Page', 'Statut'];
const LD = { date: 0, type: 1, tel: 2, nom: 3, ville: 4, art: 5, size: 6, colour: 7, total: 8, page: 9, statut: 10 };
const LEAD_TYPES = { lead: 'Commande non finalisée', notify: 'Prévenir au retour en stock' };
const LEAD_LIMITS = { perPhone: 20, perPhoneSec: 3600, global: 300, globalSec: 600, mergeMs: 7 * 86400 * 1000 };

function lead_(b) {
  const kind = b.action === 'notify' ? 'notify' : 'lead';
  const tel = phone_(b.telephone);
  if (!tel) return fail_('bad_field', { field: 'telephone' });
  const nom = clean_(b.nom, 80), ville = clean_(b.ville, 60), page = clean_(b.page, 120);
  const cat = catalog_();
  let priced = lines_(b.items, cat);
  // an unfinished product-page form may have no size picked yet: one known product without its size is kept (size empty)
  if (priced.error && kind === 'lead' && cat && Array.isArray(b.items) && b.items.length === 1) {
    const it = b.items[0] && typeof b.items[0] === 'object' ? b.items[0] : {};
    const id = String(it.id || ''), qty = Number(it.qty);
    if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) && has(cat, id) && Number.isInteger(qty) && qty >= 1 && qty <= LIMITS.qty) {
      const p = cat[id];
      priced = { lines: [{ id: id, name: p[2], colour: p[3], size: '', qty: qty, unitPrice: p[0], lineTotal: qty * p[0] }] };
    }
  }
  // « Prévenez-moi » on a product the catalog lists without a price yet (« Prix bientôt disponible »): the price
  // check can't know it, so the line keeps the browser's product name / colour / size (cleaned), with no amount
  if (priced.error === 'bad_item' && kind === 'notify' && cat && Array.isArray(b.items) && b.items.length === 1) {
    const it = b.items[0] && typeof b.items[0] === 'object' ? b.items[0] : {};
    const id = String(it.id || '');
    if (/^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/.test(id) && id.length <= 160 && !has(cat, id.split('--')[0]) && listItem_(it.name, 120)) {
      priced = { lines: [{ id: id, name: listItem_(it.name, 120), colour: listItem_(it.colour, 40), size: listItem_(it.size, 20), qty: 1, unitPrice: 0, lineTotal: 0 }] };
    }
  }
  if (priced.error) return fail_(priced.error, priced.data);
  const lines = priced.lines;
  if (kind === 'notify' && lines.length !== 1) return fail_('bad_order');

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return fail_('busy');
  try {
    const cache = CacheService.getScriptCache();
    const kTel = 'rl:l:' + tel, nTel = Number(cache.get(kTel) || 0);
    if (nTel >= LEAD_LIMITS.perPhone) return fail_('too_many');
    const nAll = Number(cache.get('rl:lall') || 0);
    if (nAll >= LEAD_LIMITS.global) return fail_('busy');

    const sh = leadsSheet_(book_());
    const now = new Date();
    const row = [now, LEAD_TYPES[kind], "'" + tel, cell_(nom), cell_(ville),
      listCell_(lines.map((l) => l.name + (l.qty > 1 ? ' x' + l.qty : ''))), listCell_(lines.map((l) => l.size)),
      listCell_(lines.map((l) => l.colour)), lines.reduce((n, l) => n + l.lineTotal, 0), cell_(page), ''];
    const n = sh.getLastRow() - 1;
    const vals = n > 0 ? sh.getRange(2, 1, n, LEAD_HEAD.length).getValues() : [];
    let at = -1;
    for (let i = vals.length - 1; i >= 0; i--) {
      const v = vals[i];
      if (str_(v[LD.type]) !== LEAD_TYPES[kind] || tel_(v[LD.tel]) !== tel || str_(v[LD.statut])) continue;
      if (kind === 'lead') {
        const d = asDate_(v[LD.date]);
        if (d && now - d < LEAD_LIMITS.mergeMs) at = i;
      } else if (list_(v[LD.art]) === row[LD.art] && list_(v[LD.size]) === row[LD.size] && list_(v[LD.colour]) === row[LD.colour]) at = i;
      if (at >= 0) break;
    }
    if (at >= 0) {
      // keep a name / city typed earlier when this send has none
      if (!nom) row[LD.nom] = vals[at][LD.nom];
      if (!ville) row[LD.ville] = vals[at][LD.ville];
      sh.getRange(at + 2, 1, 1, LEAD_HEAD.length).setValues([row]);
    } else sh.appendRow(row);
    cache.put(kTel, String(nTel + 1), LEAD_LIMITS.perPhoneSec);
    cache.put('rl:lall', String(nAll + 1), LEAD_LIMITS.globalSec);
  } finally {
    lock.releaseLock();
  }
  return ok_({ saved: true });
}
function leadsSheet_(ss) {
  let sh = ss.getSheetByName(SHEET_LEADS);
  if (!sh) sh = ss.insertSheet(SHEET_LEADS);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, LEAD_HEAD.length).setValues([LEAD_HEAD]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}
// an order was stored for this phone (called inside the order lock): its open « Commande non finalisée » lines are done
function leadsOrdered_(ss, tel, orderId) {
  const sh = ss.getSheetByName(SHEET_LEADS);
  if (!sh || sh.getLastRow() < 2) return;
  const vals = sh.getRange(2, 1, sh.getLastRow() - 1, LEAD_HEAD.length).getValues();
  vals.forEach((v, i) => {
    if (str_(v[LD.type]) === LEAD_TYPES.lead && tel_(v[LD.tel]) === tel && !str_(v[LD.statut])) {
      sh.getRange(i + 2, LD.statut + 1).setValue('Commandé (' + orderId + ')');
    }
  });
}

// Meta Conversions API: the stored order is reported to Meta as a Purchase with the order number as event id, the
// one the browser pixel uses on the thank-you page, so Meta counts it once even when both arrive. It still arrives
// when the browser pixel was blocked. Customer details are SHA-256 hashed, as Meta requires; nothing is sent, and
// the order is never affected, when META_CAPI_TOKEN is missing or Meta does not answer.
function capi_(reply, f, b) {
  try {
    const props = PropertiesService.getScriptProperties();
    const token = props.getProperty('META_CAPI_TOKEN');
    if (!token) return;
    const px = b.px && typeof b.px === 'object' ? b.px : {};
    const id = (v, re) => { const s = typeof v === 'string' ? v.trim() : ''; return s.length <= 300 && re.test(s) ? s : ''; };
    const names = fold_(f.nom).split(' ').filter(String);
    const user = {
      ph: [sha_('212' + f.tel.slice(1))],
      ct: [sha_(fold_(f.ville).replace(/ /g, ''))],
      country: [sha_('ma')],
    };
    if (names.length) user.fn = [sha_(names[0])];
    if (names.length > 1) user.ln = [sha_(names[names.length - 1])];
    const fbp = id(px.fbp, /^fb\.\d\.\d+\.\d+$/), fbc = id(px.fbc, /^fb\.\d\.\d+\.[\w-]+$/);
    if (fbp) user.fbp = fbp;
    if (fbc) user.fbc = fbc;
    const ua = clean_(px.ua, 400);
    if (ua) user.client_user_agent = ua;
    const page = typeof b.page === 'string' && b.page.indexOf(SITE_URL) === 0 ? b.page.slice(0, 300) : SITE_URL;
    const ev = {
      event_name: 'Purchase', event_time: Math.floor(Date.now() / 1000), event_id: reply.orderId,
      action_source: 'website', event_source_url: page, user_data: user,
      custom_data: {
        value: reply.total, currency: 'MAD', content_type: 'product', order_id: reply.orderId,
        num_items: reply.items.reduce((n, l) => n + l.qty, 0),
        contents: reply.items.map((l) => ({ id: l.id, quantity: l.qty, item_price: l.unitPrice })),
      },
    };
    const body = { data: [ev] };
    const test = props.getProperty('META_TEST_CODE');
    if (test) body.test_event_code = test;
    const res = UrlFetchApp.fetch('https://graph.facebook.com/' + META_GRAPH_VERSION + '/' + META_PIXEL_ID + '/events', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + token }, payload: JSON.stringify(body),
    });
    if (res.getResponseCode() >= 300) console.warn('Meta CAPI ' + res.getResponseCode() + ' : ' + String(res.getContentText()).slice(0, 300));
  } catch (err) {
    console.warn('Meta CAPI : ' + (err && err.message || err));
  }
}

// items from the browser -> priced lines. Only id + qty are trusted; name, colour, size and price
// come from the catalog. The size is the part of the id after "--" (see addToCart in script.js).
function lines_(items, cat) {
  if (!Array.isArray(items) || !items.length || items.length > LIMITS.lines) return { error: 'bad_order' };
  const out = [], byId = {};
  for (let i = 0; i < items.length; i++) {
    const it = items[i] && typeof items[i] === 'object' ? items[i] : {};
    const id = String(it.id || '');
    const qty = Number(it.qty);
    if (id.length > 160 || !/^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/.test(id)) return { error: 'bad_item', data: { id: id.slice(0, 160) } };
    if (!Number.isInteger(qty) || qty < 1 || qty > LIMITS.qty) return { error: 'bad_order' };
    let line;
    if (cat) {
      const parts = id.split('--');
      const p = has(cat, parts[0]) ? cat[parts[0]] : null;
      if (!p) return { error: 'bad_item', data: { id: id } };
      const sizes = p[1];
      let size = '';
      if (sizes.length) {
        size = sizes.filter((s) => slug_(s) === (parts[1] || ''))[0] || '';
        if (!size) return { error: 'bad_item', data: { id: id } };
      } else if (parts[1]) return { error: 'bad_item', data: { id: id } };
      line = { id: id, name: p[2], colour: p[3], size: size, qty: qty, unitPrice: p[0] };
    } else {                                // catalog unreachable: keep the order, flag it for a manual check
      const price = Number(it.unitPrice);
      if (!Number.isInteger(price) || price < 1 || price > 100000) return { error: 'bad_order' };
      line = { id: id, name: listItem_(it.name, 120) || id, colour: listItem_(it.colour, 40), size: listItem_(it.size, 20), qty: qty, unitPrice: price };
    }
    if (has(byId, id)) { byId[id].qty = Math.min(LIMITS.qty, byId[id].qty + qty); continue; }
    byId[id] = line;
    out.push(line);
  }
  let units = 0;
  out.forEach((l) => { l.lineTotal = l.qty * l.unitPrice; units += l.qty; });
  if (units > LIMITS.units) return { error: 'bad_order' };
  return { lines: out };
}

// same rule as calcTotals() in script.js; wheelPct (a won « Roue de la chance » discount) replaces the promo code
function totals_(sub, promoCode, wheelPct) {
  const code = wheelPct > 0 ? WHEEL_CODE : String(promoCode || '').trim().toUpperCase().replace(/\s+/g, '');
  const pct = wheelPct > 0 ? wheelPct : code && has(PROMO_CODES, code) ? Number(PROMO_CODES[code]) || 0 : 0;
  const discount = Math.round(sub * pct / 100);
  const delivery = sub === 0 || sub >= FREE_SHIPPING_FROM ? 0 : SHIPPING_FEE;
  return { code: code, sub: sub, pct: pct, discount: discount, delivery: delivery, total: sub - discount + delivery };
}

// ---------- catalog (prices the site publishes) ----------
// { id: [price, [sizes], name, colour] }, cached 10 min; the last good copy is kept in case the site is unreachable
function catalog_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('catalog');
  if (hit) { try { return JSON.parse(hit); } catch (e) { /* refetch */ } }
  const props = PropertiesService.getScriptProperties();
  let cat = null;
  catalogErr_ = [];
  catalogFrom_ = '';
  // the site first, then the same file straight from the GitHub repo (when the site refuses Google's servers)
  for (const url of [CATALOG_URL, CATALOG_BACKUP_URL]) {
    if (!url) continue;
    try {
      const res = UrlFetchApp.fetch(url + '?v=' + Date.now(), { muteHttpExceptions: true, followRedirects: true });
      const code = res.getResponseCode();
      if (code !== 200) { catalogErr_.push(url + ' → HTTP ' + code); continue; }
      const text = res.getContentText('UTF-8');
      cat = parseCatalog_(text);
      if (cat) { catalogFrom_ = url; break; }
      catalogErr_.push(url + ' → contenu illisible : ' + String(text).slice(0, 120).replace(/\s+/g, ' '));
    } catch (e) { catalogErr_.push(url + ' → ' + String(e && e.message || e).slice(0, 200)); }
  }
  if (catalogErr_.length) console.warn('Catalogue : ' + catalogErr_.join(' | '));
  if (cat) {
    const s = JSON.stringify(cat);
    try { cache.put('catalog', s, 600); } catch (e) { /* too big for the cache: fetched each time */ }
    try { if (props.getProperty('CATALOG_LAST_GOOD') !== s) props.setProperty('CATALOG_LAST_GOOD', s); } catch (e) { /* > 9 KB */ }
    return cat;
  }
  const last = props.getProperty('CATALOG_LAST_GOOD');
  if (last) { try { return JSON.parse(last); } catch (e) { /* corrupt */ } }
  return null;
}
// assets/search-index.js is "window.KOBG_SEARCH = [ {...}, ... ];"
function parseCatalog_(text) {
  const at = String(text || '').indexOf('KOBG_SEARCH');
  const start = text.indexOf('[', at), end = text.lastIndexOf(']');
  if (at < 0 || start < 0 || end < start) return null;
  let list;
  try { list = JSON.parse(text.slice(start, end + 1)); } catch (e) { return null; }
  if (!Array.isArray(list)) return null;
  const cat = {};
  list.forEach((p) => {
    if (!p || typeof p.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p.id)) return;
    const price = Number(p.price);
    if (!Number.isInteger(price) || price < 1 || price > 100000) return;
    cat[p.id] = [price, Array.isArray(p.sizes) ? p.sizes.map(String) : [], String(p.name || p.id), String(p.colour || '')];
  });
  return Object.keys(cat).length ? cat : null;
}

// ---------- admin ----------
function admin_(b, ctx) {
  const action = String(b.action);
  if (['auth', 'list', 'stats', 'update', 'points', 'points_adjust', 'clients', 'client', 'wheel', 'wheel_gift'].indexOf(action) < 0) return fail_('bad_action');
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('ADMIN_KEY') || '';
  if (!key) return fail_('no_admin_key', { reason: 'missing', min: LIMITS.adminKeyMin });
  if (key.length < LIMITS.adminKeyMin) return fail_('no_admin_key', { reason: 'short', min: LIMITS.adminKeyMin });

  const cache = CacheService.getScriptCache();
  const given = String(b.key || '').slice(0, 300);
  const auth = checkKey_(given, key);
  // while locked only an already signed session gets through: someone spamming wrong keys
  // can't lock the owner out, and the key itself can't be tried
  const until = Number(cache.get('adm:lock') || 0);
  if (until > Date.now() && auth !== 'token') return fail_('locked', { retryIn: Math.ceil((until - Date.now()) / 1000) });
  if (auth === 'expired') return fail_('expired');
  if (!auth) {
    const fails = Number(cache.get('adm:fails') || 0) + 1;
    if (fails >= LIMITS.adminFails) {
      cache.put('adm:lock', String(Date.now() + LIMITS.adminLockSec * 1000), LIMITS.adminLockSec);
      cache.remove('adm:fails');
      return fail_('locked', { retryIn: LIMITS.adminLockSec });
    }
    cache.put('adm:fails', String(fails), LIMITS.adminLockSec);
    return fail_('bad_key', { left: LIMITS.adminFails - fails });
  }
  if (auth === 'key') cache.remove('adm:fails');
  ctx.authed = true;

  if (action === 'auth') {
    // the browser keeps this token, never the key itself
    return ok_({ token: auth === 'key' ? token_(key, b.remember ? LIMITS.sessionLong : LIMITS.sessionShort) : given });
  }
  if (action === 'update') return update_(b);
  if (action === 'points') return adminPoints_(b);
  if (action === 'points_adjust') return adjustPoints_(b);
  if (action === 'clients') return adminClients_();
  if (action === 'client') return adminClient_(b);
  if (action === 'wheel') return adminWheel_();
  if (action === 'wheel_gift') return wheelGift_(b);
  const orders = readOrders_();
  const now = Date.now();
  if (action === 'stats') {
    const period = ['today', '7d', '30d', 'all'].indexOf(b.period) >= 0 ? b.period : 'today';
    return ok_({ now: now, today: fmt_(new Date(now), 'yyyy-MM-dd'), period: period, stats: stats_(orders, period, now) });
  }
  return ok_({ now: now, today: fmt_(new Date(now), 'yyyy-MM-dd'), orders: orders, clients: clientsOf_(orders) });
}

// 'key' (the admin key), 'token' (valid session token), 'expired', or false
function checkKey_(given, key) {
  if (!given) return false;
  const m = /^v1\.(\d{10})\.([A-Za-z0-9_-]{20,100}=*)$/.exec(given);
  if (m) {
    if (!safeEq_(m[2], sign_(key, m[1]))) return false;
    return Number(m[1]) * 1000 > Date.now() ? 'token' : 'expired';
  }
  return safeEq_(given, key) ? 'key' : false;
}
function token_(key, ttlSec) {
  const exp = String(Math.floor(Date.now() / 1000) + ttlSec);
  return 'v1.' + exp + '.' + sign_(key, exp);
}
function sign_(key, exp) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature('kobg-admin-session:' + exp, key));
}
// constant-time: compare SHA-256 digests byte by byte, whatever the inputs' lengths
function safeEq_(a, b) {
  const da = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(a), Utilities.Charset.UTF_8);
  const db = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(b), Utilities.Charset.UTF_8);
  let diff = 0;
  for (let i = 0; i < da.length; i++) diff |= da[i] ^ db[i];
  return diff === 0;
}

function update_(b) {
  const id = String(b.id || '').trim();
  const hasStatus = b.status != null, hasNote = b.note != null;
  if (!hasStatus && !hasNote) return fail_('bad_action');
  if (hasStatus && STATUSES.indexOf(String(b.status)) < 0) return fail_('bad_status');
  if (!id || id.length > 40) return fail_('not_found');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return fail_('busy');
  try {
    const ss = book_();
    const sh = ordersSheet_(ss);
    const at = columnB_(sh).indexOf(id);
    if (at < 0) return fail_('not_found');
    const g = gestion_(ss);
    const r = g.byId[id] || { id: id, statut: 'Nouvelle', note: '', maj: '', hist: [] };
    const when = fmt_(new Date(), 'dd/MM/yyyy HH:mm');
    if (hasStatus && r.statut !== String(b.status)) {
      r.hist.push({ at: when, from: r.statut, to: String(b.status), by: 'admin' });
      r.statut = String(b.status);
    }
    if (hasNote) r.note = clean_(b.note, LIMITS.note, true);
    r.maj = when;
    const ex = extras_(sh);
    const v = sh.getRange(at + 2, 1, 1, ex.width).getValues()[0];
    // loyalty points follow the status (idempotent: the ledger already says what this order did)
    const moves = hasStatus ? syncPoints_(ss, v, ex, r.statut).concat(wheelSync_(ss, v, ex, r.statut)) : [];
    moves.forEach((m) => r.hist.push({ at: when, note: m, by: 'serveur' }));
    writeGestion_(g, r);
    const o = toOrder_(v, at + 2, r, ex, ledger_(ss));
    return ok_({ order: o, clients: clientsOf_([o]) });
  } finally {
    lock.releaseLock();
  }
}

function readOrders_() {
  const ss = book_();
  const sh = ss.getSheetByName(SHEET_ORDERS);
  if (!sh || sh.getLastRow() < 2) return [];
  const ex = extras_(sh);
  const g = gestion_(ss);
  const L = ledger_(ss);
  return sh.getRange(2, 1, sh.getLastRow() - 1, ex.width).getValues()
    .map((v, i) => toOrder_(v, i + 2, g.byId[str_(v[1])], ex, L))
    .filter(Boolean);
}

// one sheet row (+ its "Gestion" line) -> the order object admin.js renders
// (+ the account that placed it and the loyalty points it used / earned, when the extra columns exist)
function toOrder_(v, row, gest, ex, L) {
  const id = str_(v[1]);
  if (!id) return null;
  const d = asDate_(v[0]);
  const client = ex && ex.acct ? str_(v[ex.acct - 1]) : '';
  const mine = L && client ? orderPoints_(L, id) : null;
  return {
    client: client, points: ex && ex.pts ? num_(v[ex.pts - 1]) : 0, pointsEarned: mine ? mine.earned : 0,
    source: ex && ex.src ? str_(v[ex.src - 1]) : '',
    row: row, id: id, ts: d ? d.getTime() : 0,
    recu: d ? fmt_(d, 'dd/MM/yyyy HH:mm') : str_(v[0]), day: d ? fmt_(d, 'yyyy-MM-dd') : '',
    nom: str_(v[2]), tel: tel_(v[3]), ville: str_(v[4]), articles: list_(v[5]), taille: list_(v[6]), couleur: list_(v[7]),
    nb: num_(v[8]), sousTotal: num_(v[9]), promo: str_(v[10]), remise: num_(v[11]), livraison: num_(v[12]), total: num_(v[13]),
    statut: gest && STATUSES.indexOf(gest.statut) >= 0 ? gest.statut : 'Nouvelle',
    note: gest ? gest.note : '', maj: gest ? gest.maj : '', hist: gest ? gest.hist : [],
  };
}

// same math as stats() in assets/admin.js
function stats_(orders, period, now) {
  const list = orders.filter((o) => period === 'all' ? true
    : period === 'today' ? o.day === fmt_(new Date(now), 'yyyy-MM-dd')
      : o.ts >= now - (period === '7d' ? 7 : 30) * 864e5);
  const by = {};
  STATUSES.forEach((s) => { by[s] = 0; });
  let due = 0, paid = 0;
  list.forEach((o) => {
    by[o.statut] = (by[o.statut] || 0) + 1;
    if (o.statut === 'Livrée') paid += o.total;
    else if (o.statut !== 'Annulée' && o.statut !== 'Retournée') due += o.total;
  });
  return { commandes: list.length, aConfirmer: by['Nouvelle'], enCours: by['Confirmée'] + by['Expédiée'], livrees: by['Livrée'],
    caAEncaisser: due, caEncaisse: paid, by: by };
}

// ---------- customer accounts (compte) ----------
// Accounts are optional: guests still order with name / city / phone only.
// - passwords: PBKDF2-HMAC-SHA256 with a random 128-bit salt per account (ACCT.iter rounds,
//   stored per account so the count can be raised later: older hashes are upgraded at the next login);
//   never stored, logged or e-mailed in clear;
// - sessions: random 256-bit tokens; the server only keeps their SHA-256 ("ses:<hash>" script
//   properties) with an expiry, so a leaked Properties dump can't be replayed; max ACCT.maxSessions per account;
// - login: one generic error ('bad_login') whether the e-mail exists or not (an unknown e-mail costs
//   the same hashing time), 15 min lock after 5 wrong passwords for that e-mail, global brake on failures;
// - password reset: single-use link valid 1 h, sent with MailApp; the request always answers the same.
const SHEET_CLIENTS = 'Clients';
const CLIENT_HEAD = ['ID client', 'E-mail', 'Nom', 'Téléphone', 'Adresse', 'Ville', 'Créé le', 'Mis à jour le',
  'Dernière connexion', 'Sel', 'Empreinte', 'Itérations'];
const C = { id: 0, email: 1, nom: 2, tel: 3, adresse: 4, ville: 5, cree: 6, maj: 7, vu: 8, sel: 9, hash: 10, iter: 11 };
const ACCOUNT_ACTIONS = ['register', 'login', 'logout', 'me', 'update_profile', 'change_password', 'my_orders', 'my_points',
  'reset_request', 'reset_confirm', 'wheel_spin', 'wheel_claim'];
const ACCT = {
  iter: 5000, pwMin: 8, pwMax: 128,
  session: 30 * 86400, sessionShort: 86400, reset: 3600, maxSessions: 10,
  loginFails: 5, lockSec: 900, globalFails: 300, globalFailSec: 900,
  resetPerEmail: 3, resetSec: 3600, resetGlobal: 40,
  register: 30, registerSec: 3600,
  orders: 50, adresse: 200,
};
const ORDER_ACCT_COL = 'Compte client';      // extra column of "Commandes": the account that placed the order
const ORDER_PTS_COL = 'Points utilisés (DH)'; // extra column of "Commandes": loyalty points taken off the total
const ORDER_SRC_COL = 'Source (pub)';        // extra column of "Commandes": the ad (utm_*) or site that brought the customer
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"']{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const TOKEN_RE = /^k1\.[A-Za-z0-9_-]{43}$/;

function account_(b) {
  const a = String(b.action);
  if (a === 'register') return register_(b);
  if (a === 'login') return login_(b);
  if (a === 'reset_request') return resetRequest_(b);
  if (a === 'reset_confirm') return resetConfirm_(b);
  if (a === 'wheel_spin') return wheelSpin_(b);            // public: no account needed to play
  if (a === 'logout') {                     // { all: true } = every device of this account
    const h = tokenHash_(b.session);
    if (!h) return ok_({});
    const cur = b.all === true ? session_(b.session) : null;
    if (cur) dropSessions_(cur.user.id, '');
    PropertiesService.getScriptProperties().deleteProperty('ses:' + h);
    return ok_({});
  }
  const s = session_(b.session);
  if (!s) return fail_('auth');
  if (a === 'me') {
    const ss = book_();
    return ok_({ profile: profile_(s.user), points: summary_(pointsOf_(ledger_(ss), s.user.id)), wheel: wheelOf_(wheelRows_(ss).rows, s.user.id) });
  }
  if (a === 'wheel_claim') return wheelClaim_(s, b);
  if (a === 'my_points') {
    const p = pointsOf_(ledger_(book_()), s.user.id);
    return ok_({ points: summary_(p), history: p.rows.slice(-PTS.history).reverse().map(historyLine_) });
  }
  if (a === 'update_profile') return updateProfile_(s, b);
  if (a === 'change_password') return changePassword_(s, b);
  if (a === 'my_orders') return ok_({ orders: myOrders_(s.user.id) });
  return fail_('bad_action');
}

function register_(b) {
  const email = email_(b.email);
  const f = { nom: clean_(b.nom, 80), tel: phone_(b.telephone), adresse: clean_(b.adresse, ACCT.adresse), ville: clean_(b.ville, 60) };
  if (!email) return fail_('bad_field', { field: 'email' });
  if (f.nom.length < 3 || !/\p{L}.*\p{L}/u.test(f.nom)) return fail_('bad_field', { field: 'nom' });
  if (!f.tel) return fail_('bad_field', { field: 'telephone' });
  if (f.ville && (f.ville.length < 2 || !/\p{L}/u.test(f.ville))) return fail_('bad_field', { field: 'ville' });
  const weak = weak_(b.password, email);
  if (weak) return fail_(weak, { field: 'password', min: ACCT.pwMin });

  const cache = CacheService.getScriptCache();
  const nReg = Number(cache.get('ac:reg') || 0);
  if (nReg >= ACCT.register) return fail_('busy');
  const salt = salt_();
  const hash = pbkdf2_(String(b.password), salt, ACCT.iter);     // before the lock: it is the slow part
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return fail_('busy');
  let user;
  try {
    const sh = clientsSheet_(book_());
    const all = users_(sh);
    if (all.some((u) => u.email === email)) return fail_('email_taken');
    const ids = all.map((u) => u.id);
    let id;
    do { id = 'C-' + rand_().replace(/[^A-Za-z0-9]/g, '').slice(0, 10).toUpperCase(); } while (ids.indexOf(id) >= 0);
    const now = new Date();
    user = { id: id, email: email, nom: f.nom, tel: f.tel, adresse: f.adresse, ville: f.ville, cree: now, maj: now, vu: now,
      sel: salt, hash: hash, iter: ACCT.iter, row: Math.max(1, sh.getLastRow()) + 1 };
    writeUser_(sh, user);
    cache.put('ac:reg', String(nReg + 1), ACCT.registerSec);
  } finally {
    lock.releaseLock();
  }
  const s = newSession_(user.id, b.remember !== false);
  return ok_({ session: s.token, exp: s.exp, profile: profile_(user) });
}

function login_(b) {
  const email = email_(b.email);
  const pw = typeof b.password === 'string' ? b.password : '';
  if (!email || !pw || pw.length > ACCT.pwMax) return fail_('bad_login');
  const cache = CacheService.getScriptCache();
  const k = 'ac:f:' + shortHash_(email);
  const until = Number(cache.get(k + ':lock') || 0);
  if (until > Date.now()) return fail_('locked', { retryIn: Math.ceil((until - Date.now()) / 1000) });
  const nAll = Number(cache.get('ac:fails') || 0);
  if (nAll >= ACCT.globalFails) return fail_('busy');

  const sh = clientsSheet_(book_());
  const user = users_(sh).filter((u) => u.email === email)[0] || null;
  // unknown e-mail: same work, same answer
  const good = user ? safeEq_(pbkdf2_(pw, user.sel, user.iter), user.hash)
    : (pbkdf2_(pw, '00000000000000000000000000000000', ACCT.iter), false);
  if (!good) return loginFail_(cache, k, nAll);
  cache.remove(k);
  const now = new Date();
  user.vu = now;
  if (user.iter < ACCT.iter) { user.sel = salt_(); user.hash = pbkdf2_(pw, user.sel, ACCT.iter); user.iter = ACCT.iter; }
  const lock = LockService.getScriptLock();
  if (lock.tryLock(10000)) {
    try { const u = refind_(sh, user); if (u) writeUser_(sh, u); } finally { lock.releaseLock(); }
  }
  const s = newSession_(user.id, b.remember !== false);
  return ok_({ session: s.token, exp: s.exp, profile: profile_(user) });
}
function loginFail_(cache, k, nAll) {
  cache.put('ac:fails', String(nAll + 1), ACCT.globalFailSec);
  const n = Number(cache.get(k) || 0) + 1;
  if (n >= ACCT.loginFails) {
    cache.put(k + ':lock', String(Date.now() + ACCT.lockSec * 1000), ACCT.lockSec);
    cache.remove(k);
    return fail_('locked', { retryIn: ACCT.lockSec });
  }
  cache.put(k, String(n), ACCT.lockSec);
  return fail_('bad_login');
}

function updateProfile_(s, b) {
  const f = {
    nom: b.nom != null ? clean_(b.nom, 80) : s.user.nom,
    tel: b.telephone != null ? phone_(b.telephone) : s.user.tel,
    adresse: b.adresse != null ? clean_(b.adresse, ACCT.adresse) : s.user.adresse,
    ville: b.ville != null ? clean_(b.ville, 60) : s.user.ville,
  };
  if (f.nom.length < 3 || !/\p{L}.*\p{L}/u.test(f.nom)) return fail_('bad_field', { field: 'nom' });
  if (!f.tel) return fail_('bad_field', { field: 'telephone' });
  if (f.ville && (f.ville.length < 2 || !/\p{L}/u.test(f.ville))) return fail_('bad_field', { field: 'ville' });
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return fail_('busy');
  try {
    const sh = clientsSheet_(book_());
    const u = refind_(sh, s.user);
    if (!u) return fail_('auth');
    Object.assign(u, f, { maj: new Date() });
    writeUser_(sh, u);
    return ok_({ profile: profile_(u) });
  } finally {
    lock.releaseLock();
  }
}

function changePassword_(s, b) {
  const cur = typeof b.current === 'string' ? b.current : '';
  const cache = CacheService.getScriptCache();
  const k = 'ac:f:' + shortHash_(s.user.email);
  const until = Number(cache.get(k + ':lock') || 0);
  if (until > Date.now()) return fail_('locked', { retryIn: Math.ceil((until - Date.now()) / 1000) });
  if (!cur || cur.length > ACCT.pwMax || !safeEq_(pbkdf2_(cur, s.user.sel, s.user.iter), s.user.hash)) {
    const r = loginFail_(cache, k, Number(cache.get('ac:fails') || 0));
    return JSON.parse(r.getContent()).error === 'locked' ? r : fail_('bad_password', { field: 'current' });
  }
  const weak = weak_(b.password, s.user.email);
  if (weak) return fail_(weak, { field: 'password', min: ACCT.pwMin });
  const r = setPassword_(s.user, String(b.password));
  if (r) return r;
  dropSessions_(s.user.id, s.hash);        // signs out every other device
  return ok_({});
}

function resetRequest_(b) {
  const email = email_(b.email);
  if (!email) return fail_('bad_field', { field: 'email' });
  if (MailApp.getRemainingDailyQuota() < 1) return fail_('mail_unavailable');
  const cache = CacheService.getScriptCache();
  const nAll = Number(cache.get('ac:rst') || 0);
  if (nAll >= ACCT.resetGlobal) return fail_('busy');
  const k = 'ac:r:' + shortHash_(email);
  const n = Number(cache.get(k) || 0);
  if (n >= ACCT.resetPerEmail) return ok_({ sent: true });    // same answer: says nothing about the account
  cache.put(k, String(n + 1), ACCT.resetSec);
  cache.put('ac:rst', String(nAll + 1), ACCT.resetSec);
  const user = users_(clientsSheet_(book_())).filter((u) => u.email === email)[0];
  if (!user) return ok_({ sent: true });
  const props = PropertiesService.getScriptProperties();
  sweep_(props, (k2, v) => k2.indexOf('rst:') === 0 && v.u === user.id);     // only the newest link works
  const token = 'k1.' + rand_();
  props.setProperty('rst:' + sha_(token), JSON.stringify({ u: user.id, exp: Date.now() + ACCT.reset * 1000 }));
  const link = SITE_URL + 'compte#reset=' + token;
  try {
    MailApp.sendEmail({
      to: user.email,
      name: 'Knockout Boxing Gear',
      subject: 'Réinitialisation de votre mot de passe · Knockout Boxing Gear',
      body: [
        'Bonjour ' + user.nom + ',', '',
        'Vous avez demandé à réinitialiser le mot de passe de votre compte Knockout Boxing Gear.',
        'Ouvrez ce lien pour choisir un nouveau mot de passe (valable 1 heure, une seule fois) :', '',
        link, '',
        'Vous n’êtes pas à l’origine de cette demande ? Ignorez cet e-mail : votre mot de passe reste inchangé.', '',
        'Knockout Boxing Gear · ' + SITE_URL,
      ].join('\n'),
    });
  } catch (e) {
    console.warn('reset e-mail not sent: ' + e);
    return fail_('mail_unavailable');
  }
  return ok_({ sent: true });
}

function resetConfirm_(b) {
  const h = tokenHash_(b.token);
  const props = PropertiesService.getScriptProperties();
  const rec = h ? parse_(props.getProperty('rst:' + h)) : null;
  if (!rec || !(rec.exp > Date.now())) { if (h) props.deleteProperty('rst:' + h); return fail_('bad_reset'); }
  const sh = clientsSheet_(book_());
  const user = users_(sh).filter((u) => u.id === rec.u)[0];
  if (!user) { props.deleteProperty('rst:' + h); return fail_('bad_reset'); }
  const weak = weak_(b.password, user.email);
  if (weak) return fail_(weak, { field: 'password', min: ACCT.pwMin });
  props.deleteProperty('rst:' + h);                                    // single use
  const r = setPassword_(user, String(b.password));
  if (r) return r;
  dropSessions_(user.id, null);
  sweep_(props, (k, v) => k.indexOf('rst:') === 0 && v.u === user.id);
  CacheService.getScriptCache().remove('ac:f:' + shortHash_(user.email) + ':lock');
  const s = newSession_(user.id, b.remember !== false);
  return ok_({ session: s.token, exp: s.exp, profile: profile_(user) });
}

function setPassword_(user, pw) {
  const salt = salt_();
  const hash = pbkdf2_(pw, salt, ACCT.iter);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return fail_('busy');
  try {
    const sh = clientsSheet_(book_());
    const u = refind_(sh, user);
    if (!u) return fail_('auth');
    Object.assign(u, { sel: salt, hash: hash, iter: ACCT.iter, maj: new Date() });
    writeUser_(sh, u);
    Object.assign(user, u);
  } finally {
    lock.releaseLock();
  }
  return null;
}

// orders placed while signed in, newest first, with the status the team set in "Gestion"
function myOrders_(uid) {
  const ss = book_();
  const sh = ss.getSheetByName(SHEET_ORDERS);
  if (!sh || sh.getLastRow() < 2) return [];
  const ex = extras_(sh);
  const col = ex.acct;
  if (!col) return [];
  const g = gestion_(ss);
  const L = ledger_(ss);
  const out = [];
  sh.getRange(2, 1, sh.getLastRow() - 1, ex.width).getValues().forEach((v) => {
    if (str_(v[col - 1]) !== uid) return;
    const id = str_(v[1]);
    if (!id) return;
    const gest = g.byId[id];
    const d = asDate_(v[0]);
    const names = list_(v[5]).split(' / '), sizes = list_(v[6]).split(' / '), colours = list_(v[7]).split(' / ');
    out.push({
      id: id, ts: d ? d.getTime() : 0, recu: d ? fmt_(d, 'dd/MM/yyyy HH:mm') : str_(v[0]),
      items: names.map((n, i) => {
        const m = /^(.*) x(\d+)$/.exec(n);
        return { name: m ? m[1] : n, qty: m ? Number(m[2]) : 1, size: sizes[i] || '', colour: colours[i] || '' };
      }),
      nb: num_(v[8]), sousTotal: num_(v[9]), promo: str_(v[10]), remise: num_(v[11]), livraison: num_(v[12]), total: num_(v[13]),
      points: ex.pts ? num_(v[ex.pts - 1]) : 0, pointsEarned: orderPoints_(L, id).earned,
      statut: gest && STATUSES.indexOf(gest.statut) >= 0 ? gest.statut : 'Nouvelle',
      // status changes only: the team's internal notes never leave the sheet
      suivi: (gest ? gest.hist : []).filter((h) => h && h.to && STATUSES.indexOf(h.to) >= 0).map((h) => ({ at: str_(h.at), to: h.to })),
    });
  });
  out.sort((x, y) => y.ts - x.ts);
  return out.slice(0, ACCT.orders);
}

// ---- sessions ----
function newSession_(uid, remember) {
  const props = PropertiesService.getScriptProperties();
  const now = Date.now();
  const mine = [];
  sweep_(props, (k, v) => {
    if (k.indexOf('ses:') !== 0 && k.indexOf('rst:') !== 0) return false;
    if (!(v.exp > now)) return true;                                  // expired: cleaned up
    if (k.indexOf('ses:') === 0 && v.u === uid) mine.push({ k: k, exp: v.exp });
    return false;
  });
  mine.sort((x, y) => x.exp - y.exp);
  while (mine.length >= ACCT.maxSessions) props.deleteProperty(mine.shift().k);   // oldest device signed out
  const token = 'k1.' + rand_();
  const exp = now + (remember ? ACCT.session : ACCT.sessionShort) * 1000;
  props.setProperty('ses:' + sha_(token), JSON.stringify({ u: uid, exp: exp }));
  return { token: token, exp: exp };
}
// a valid session -> { hash, user } (the user re-read from the sheet), else null
function session_(token) {
  const h = tokenHash_(token);
  if (!h) return null;
  const props = PropertiesService.getScriptProperties();
  const rec = parse_(props.getProperty('ses:' + h));
  if (!rec) return null;
  if (!(rec.exp > Date.now())) { props.deleteProperty('ses:' + h); return null; }
  const user = users_(clientsSheet_(book_())).filter((u) => u.id === rec.u)[0];
  if (!user) { props.deleteProperty('ses:' + h); return null; }      // account deleted from the sheet
  return { hash: h, user: user };
}
function dropSessions_(uid, keepHash) {
  sweep_(PropertiesService.getScriptProperties(), (k, v) => k.indexOf('ses:') === 0 && v.u === uid && k !== 'ses:' + keepHash);
}
// deletes the session/reset properties for which test(key, value) is true
function sweep_(props, test) {
  const all = props.getProperties();
  Object.keys(all).forEach((k) => {
    if (k.indexOf('ses:') !== 0 && k.indexOf('rst:') !== 0) return;
    const v = parse_(all[k]);
    if (!v || test(k, v)) props.deleteProperty(k);
  });
}
function tokenHash_(t) { return typeof t === 'string' && TOKEN_RE.test(t) ? sha_(t) : ''; }
function parse_(s) { if (!s) return null; try { const o = JSON.parse(s); return o && typeof o === 'object' ? o : null; } catch (e) { return null; } }

// ---- "Clients" sheet ----
function clientsSheet_(ss) {
  let sh = ss.getSheetByName(SHEET_CLIENTS);
  if (!sh) sh = ss.insertSheet(SHEET_CLIENTS);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, CLIENT_HEAD.length).setValues([CLIENT_HEAD]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}
function users_(sh) {
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, CLIENT_HEAD.length).getValues().map((v, i) => ({
    row: i + 2, id: str_(v[C.id]), email: str_(v[C.email]).toLowerCase(), nom: str_(v[C.nom]), tel: tel_(v[C.tel]),
    adresse: str_(v[C.adresse]), ville: str_(v[C.ville]), cree: v[C.cree], maj: v[C.maj], vu: v[C.vu],
    sel: str_(v[C.sel]), hash: str_(v[C.hash]), iter: Math.max(1, Math.floor(num_(v[C.iter])) || ACCT.iter),
  })).filter((u) => u.id && u.email);
}
// the row may have moved (someone sorted or deleted rows in the sheet): look the account up again by id
function refind_(sh, user) {
  const u = users_(sh).filter((x) => x.id === user.id)[0];
  if (!u) return null;
  ['nom', 'tel', 'adresse', 'ville', 'vu', 'sel', 'hash', 'iter', 'maj'].forEach((k) => { if (user[k] !== undefined) u[k] = user[k]; });
  return u;
}
function writeUser_(sh, u) {
  sh.getRange(u.row, 1, 1, CLIENT_HEAD.length).setValues([[
    "'" + u.id, cell_(u.email), cell_(u.nom), "'" + u.tel, cell_(u.adresse), cell_(u.ville), u.cree, u.maj, u.vu,
    "'" + u.sel, "'" + u.hash, u.iter,
  ]]);
}
function profile_(u) {
  const d = asDate_(u.cree);
  return { id: u.id, email: u.email, nom: u.nom, telephone: u.tel, adresse: u.adresse, ville: u.ville,
    depuis: d ? fmt_(d, 'dd/MM/yyyy') : '' };
}
// "Commandes" column holding the account id; created after the last used column if missing (create=true)
function acctCol_(sh, create) { return extraCol_(sh, ORDER_ACCT_COL, create); }
// any extra "Commandes" column, found by its header (accents/case ignored); new ones go after the last used column
function extraCol_(sh, name, create) {
  const width = Math.max(ORDER_HEAD.length, sh.getLastColumn());
  const head = sh.getRange(1, 1, 1, width).getValues()[0].map((h) => fold_(h));
  const i = head.indexOf(fold_(name));
  if (i >= 0) return i + 1;
  if (!create) return 0;
  const col = Math.max(ORDER_HEAD.length, head.filter(String).length ? head.length : 0) + 1;
  sh.getRange(1, col).setValue(name).setFontWeight('bold');
  return col;
}
// where the extra columns are, and how wide a row must be read to see them
function extras_(sh) {
  const width = Math.max(ORDER_HEAD.length, sh.getLastColumn());
  const head = sh.getRange(1, 1, 1, width).getValues()[0].map((h) => fold_(h));   // one read for every extra column
  const at = (name) => head.indexOf(fold_(name)) + 1;
  const acct = at(ORDER_ACCT_COL), pts = at(ORDER_PTS_COL), src = at(ORDER_SRC_COL);
  return { acct: acct, pts: pts, src: src, width: Math.max(ORDER_HEAD.length, acct, pts, src) };
}
// the ad source sent by script.js ({ s, m, c, a, t: utm source / medium / campaign / content / term, fb: the link
// carried a Meta click id, ref: referring host, at: time of that visit }) -> one readable cell, or '' when there is none
function adSource_(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return '';
  const p = (k) => (typeof v[k] === 'string' ? clean_(v[k], 100) : '');
  const s = p('s'), m = p('m'), c = p('c'), a = p('a'), t = p('t');
  const ref = /^[a-z0-9.-]{1,80}$/.test(String(v.ref || '').toLowerCase()) ? String(v.ref).toLowerCase() : '';
  const parts = [];
  if (s || m) parts.push([s, m].filter(Boolean).join(' / '));
  if (c) parts.push('campagne : ' + c);
  if (t) parts.push('ensemble : ' + t);
  if (a) parts.push('pub : ' + a);
  if (!parts.length && v.fb === true) parts.push('Facebook / Instagram (lien sans utm)');
  if (ref) parts.push('depuis ' + ref);
  if (!parts.length) return '';
  const when = Number(v.at), now = Date.now();
  if (when > now - 8 * 86400000 && when < now + 86400000) parts.push('visite du ' + fmt_(new Date(when), 'dd/MM/yyyy HH:mm'));
  return cell_(parts.join(' · ').slice(0, 400));
}

// ---- crypto + validation ----
function email_(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  return s.length <= 254 && EMAIL_RE.test(s) ? s : '';
}
function weak_(pw, email) {
  if (typeof pw !== 'string' || pw.length < ACCT.pwMin) return 'weak_password';
  if (pw.length > ACCT.pwMax) return 'bad_field';
  if (pw.toLowerCase() === email || /^(.)\1+$/.test(pw) || /^(?:12345678|123456789|1234567890|password|motdepasse|azertyuiop?|qwertyuiop?)$/i.test(pw)) return 'weak_password';
  return '';
}
// PBKDF2-HMAC-SHA256, one 32-byte block (RFC 8018). Apps Script's HMAC takes and returns signed Byte[].
function pbkdf2_(pw, saltHex, iter) {
  const key = utf8_(pw);
  let u = Utilities.computeHmacSha256Signature(unhex_(saltHex).concat([0, 0, 0, 1]), key);
  const t = u.slice();
  for (let i = 1; i < iter; i++) {
    u = Utilities.computeHmacSha256Signature(u, key);
    for (let j = 0; j < t.length; j++) t[j] ^= u[j];
  }
  return hex_(t);
}
function utf8_(s) {
  const e = unescape(encodeURIComponent(String(s)));
  const out = [];
  for (let i = 0; i < e.length; i++) { const c = e.charCodeAt(i); out.push(c > 127 ? c - 256 : c); }
  return out;
}
function hex_(bytes) { return bytes.map((x) => ('0' + (x & 255).toString(16)).slice(-2)).join(''); }
function unhex_(h) {
  const out = [];
  for (let i = 0; i + 1 < h.length; i += 2) { const c = parseInt(h.substr(i, 2), 16); out.push(c > 127 ? c - 256 : c); }
  return out;
}
function sha_(s) { return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8)); }
function shortHash_(s) { return sha_('kobg-acct:' + s).slice(0, 32); }
// 32 random bytes from two UUIDv4 (122 random bits each), base64url without padding (43 chars)
function rand_() {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
    Utilities.getUuid() + Utilities.getUuid() + Date.now(), Utilities.Charset.UTF_8)).replace(/=+$/, '');
}
function salt_() { return sha_(Utilities.getUuid() + Utilities.getUuid()).slice(0, 32); }

// ---------- sheets ----------
function book_() {
  const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  const ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Aucun Google Sheet : ouvrez ce script depuis le tableur (Extensions › Apps Script) ou renseignez SPREADSHEET_ID.');
  return ss;
}
function ordersSheet_(ss) {
  let sh = ss.getSheetByName(SHEET_ORDERS);
  if (!sh) sh = ss.insertSheet(SHEET_ORDERS);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, ORDER_HEAD.length).setValues([ORDER_HEAD]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange('A2:A').setNumberFormat('dd/MM/yyyy HH:mm');
  }
  return sh;
}
function columnB_(sh) {
  const last = sh.getLastRow();
  return last < 2 ? [] : sh.getRange(2, 2, last - 1, 1).getValues().map((r) => str_(r[0]));
}
// "Gestion" sheet: { sh, cols: {id, statut, note, maj, hist} (1-based), byId: { id: {row, statut, note, maj, hist} } }
function gestion_(ss) {
  let sh = ss.getSheetByName(SHEET_ADMIN);
  if (!sh) sh = ss.insertSheet(SHEET_ADMIN);
  const width = Math.max(1, sh.getLastColumn());
  const head = sh.getLastRow() ? sh.getRange(1, 1, 1, width).getValues()[0].map((h) => fold_(h)) : [];
  const cols = {};
  let next = head.filter(String).length ? head.length : 0;
  Object.keys(ADMIN_COLS).forEach((k) => {
    let i = -1;
    ADMIN_COLS[k].some((alias) => { i = head.indexOf(fold_(alias)); return i >= 0; });
    if (i < 0) { i = next++; sh.getRange(1, i + 1).setValue(ADMIN_COLS[k][0]).setFontWeight('bold'); }
    cols[k] = i + 1;
  });
  if (sh.getFrozenRows() < 1) sh.setFrozenRows(1);
  const byId = {};
  const last = sh.getLastRow();
  if (last >= 2) {
    const w = Math.max(cols.id, cols.statut, cols.note, cols.maj, cols.hist);
    sh.getRange(2, 1, last - 1, w).getValues().forEach((v, i) => {
      const id = str_(v[cols.id - 1]);
      if (!id) return;
      let hist = [];
      try { hist = JSON.parse(String(v[cols.hist - 1] || '[]')); } catch (e) { hist = []; }
      byId[id] = { row: i + 2, id: id, statut: str_(v[cols.statut - 1]) || 'Nouvelle', note: str_(v[cols.note - 1]),
        maj: v[cols.maj - 1] && asDate_(v[cols.maj - 1]) ? fmt_(asDate_(v[cols.maj - 1]), 'dd/MM/yyyy HH:mm') : str_(v[cols.maj - 1]),
        hist: Array.isArray(hist) ? hist : [] };
    });
  }
  return { sh: sh, cols: cols, byId: byId };
}
function writeGestion_(g, r) {
  if (!r.row) { r.row = Math.max(1, g.sh.getLastRow()) + 1; g.byId[r.id] = r; }
  const hist = r.hist.slice(-LIMITS.hist);
  g.sh.getRange(r.row, g.cols.id).setValue(cell_(r.id));
  g.sh.getRange(r.row, g.cols.statut).setValue(cell_(r.statut));
  g.sh.getRange(r.row, g.cols.note).setValue(cell_(r.note, true));
  g.sh.getRange(r.row, g.cols.maj).setValue(cell_(r.maj));
  g.sh.getRange(r.row, g.cols.hist).setValue(JSON.stringify(hist));
}

// ---------- club KOBG (e-mail sign-up) + avis clients, from the site footer / product pages ----------
// action 'subscribe': { email, consent: true, page } -> onglet « Newsletter », one line per e-mail (a second
//   sign-up with the same address changes nothing and answers the same, so nobody can test who is subscribed).
//   Unsubscribe: the person writes to info@ (promised in the form's consent text); the team sets Statut to
//   « Désinscrit » (or deletes the line). Export: Fichier › Télécharger › CSV, only lines whose Statut is « Inscrit ».
// action 'review': { nom, ville, produit, page, note 1-5, texte, telephone?, consent: true } -> onglet « Avis »
//   with Statut « À modérer ». NOTHING is published automatically: the team reads it, checks the order (phone),
//   and copies the approved ones by hand into assets/reviews.js (source 'site').
const SHEET_NEWS = 'Newsletter';
const NEWS_HEAD = ['Date', 'E-mail', 'Statut', 'Consentement', 'Page'];
const SHEET_REVIEWS = 'Avis';
const REVIEW_HEAD = ['Date', 'Statut', 'Note (1-5)', 'Nom', 'Ville', 'Produit', 'Avis', 'Téléphone (vérification, jamais publié)', 'Page', 'Accord de publication'];
const NEWS_CONSENT = 'Accepte de recevoir par e-mail les nouveautés, arrivages et conseils (loi 09-08)';
const REVIEW_CONSENT = 'Accepte la publication du prénom, de la ville et de l’avis après vérification';
const TRUST_LIMITS = { perKey: 5, perKeySec: 3600, global: 120, globalSec: 600, reviewMin: 10, reviewMax: 1000 };

function tabSheet_(ss, name, head) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}
// rate limit shared by both actions: per key (e-mail / phone / name) and overall
function trustRate_(cache, key) {
  const k = 'rl:t:' + key, n = Number(cache.get(k) || 0), all = Number(cache.get('rl:tall') || 0);
  if (n >= TRUST_LIMITS.perKey) return 'too_many';
  if (all >= TRUST_LIMITS.global) return 'busy';
  cache.put(k, String(n + 1), TRUST_LIMITS.perKeySec);
  cache.put('rl:tall', String(all + 1), TRUST_LIMITS.globalSec);
  return '';
}
function subscribe_(b) {
  if (clean_(b.kobg_hp, 10)) return ok_({ saved: true });       // bot filled the hidden field: answer as usual, store nothing
  const email = email_(b.email);
  if (!email) return fail_('bad_field', { field: 'email' });
  if (b.consent !== true) return fail_('bad_field', { field: 'consent' });
  const page = clean_(b.page, 120);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return fail_('busy');
  try {
    const limited = trustRate_(CacheService.getScriptCache(), 'n:' + email);
    if (limited) return fail_(limited);
    const sh = tabSheet_(book_(), SHEET_NEWS, NEWS_HEAD);
    const n = sh.getLastRow() - 1;
    const known = n > 0 && sh.getRange(2, 2, n, 1).getValues().some((r) => String(r[0]).trim().toLowerCase() === email);
    if (!known) sh.appendRow([new Date(), cell_(email), 'Inscrit', NEWS_CONSENT, cell_(page)]);
  } finally {
    lock.releaseLock();
  }
  return ok_({ saved: true });
}
function review_(b) {
  if (clean_(b.kobg_hp, 10)) return ok_({ saved: true });
  const nom = clean_(b.nom, 60), ville = clean_(b.ville, 60), produit = clean_(b.produit, 120), page = clean_(b.page, 120);
  const texte = clean_(b.texte, TRUST_LIMITS.reviewMax, true);
  const note = Number(b.note);
  const telRaw = clean_(b.telephone, 20);
  const tel = telRaw ? phone_(telRaw) : '';
  if (nom.length < 2) return fail_('bad_field', { field: 'nom' });
  if (!(Number.isInteger(note) && note >= 1 && note <= 5)) return fail_('bad_field', { field: 'note' });
  if (texte.length < TRUST_LIMITS.reviewMin) return fail_('bad_field', { field: 'texte' });
  if (telRaw && !tel) return fail_('bad_field', { field: 'telephone' });
  if (b.consent !== true) return fail_('bad_field', { field: 'consent' });
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return fail_('busy');
  try {
    const limited = trustRate_(CacheService.getScriptCache(), 'r:' + (tel || nom.toLowerCase()));
    if (limited) return fail_(limited);
    const sh = tabSheet_(book_(), SHEET_REVIEWS, REVIEW_HEAD);
    sh.appendRow([new Date(), 'À modérer', note, cell_(nom), cell_(ville), cell_(produit), cell_(texte, true), tel ? "'" + tel : '', cell_(page), REVIEW_CONSENT]);
  } finally {
    lock.releaseLock();
  }
  const to = PropertiesService.getScriptProperties().getProperty('NOTIFY_EMAIL') || NOTIFY_EMAIL;
  if (to) {
    try {
      MailApp.sendEmail({
        to: to, name: 'Site Knockout Boxing Gear',
        subject: 'Nouvel avis à modérer · ' + note + '/5 · ' + nom.replace(/[\r\n]/g, ' '),
        body: ['Nouvel avis reçu sur le site (non publié).', '', 'Note : ' + note + '/5', 'Nom : ' + nom, 'Ville : ' + ville,
          'Produit : ' + produit, 'Téléphone : ' + (tel || '—'), '', texte, '',
          'À vérifier dans l’onglet « ' + SHEET_REVIEWS + ' » du Google Sheet des commandes. Pour le publier : le recopier dans assets/reviews.js.'].join('\n'),
      });
    } catch (e) { console.warn('review e-mail not sent: ' + e); }
  }
  return ok_({ saved: true });
}

// ---------- e-mail ----------
function notify_(id, f, lines, t, warn) {
  const to = PropertiesService.getScriptProperties().getProperty('NOTIFY_EMAIL') || NOTIFY_EMAIL;
  if (!to) return;
  try {
    MailApp.sendEmail({
      to: to,
      name: 'Site Knockout Boxing Gear',
      subject: 'Nouvelle commande ' + id + ' · ' + t.total + ' DH · ' + f.ville,
      body: [
        'Nouvelle commande ' + id, '',
        'Client : ' + f.nom, 'Téléphone : ' + f.tel, 'Ville : ' + f.ville, '',
        lines.map((l) => l.qty + ' × ' + l.name + [l.colour, l.size].filter(String).map((x) => ' · ' + x).join('') + ' — ' + l.lineTotal + ' DH').join('\n'), '',
        'Sous-total : ' + t.sub + ' DH',
        t.pct ? 'Remise ' + t.code + ' (-' + t.pct + ' %) : -' + t.discount + ' DH' : '',
        'Livraison : ' + (t.delivery ? t.delivery + ' DH' : 'offerte'),
        t.points ? 'Points fidélité utilisés : -' + t.points + ' DH' : '',
        'À encaisser à la livraison : ' + t.total + ' DH',
        warn.length ? '\n' + warn.join('\n') : '', '',
        'Gérer la commande : ' + SITE_URL + 'admin',
      ].filter((x) => x !== null).join('\n'),
    });
  } catch (e) {
    console.warn('notification e-mail not sent: ' + e);
  }
}

// ---------- loyalty points (programme fidélité) ----------
// The tab « Points » is a ledger: one line per change, never rewritten. A customer's balance is the
// sum of their lines, so the team can audit it, and correct it with the admin panel (or a hand-typed
// line « ajustement »). Every write happens under the script lock (orders, status changes, adjustments).
// - earned: when an order linked to an account is set to « Livrée », the amount actually paid (after
//   promo and points, delivery included) is added to the customer's eligible purchases; the points owed
//   are floor(purchases / LOYALTY.step) × LOYALTY.reward minus what was already earned (the rest carries over);
// - reverted: a delivered order moved to any other status (« Retournée », a mistaken click…) takes its
//   purchases back out and the same formula removes the points it made cross a threshold;
// - used: points taken off an order at checkout are debited at once; « Annulée » or « Retournée » gives
//   them back, and moving the order back to an active status debits them again.
// Each order's lines say what it already did, so setting the same status twice changes nothing.
const SHEET_POINTS = 'Points';
const POINTS_HEAD = ['Date', 'ID client', 'E-mail', 'N° commande', 'Type', 'Points (DH)', 'Achats comptés (DH)', 'Solde après', 'Motif'];
const PT = { date: 0, client: 1, email: 2, order: 3, type: 4, pts: 5, spend: 6, bal: 7, motif: 8 };
const PTS = { max: 1000000, adjustMax: 100000, history: 60, adminHistory: 25, clientHistory: 500, clientOrders: 300, motif: 200 };
const EARN_TYPES = ['gain', 'retrait'];               // lines that carry purchases (and points earned from them)
const USE_TYPES = ['utilisation', 'remboursement'];   // points spent on an order / given back
const PTS_LABELS = {                                   // what the customer sees (the team's « Motif » stays internal)
  gain: 'Commande livrée', retrait: 'Commande retournée ou annulée : achat décompté',
  utilisation: 'Utilisés sur une commande', remboursement: 'Points rendus (commande annulée ou retournée)',
  roue: 'Roue de la chance',
};

function pointsSheet_(ss) {
  let sh = ss.getSheetByName(SHEET_POINTS);
  if (!sh) sh = ss.insertSheet(SHEET_POINTS);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, POINTS_HEAD.length).setValues([POINTS_HEAD]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}
function ledger_(ss) {
  const sh = pointsSheet_(ss);
  const last = sh.getLastRow();
  const rows = last < 2 ? [] : sh.getRange(2, 1, last - 1, POINTS_HEAD.length).getValues().map((v) => ({
    at: v[PT.date], client: str_(v[PT.client]).replace(/^'/, ''), email: str_(v[PT.email]), order: str_(v[PT.order]).replace(/^'/, ''),
    type: fold_(v[PT.type]), pts: Math.round(num_(v[PT.pts])), spend: num_(v[PT.spend]), bal: num_(v[PT.bal]), motif: str_(v[PT.motif]),
  })).filter((r) => r.client);
  return { sh: sh, rows: rows };
}
function pointsOf_(L, uid) {
  const rows = L.rows.filter((r) => r.client === uid);
  let balance = 0, spend = 0, earned = 0;
  rows.forEach((r) => {
    balance += r.pts;
    if (EARN_TYPES.indexOf(r.type) >= 0) { spend += r.spend; earned += r.pts; }
  });
  return { balance: balance, spend: spend, earned: earned, rows: rows };
}
function orderPoints_(L, id) {
  let spend = 0, earned = 0, used = 0;
  L.rows.forEach((r) => {
    if (r.order !== id) return;
    if (EARN_TYPES.indexOf(r.type) >= 0) { spend += r.spend; earned += r.pts; }
    else if (USE_TYPES.indexOf(r.type) >= 0) used += r.pts;
  });
  return { spend: spend, earned: earned, used: used };
}
// appends one ledger line (call with the script lock held); returns the new balance
function addPoints_(L, e) {
  const balance = pointsOf_(L, e.client.id).balance + e.pts;
  const at = new Date();
  L.sh.appendRow([at, "'" + e.client.id, cell_(e.client.email || ''), e.order ? "'" + e.order : '', e.type, e.pts, e.spend || 0, balance, cell_(e.motif || '')]);
  L.rows.push({ at: at, client: e.client.id, order: e.order || '', type: e.type, pts: e.pts, spend: e.spend || 0, bal: balance, motif: e.motif || '' });
  return { balance: balance };
}
// what the browser gets: balance, purchases counted, how far the next reward is
function summary_(p) {
  const left = ((p.spend % LOYALTY.step) + LOYALTY.step) % LOYALTY.step;
  return { balance: p.balance, spend: p.spend, earned: p.earned, step: LOYALTY.step, reward: LOYALTY.reward,
    progress: p.spend > 0 ? left : 0, next: LOYALTY.step - (p.spend > 0 ? left : 0) };
}
function historyLine_(r) {
  const d = asDate_(r.at);
  return { at: d ? fmt_(d, 'dd/MM/yyyy') : str_(r.at), order: r.order, type: has(PTS_LABELS, r.type) ? r.type : 'ajustement',
    label: has(PTS_LABELS, r.type) ? PTS_LABELS[r.type] : 'Ajustement par notre équipe', pts: r.pts, spend: r.spend };
}
// the points requested at checkout: 0 (none), a whole number of DH, or -1 (refused)
function wantPoints_(v) {
  if (v == null || v === '' || v === 0 || v === false) return 0;
  return typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= PTS.max ? v : -1;
}
// a status change on order row v: write the ledger lines it implies (lock held); returns notes for the history
function syncPoints_(ss, v, ex, status) {
  const uid = ex.acct ? str_(v[ex.acct - 1]).replace(/^'/, '') : '';
  if (!uid) return [];                                            // guest order: no points
  const id = str_(v[1]);
  const paid = Math.max(0, Math.round(num_(v[13])));
  const used = ex.pts ? Math.max(0, Math.round(num_(v[ex.pts - 1]))) : 0;
  const L = ledger_(ss);
  const user = users_(clientsSheet_(ss)).filter((u) => u.id === uid)[0] || { id: uid, email: '' };
  const o = orderPoints_(L, id);
  const out = [];
  const wantSpend = status === 'Livrée' ? paid : 0;
  if (o.spend !== wantSpend) {
    const p = pointsOf_(L, uid);
    const spend = p.spend - o.spend + wantSpend;
    const delta = Math.floor(Math.max(0, spend) / LOYALTY.step) * LOYALTY.reward - p.earned;
    const diff = wantSpend - o.spend;
    const r = addPoints_(L, { client: user, order: id, type: wantSpend ? 'gain' : 'retrait', pts: delta, spend: diff,
      motif: wantSpend ? 'Commande livrée : ' + diff + ' DH d’achats comptés' : 'Commande passée en « ' + status + ' » : ' + (-diff) + ' DH d’achats décomptés' });
    out.push('Fidélité : ' + (diff > 0 ? '+' : '') + diff + ' DH d’achats comptés, ' + (delta > 0 ? '+' : '') + delta + ' points (solde ' + r.balance + ').');
  }
  const wantUsed = status === 'Annulée' || status === 'Retournée' ? 0 : -used;
  if (o.used !== wantUsed) {
    const back = wantUsed > o.used;
    const r = addPoints_(L, { client: user, order: id, type: back ? 'remboursement' : 'utilisation', pts: wantUsed - o.used,
      motif: back ? 'Commande passée en « ' + status + ' » : points utilisés rendus' : 'Commande repassée en « ' + status + ' » : points de nouveau utilisés' });
    out.push('Fidélité : ' + (back ? '+' : '') + (wantUsed - o.used) + ' points ' + (back ? 'rendus' : 'de nouveau débités') + ' (solde ' + r.balance + ').');
  }
  return out;
}
// admin view of one customer: profile, balance, latest ledger lines with the team's motif
function clientInfo_(L, user, limit, wheel) {
  const p = pointsOf_(L, user.id);
  return Object.assign({ id: user.id, email: user.email || '', nom: user.nom || '', gone: !!user.gone }, summary_(p), {
    history: p.rows.slice(-(limit || PTS.adminHistory)).reverse().map((r) => Object.assign(historyLine_(r), { motif: r.motif, solde: r.bal })),
    wheel: wheel ? wheelOf_(wheel, user.id, true) : null,
  });
}
// the customers behind a list of orders (admin 'list' / 'update')
function clientsOf_(orders) {
  const ids = {};
  orders.forEach((o) => { if (o && o.client) ids[o.client] = 1; });
  if (!Object.keys(ids).length) return {};
  const ss = book_();
  const L = ledger_(ss);
  const W = wheelRows_(ss).rows;
  const out = {};
  users_(clientsSheet_(ss)).forEach((u) => { if (ids[u.id]) out[u.id] = clientInfo_(L, u, 0, W); });
  Object.keys(ids).forEach((id) => { if (!out[id]) out[id] = clientInfo_(L, { id: id, email: '', nom: '', gone: true }, 0, W); });
  return out;
}
function adminPoints_(b) {
  const uid = str_(b.client).slice(0, 60);
  const ss = book_();
  const user = uid && users_(clientsSheet_(ss)).filter((u) => u.id === uid)[0];
  if (!user) return fail_('not_found');
  return ok_({ client: clientInfo_(ledger_(ss), user, 0, wheelRows_(ss).rows) });
}
// manual correction from the admin panel: whole points, + or -, with a reason (kept in « Motif »)
function adjustPoints_(b) {
  const uid = str_(b.client).slice(0, 60);
  const delta = Number(b.delta);
  if (!Number.isInteger(delta) || !delta || Math.abs(delta) > PTS.adjustMax || typeof b.delta !== 'number') return fail_('bad_points');
  const reason = clean_(b.reason, PTS.motif);
  if (reason.length < 3) return fail_('bad_reason');
  const order = ID_RE.test(String(b.order || '')) ? String(b.order) : '';
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return fail_('busy');
  try {
    const ss = book_();
    const user = uid && users_(clientsSheet_(ss)).filter((u) => u.id === uid)[0];
    if (!user) return fail_('not_found');
    const L = ledger_(ss);
    addPoints_(L, { client: user, order: order, type: 'ajustement', pts: delta, motif: 'Ajustement admin : ' + reason });
    return ok_({ client: clientInfo_(L, user, 0, wheelRows_(ss).rows) });
  } finally {
    lock.releaseLock();
  }
}

// ---------- admin: customer accounts (« Clients » view) ----------
// Only these profile fields ever leave the script: never Sel / Empreinte / Itérations, sessions or reset tokens.
function adminProfile_(u) {
  const c = asDate_(u.cree), v = asDate_(u.vu);
  return { id: u.id, email: u.email || '', nom: u.nom || '', tel: u.tel || '', adresse: u.adresse || '', ville: u.ville || '',
    cree: c ? fmt_(c, 'dd/MM/yyyy') : '', creeTs: c ? c.getTime() : 0, vu: v ? fmt_(v, 'dd/MM/yyyy HH:mm') : '', gone: !!u.gone };
}
// orders of each account, from the "Commandes" sheet (one read)
function ordersByClient_(ss) {
  const sh = ss.getSheetByName(SHEET_ORDERS);
  const out = {};
  if (!sh || sh.getLastRow() < 2) return out;
  const ex = extras_(sh);
  if (!ex.acct) return out;
  const g = gestion_(ss);
  sh.getRange(2, 1, sh.getLastRow() - 1, ex.width).getValues().forEach((v) => {
    const uid = str_(v[ex.acct - 1]).replace(/^'/, ''), id = str_(v[1]);
    if (!uid || !id) return;
    const d = asDate_(v[0]), gest = g.byId[id];
    (out[uid] = out[uid] || []).push({ id: id, ts: d ? d.getTime() : 0, recu: d ? fmt_(d, 'dd/MM/yyyy HH:mm') : str_(v[0]),
      statut: gest && STATUSES.indexOf(gest.statut) >= 0 ? gest.statut : 'Nouvelle', total: num_(v[13]), nb: num_(v[8]),
      articles: list_(v[5]), points: ex.pts ? num_(v[ex.pts - 1]) : 0 });
  });
  return out;
}
function adminClients_() {
  const ss = book_();
  const users = users_(clientsSheet_(ss));
  const L = ledger_(ss);
  const byOrders = ordersByClient_(ss);
  const W = wheelRows_(ss).rows;
  const sums = {};
  L.rows.forEach((r) => {
    const t = sums[r.client] = sums[r.client] || { balance: 0, spend: 0, earned: 0, moves: 0 };
    t.balance += r.pts; t.moves += 1;
    if (EARN_TYPES.indexOf(r.type) >= 0) { t.spend += r.spend; t.earned += r.pts; }
  });
  const row = (u) => {
    const t = sums[u.id] || { balance: 0, spend: 0, earned: 0, moves: 0 };
    const os = byOrders[u.id] || [];
    const last = os.reduce((m, o) => (o.ts >= (m ? m.ts : -1) ? o : m), null);
    return Object.assign(adminProfile_(u), summary_(t), { moves: t.moves, orders: os.length,
      active: os.filter((o) => o.statut !== 'Annulée' && o.statut !== 'Retournée').length,
      lastOrder: last ? last.recu : '', lastOrderTs: last ? last.ts : 0, lastOrderId: last ? last.id : '',
      wheel: wheelOf_(W, u.id, true) });
  };
  const known = {};
  const list = users.map((u) => { known[u.id] = 1; return row(u); });
  // deleted accounts that still have points or orders stay visible (marked « compte supprimé »)
  Object.keys(sums).concat(Object.keys(byOrders)).forEach((id) => {
    if (known[id]) return;
    known[id] = 1;
    const mail = (L.rows.filter((r) => r.client === id)[0] || {}).email || '';
    list.push(row({ id: id, email: mail, nom: '', tel: '', adresse: '', ville: '', gone: true }));
  });
  list.sort((a, b) => b.balance - a.balance || b.creeTs - a.creeTs);
  return ok_({ now: Date.now(), clients: list });
}
function adminClient_(b) {
  const uid = str_(b.client).slice(0, 60);
  if (!uid) return fail_('not_found');
  const ss = book_();
  const L = ledger_(ss);
  const os = (ordersByClient_(ss)[uid] || []).sort((x, y) => y.ts - x.ts).slice(0, PTS.clientOrders);
  let user = users_(clientsSheet_(ss)).filter((u) => u.id === uid)[0];
  if (!user) {
    const mine = L.rows.filter((r) => r.client === uid);
    if (!mine.length && !os.length) return fail_('not_found');
    user = { id: uid, email: (mine[0] || {}).email || '', nom: '', gone: true };
  }
  os.forEach((o) => { const p = orderPoints_(L, o.id); o.pointsEarned = p.earned; });
  return ok_({ profile: adminProfile_(user), client: clientInfo_(L, user, PTS.clientHistory, wheelRows_(ss).rows), orders: os });
}

// ---------- prize wheel (« Roue de la chance ») ----------
// One spin per visitor, drawn HERE (the browser only animates the answer):
// - the draw uses Utilities.getUuid() (Java's UUID.randomUUID, a SecureRandom source) through SHA-256,
//   with rejection sampling, so every one of the 1 000 000 « tickets » is equally likely;
// - the result goes back as a token « w1.<spin>.<slice>.<prize>.<time>.<HMAC-SHA256> » signed with the
//   WHEEL_SECRET script property (created by setup() or at the first spin): the browser keeps it and
//   shows the same result on every visit; an edited token fails the signature;
// - claim (signed-in customer): one claim per spin, per account, per e-mail and per phone number,
//   checked in the « Roue » tab under the script lock. Points go to the loyalty ledger (type « roue »),
//   a discount becomes a one-time, 30-day discount checked again at checkout, a gift waits in the
//   customer's file for the team (« À remettre » -> « Remis »).
// Clearing the browser's storage gives a new SPIN, never a second PRIZE: the claim is what is unique.
//
// ODDS: one line per slice, in %, clockwise from the pointer (top). They must add up to exactly 100
// and none may be 0 (else the wheel refuses to spin: wheel_off). A prize on two slices has its odds split
// between them. Keep « slices » in the SAME ORDER as SLICES in assets/wheel.js, and the list of prizes
// (« Lots », article 4) in reglement-jeu in sync.
const WHEEL = {
  on: true,                               // false = the wheel answers wheel_off (the site hides it)
  slices: [
    { key: 'pts10',      label: '10 points',           kind: 'points', value: 10,  odds: 24.1575 },
    { key: 'gant',       label: 'Gants de sac Rival RB10 Intelli-Shock Noir/Rouge', kind: 'cadeau', value: 0,   odds: 0.01 },
    { key: 'pts25',      label: '25 points',           kind: 'points', value: 25,  odds: 24.1575 },
    { key: 'pts50',      label: '50 points',           kind: 'points', value: 50,  odds: 1.665 },
    { key: 'pct50',      label: '50 % de réduction',   kind: 'remise', value: 50,  odds: 0.01 },
    { key: 'pts10',      label: '10 points',           kind: 'points', value: 10,  odds: 24.1575 },
    { key: 'protecteur', label: 'Protecteur corporel Rival (Body Shield)', kind: 'cadeau', value: 0,   odds: 0.01 },
    { key: 'pts25',      label: '25 points',           kind: 'points', value: 25,  odds: 24.1575 },
    { key: 'pct20',      label: '20 % de réduction',   kind: 'remise', value: 20,  odds: 1.665 },
    { key: 'pts100',     label: '100 points',          kind: 'points', value: 100, odds: 0.01 },
  ],
  claimDays: 30,        // a spin can be claimed (account created / signed in) up to 30 days later
  discountDays: 30,     // a won discount is valid 30 days after the claim, for ONE order
  perHour: 400,         // spins per hour for the whole site (brake against scripted spinning)
};
const WHEEL_CODE = 'ROUE';                // « Code promo » column of an order that used a wheel discount
const SHEET_WHEEL = 'Roue';
const WHEEL_HEAD = ['Réclamé le', 'ID tirage', 'Tiré le', 'Lot', 'Code lot', 'Type', 'Valeur', 'ID client', 'E-mail', 'Téléphone',
  'Valable jusqu’au', 'Statut', 'Commande', 'Mis à jour le', 'Note'];
const WC = { at: 0, spin: 1, drawn: 2, label: 3, key: 4, kind: 5, value: 6, client: 7, email: 8, tel: 9, until: 10, status: 11, order: 12, maj: 13, note: 14 };
const WS = { credited: 'Crédité', toUse: 'À utiliser', used: 'Utilisée', toGive: 'À remettre', given: 'Remis' };
const SPIN_RE = /^w1\.([A-Za-z0-9]{16})\.(\d{1,2})\.([a-z0-9]{1,24})\.([0-9a-z]{6,10})\.([A-Za-z0-9_-]{43})$/;

// odds -> integer « tickets » out of 1 000 000 per slice, or null when the config is invalid
function wheelOdds_() {
  const ppm = WHEEL.slices.map((s) => Math.round(Number(s.odds) * 10000));
  const total = ppm.reduce((a, b) => a + b, 0);
  return total === 1000000 && ppm.every((p) => p > 0) ? ppm : null;
}
// ticket r in [0, 1e6) -> slice index
function wheelPick_(r, ppm) {
  let acc = 0;
  for (let i = 0; i < ppm.length; i++) { acc += ppm[i]; if (r < acc) return i; }
  return ppm.length - 1;
}
// uniform integer in [0, n), n <= 2^32: 32 bits of SHA-256(two random UUIDs), rejection sampling (no modulo bias)
function randBelow_(n) {
  const lim = Math.floor(4294967296 / n) * n;
  for (;;) {
    const d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid(), Utilities.Charset.UTF_8);
    const x = (((d[0] & 255) * 16777216) + ((d[1] & 255) << 16) + ((d[2] & 255) << 8) + (d[3] & 255)) >>> 0;
    if (x < lim) return x % n;
  }
}
function wheelSecret_(create) {
  const props = PropertiesService.getScriptProperties();
  let s = props.getProperty('WHEEL_SECRET') || '';
  if (s.length < 32 && create) { s = rand_() + rand_(); props.setProperty('WHEEL_SECRET', s); }
  return s.length >= 32 ? s : '';
}
function wheelSign_(secret, body) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature('kobg-wheel:' + body, secret)).replace(/=+$/, '');
}
function wheelToken_(secret, sp) {
  const body = ['w1', sp.id, sp.i, sp.key, sp.t.toString(36)].join('.');
  return body + '.' + wheelSign_(secret, body);
}
// a token from the browser -> { id, i, key, t, slice } when the signature is right, else null
function wheelRead_(token) {
  const m = typeof token === 'string' ? SPIN_RE.exec(token) : null;
  if (!m) return null;
  const secret = wheelSecret_(false);
  if (!secret) return null;
  if (!safeEq_(m[5], wheelSign_(secret, token.slice(0, token.lastIndexOf('.'))))) return null;
  const i = Number(m[2]);
  // the prize is the one that was drawn, even if the slices were reordered since
  const slice = WHEEL.slices[i] && WHEEL.slices[i].key === m[3] ? WHEEL.slices[i] : WHEEL.slices.filter((s) => s.key === m[3])[0];
  if (!slice) return null;
  return { id: m[1], i: WHEEL.slices.indexOf(slice), key: m[3], t: parseInt(m[4], 36), slice: slice };
}
function wheelReply_(token, sp, claimed) {
  const s = sp.slice;
  return { token: token, slice: sp.i, prize: { key: s.key, label: s.label, kind: s.kind, value: s.value },
    at: sp.t, claimBy: sp.t + WHEEL.claimDays * 864e5, claimed: !!claimed, discountDays: WHEEL.discountDays };
}

// { token? } -> the visitor's result: the same one again for a valid token, else a new draw
function wheelSpin_(b) {
  const ppm = wheelOdds_();
  if (!ppm) console.error('WHEEL : les probabilités doivent faire 100 % au total, sans case à 0.');
  if (!WHEEL.on || !ppm) return fail_('wheel_off');
  if (b.token != null) {
    const sp = wheelRead_(b.token);
    if (sp) return ok_(Object.assign(wheelReply_(b.token, sp, wheelRows_(book_()).rows.some((r) => r.spin === sp.id)), { again: true }));
  }
  const cache = CacheService.getScriptCache();
  const hk = 'wh:h:' + Math.floor(Date.now() / 3600000);
  const n = Number(cache.get(hk) || 0);
  if (n >= WHEEL.perHour) return fail_('busy');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return fail_('busy');
  let token, sp;
  try {
    const secret = wheelSecret_(true);
    const i = wheelPick_(randBelow_(1000000), ppm);
    let id = '';
    while (id.length < 16) id += rand_().replace(/[^A-Za-z0-9]/g, '');
    sp = { id: id.slice(0, 16), i: i, key: WHEEL.slices[i].key, t: Date.now(), slice: WHEEL.slices[i] };
    token = wheelToken_(secret, sp);
    // spin counters (claims are in the « Roue » tab): { n, by: { prizeKey: n }, since }
    const props = PropertiesService.getScriptProperties();
    const st = parse_(props.getProperty('WHEEL_STATS')) || {};
    const by = st.by && typeof st.by === 'object' ? st.by : {};
    by[sp.key] = (Number(by[sp.key]) || 0) + 1;
    props.setProperty('WHEEL_STATS', JSON.stringify({ n: (Number(st.n) || 0) + 1, by: by, since: Number(st.since) || Date.now() }));
    cache.put(hk, String(n + 1), 3700);
  } finally {
    lock.releaseLock();
  }
  return ok_(wheelReply_(token, sp, false));
}

// { token, session } -> the prize goes to the signed-in account (once per spin / account / e-mail / phone)
function wheelClaim_(s, b) {
  if (!WHEEL.on) return fail_('wheel_off');
  const sp = wheelRead_(b.token);
  if (!sp) return fail_('wheel_bad');
  if (Date.now() - sp.t > WHEEL.claimDays * 864e5) return fail_('wheel_expired');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return fail_('busy');
  try {
    const ss = book_();
    const W = wheelRows_(ss, true);
    const u = s.user;
    if (W.rows.some((r) => r.spin === sp.id)) return fail_('wheel_used', { mine: W.rows.some((r) => r.spin === sp.id && r.client === u.id) });
    if (W.rows.some((r) => r.client === u.id)) return fail_('wheel_account');
    if (W.rows.some((r) => (r.email && r.email === u.email) || (u.tel && r.tel === u.tel))) return fail_('wheel_person');
    const p = sp.slice;
    const now = new Date();
    const until = p.kind === 'remise' ? new Date(now.getTime() + WHEEL.discountDays * 864e5) : '';
    const status = p.kind === 'points' ? WS.credited : p.kind === 'remise' ? WS.toUse : WS.toGive;
    const r = { row: W.sh.getLastRow() + 1, at: now, spin: sp.id, drawn: new Date(sp.t), label: p.label, key: p.key, kind: p.kind,
      value: p.value, client: u.id, email: u.email, tel: u.tel, until: until, status: status, order: '', maj: now, note: '' };
    W.sh.appendRow([now, "'" + r.spin, r.drawn, cell_(r.label), r.key, r.kind, r.value, "'" + u.id, cell_(u.email), "'" + (u.tel || ''),
      until, status, '', now, '']);
    W.rows.push(r);
    let balance = null;
    if (p.kind === 'points') balance = addPoints_(ledger_(ss), { client: u, type: 'roue', pts: p.value, motif: 'Roue de la chance : ' + p.label + ' (tirage ' + sp.id + ')' }).balance;
    const out = { wheel: wheelOf_(W.rows, u.id) };
    if (balance != null) out.balance = balance;
    return ok_(out);
  } finally {
    lock.releaseLock();
  }
}

function wheelSheet_(ss) {
  let sh = ss.getSheetByName(SHEET_WHEEL);
  if (!sh) sh = ss.insertSheet(SHEET_WHEEL);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, WHEEL_HEAD.length).setValues([WHEEL_HEAD]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}
// the claims: { sh, rows } (sh is null when the tab doesn't exist yet and create is false)
function wheelRows_(ss, create) {
  const sh = create ? wheelSheet_(ss) : ss.getSheetByName(SHEET_WHEEL);
  if (!sh || sh.getLastRow() < 2) return { sh: sh, rows: [] };
  const q = (v) => str_(v).replace(/^'/, '');
  return { sh: sh, rows: sh.getRange(2, 1, sh.getLastRow() - 1, WHEEL_HEAD.length).getValues().map((v, i) => ({
    row: i + 2, at: v[WC.at], spin: q(v[WC.spin]), drawn: v[WC.drawn], label: str_(v[WC.label]), key: str_(v[WC.key]),
    kind: fold_(v[WC.kind]), value: num_(v[WC.value]), client: q(v[WC.client]), email: str_(v[WC.email]).toLowerCase(), tel: tel_(v[WC.tel]),
    until: v[WC.until], status: str_(v[WC.status]), order: q(v[WC.order]), maj: v[WC.maj], note: str_(v[WC.note]),
  })).filter((r) => r.spin) };
}
// lock held: change the status / order / note of a claim
function wheelWrite_(W, r, f) {
  const now = new Date();
  if (f.status != null) { r.status = f.status; W.sh.getRange(r.row, WC.status + 1).setValue(f.status); }
  if (f.order != null) { r.order = f.order; W.sh.getRange(r.row, WC.order + 1).setValue(f.order ? "'" + f.order : ''); }
  if (f.note) { r.note = (r.note ? r.note + '\n' : '') + fmt_(now, 'dd/MM/yyyy HH:mm') + ' ' + f.note; W.sh.getRange(r.row, WC.note + 1).setValue(cell_(r.note, true)); }
  r.maj = now;
  W.sh.getRange(r.row, WC.maj + 1).setValue(now);
}
// a claim as the customer (and the admin panel) sees it; state: credited | active | used | expired | pending | given
function wheelView_(r, admin) {
  const until = asDate_(r.until), at = asDate_(r.at);
  const state = r.kind === 'points' ? 'credited'
    : r.kind === 'remise' ? (r.status === WS.used ? 'used' : until && until.getTime() > Date.now() ? 'active' : 'expired')
      : (r.status === WS.given ? 'given' : 'pending');
  const o = { key: r.key, label: r.label, kind: r.kind, value: r.value, state: state, claimed: at ? fmt_(at, 'dd/MM/yyyy') : '',
    until: until ? fmt_(until, 'dd/MM/yyyy') : '', untilTs: until ? until.getTime() : 0, order: r.order };
  if (admin) Object.assign(o, { spin: r.spin, client: r.client, email: r.email, status: r.status, note: r.note, claimedTs: at ? at.getTime() : 0 });
  return o;
}
function wheelOf_(rows, uid, admin) {
  const r = rows.filter((x) => x.client === uid)[0];
  return r ? wheelView_(r, admin) : null;
}
// the account's discount that can be used now (claimed, not used, not expired)
function wheelActive_(rows, uid) {
  return rows.filter((r) => r.client === uid && r.kind === 'remise' && r.status !== WS.used && !r.order
    && asDate_(r.until) && asDate_(r.until).getTime() > Date.now() && r.value > 0 && r.value <= 100)[0] || null;
}
// status change of an order that used a wheel discount (lock held): cancelled / returned gives it back
// (while still valid), back to an active status takes it again if it is still free
function wheelSync_(ss, v, ex, status) {
  if (str_(v[10]).toUpperCase() !== WHEEL_CODE) return [];
  const id = str_(v[1]);
  const uid = ex.acct ? str_(v[ex.acct - 1]).replace(/^'/, '') : '';
  const W = wheelRows_(ss);
  const mine = W.rows.filter((r) => r.kind === 'remise' && r.order === id)[0];
  if (status === 'Annulée' || status === 'Retournée') {
    if (!mine) return [];
    wheelWrite_(W, mine, { status: WS.toUse, order: '', note: 'Rendue : commande ' + id + ' passée en « ' + status + ' »' });
    const until = asDate_(mine.until);
    return ['Roue de la chance : remise -' + mine.value + ' % rendue au client' + (until ? ' (valable jusqu’au ' + fmt_(until, 'dd/MM/yyyy') + ')' : '') + '.'];
  }
  if (mine) return [];
  const free = uid ? W.rows.filter((r) => r.client === uid && r.kind === 'remise' && r.status !== WS.used && !r.order)[0] : null;
  if (free) {
    wheelWrite_(W, free, { status: WS.used, order: id, note: 'De nouveau utilisée : commande ' + id + ' repassée en « ' + status + ' »' });
    return ['Roue de la chance : remise -' + free.value + ' % de nouveau utilisée par cette commande.'];
  }
  return ['⚠ Roue de la chance : la remise de cette commande a été réutilisée ailleurs : vérifiez le total à encaisser.'];
}

// admin: spins, claims per prize, latest claims
function adminWheel_() {
  const st = parse_(PropertiesService.getScriptProperties().getProperty('WHEEL_STATS')) || {};
  const by = st.by && typeof st.by === 'object' ? st.by : {};
  const rows = wheelRows_(book_()).rows;
  const prizes = [], seen = {};
  WHEEL.slices.forEach((s) => {
    if (seen[s.key]) { seen[s.key].odds = Math.round((seen[s.key].odds + Number(s.odds)) * 10000) / 10000; seen[s.key].slices++; return; }
    const mine = rows.filter((r) => r.key === s.key).map((r) => wheelView_(r));
    prizes.push(seen[s.key] = { key: s.key, label: s.label, kind: s.kind, value: s.value, odds: Number(s.odds), slices: 1,
      spins: Number(by[s.key]) || 0, claims: mine.length,
      open: mine.filter((x) => x.state === 'active' || x.state === 'pending').length,
      used: mine.filter((x) => x.state === 'used' || x.state === 'given').length });
  });
  const recent = rows.map((r) => wheelView_(r, true)).sort((a, b) => b.claimedTs - a.claimedTs).slice(0, 200);
  return ok_({ on: WHEEL.on, valid: !!wheelOdds_(), since: Number(st.since) || 0, spins: Number(st.n) || 0, claims: rows.length,
    prizes: prizes, recent: recent, gifts: recent.filter((x) => x.state === 'pending') });
}
// admin: { spin, given: true|false } — a gift handed to the customer (or back to « À remettre »)
function wheelGift_(b) {
  const spin = str_(b.spin).slice(0, 20);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return fail_('busy');
  try {
    const W = wheelRows_(book_());
    const r = W.rows.filter((x) => x.spin === spin && x.kind === 'cadeau')[0];
    if (!r) return fail_('not_found');
    const to = b.given === false ? WS.toGive : WS.given;
    if (r.status !== to) wheelWrite_(W, r, { status: to, note: to === WS.given ? 'Marqué remis (admin)' : 'Remis annulé (admin)' });
    return ok_({ wheel: wheelView_(r, true) });
  } finally {
    lock.releaseLock();
  }
}

// ---------- helpers ----------
function ok_(o) { return json_(Object.assign({ ok: true, version: VERSION }, o || {})); }
function fail_(code, o) { return json_(Object.assign({ ok: false, error: code, version: VERSION }, o || {})); }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

// one-line text from the browser: no control characters, single spaces, capped
function clean_(v, max, multiline) {
  let s = String(v == null ? '' : v).normalize('NFC');
  s = multiline ? s.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n')
    : s.replace(/\s+/g, ' ');
  return s.replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2066-\u2069]/g, '').trim().slice(0, max);
}
// text for the " / "-separated item columns: the separator can't appear inside an item ("Noir/Rouge" stays)
function listItem_(v, max) { return clean_(v, max).replace(/\s+\/\s*|\s*\/\s+/g, '/'); }
// Articles / Taille / Couleur: one entry per line, aligned by position, so empty entries are kept
// (no trim: "M / " is two lines, the second without a size)
function listCell_(parts) {
  const s = parts.join(' / ');
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}
// a value about to enter the sheet: text starting with = + - @ is stored as text, never run as a formula
function cell_(v, multiline) {
  const s = clean_(v, 5000, multiline);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}
// Moroccan mobile -> 0XXXXXXXXX, or '' (same rule as phoneOK() in script.js)
function phone_(v) {
  const d = String(v == null ? '' : v).replace(/[\s.\-()/]/g, '');
  return /^(?:(?:\+|00)?212|0)[67]\d{8}$/.test(d) ? d.replace(/^(?:\+|00)?212/, '0') : '';
}
function tel_(v) {
  const s = str_(v).replace(/^'/, '');
  return /^\d{9}$/.test(s) ? '0' + s : s;          // a number the sheet stored without its leading 0
}
function slug_(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-'); }
function fold_(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
function str_(v) { return v == null ? '' : String(v).trim(); }
function list_(v) { return v == null ? '' : String(v); }          // keeps the empty last entry of "M / "
function num_(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
function fmt_(d, pattern) { return Utilities.formatDate(d, TZ, pattern); }
function asDate_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]') return isNaN(v.getTime()) ? null : v;
  const s = str_(v);
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) { const d = new Date(s); return isNaN(d.getTime()) ? null : d; }
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(s);
  if (!m) return null;
  const p2 = (x) => ('0' + x).slice(-2);
  try { return Utilities.parseDate(p2(m[1]) + '/' + p2(m[2]) + '/' + m[3] + ' ' + p2(m[4]) + ':' + m[5] + ':' + (m[6] || '00'), TZ, 'dd/MM/yyyy HH:mm:ss'); } catch (e) { return null; }
}
function newId_() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';     // no 0/O, 1/I (same as script.js)
  const hex = Utilities.getUuid().replace(/-/g, '');
  let tail = '';
  for (let i = 0; i < 4; i++) tail += abc[parseInt(hex.substr(i * 2, 2), 16) % 32];
  return 'KOBG-' + fmt_(new Date(), 'yyMMdd') + '-' + tail;
}

// ---------- to run by hand from the Apps Script editor ----------
// Creates the tabs (Commandes, Gestion, Clients, Points) with their headers. Safe to run again.
function setup() {
  const ss = book_();
  const sh = ordersSheet_(ss);
  acctCol_(sh, true);
  extraCol_(sh, ORDER_PTS_COL, true);
  extraCol_(sh, ORDER_SRC_COL, true);
  gestion_(ss);
  clientsSheet_(ss);
  pointsSheet_(ss);
  wheelSheet_(ss);
  leadsSheet_(ss);
  tabSheet_(ss, SHEET_NEWS, NEWS_HEAD);
  tabSheet_(ss, SHEET_REVIEWS, REVIEW_HEAD);
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('ADMIN_KEY') || '';
  console.log('Onglets « ' + SHEET_ORDERS + ' », « ' + SHEET_ADMIN + ' », « ' + SHEET_CLIENTS + ' », « ' + SHEET_POINTS + ' », « ' + SHEET_WHEEL + ' » et « ' + SHEET_LEADS + ' » prêts.');
  console.log(wheelSecret_(true) ? 'WHEEL_SECRET prêt (signature des tirages de la roue).' : 'ATTENTION : WHEEL_SECRET impossible à créer.');
  console.log(wheelOdds_() ? 'Roue de la chance : probabilités OK (total 100 %), ' + (WHEEL.on ? 'activée.' : 'DÉSACTIVÉE (WHEEL.on = false).')
    : 'ATTENTION : probabilités de la roue invalides (total ≠ 100 % ou case à 0) : la roue refusera de tourner.');
  console.log('E-mails restants aujourd’hui (liens de réinitialisation, notifications) : ' + MailApp.getRemainingDailyQuota());
  console.log(key.length >= LIMITS.adminKeyMin ? 'ADMIN_KEY configurée.' : 'ADMIN_KEY manquante : lancez generateAdminKey().');
  CacheService.getScriptCache().remove('catalog');                 // read it now, not a cached copy
  const cat = catalog_();
  if (catalogErr_.length) console.log('Lecture du catalogue, erreurs : ' + catalogErr_.join(' | '));
  console.log(cat && catalogFrom_ ? 'Catalogue lu : ' + catalogFrom_ + ' (' + Object.keys(cat).length + ' produits)'
    : cat ? 'ATTENTION : catalogue injoignable, dernière copie connue utilisée.'
    : 'ATTENTION : catalogue illisible (' + CATALOG_URL + (CATALOG_BACKUP_URL ? ' et ' + CATALOG_BACKUP_URL : '') + ') : prix des commandes NON vérifiés.');
}
// Times one password hash (ACCT.iter rounds of PBKDF2). Aim for well under a second; lower ACCT.iter if not.
function benchmarkHash() {
  const t0 = Date.now();
  pbkdf2_('benchmark-password', salt_(), ACCT.iter);
  console.log(ACCT.iter + ' itérations PBKDF2 : ' + (Date.now() - t0) + ' ms par connexion.');
}
// Generates a strong admin key, saves it in ADMIN_KEY and prints it ONCE in the execution log.
// Running it again replaces the key and signs every admin out.
function generateAdminKey() {
  const key = 'kobg-' + Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
  PropertiesService.getScriptProperties().setProperty('ADMIN_KEY', key);
  CacheService.getScriptCache().remove('adm:lock');
  console.log('Nouvelle clé admin (copiez-la dans un gestionnaire de mots de passe) : ' + key);
}
