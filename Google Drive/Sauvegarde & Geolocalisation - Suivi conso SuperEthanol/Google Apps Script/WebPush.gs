// ============================================================
//  SUIVI CONSO CARBURANTS — Web Push VAPID (sans payload)   v3.4.0.1
//  Roadmap S10
//
//  Envoi de notifications Web Push SANS payload (RFC 8030) depuis
//  Google Apps Script. Pas de chiffrement applicatif (RFC 8291) :
//  le Service Worker récupère les textes via ?action=pushMessages (W128).
//  Seule l'authentification VAPID (JWT ES256, courbe P-256) est requise.
//
//  ⚠️ Apps Script (V8) ne supporte PAS BigInt → la signature ECDSA
//  est déléguée à la librairie jsrsasign, chargée à la volée depuis un
//  CDN (eval) — pattern standard et fiable pour le VAPID en GAS.
//
//  ── MISE EN PLACE (une seule fois) ─────────────────────────
//    1. Executer  generateVapidKeys()  → loggue la clé PUBLIQUE.
//       (la clé PRIVÉE est stockée dans les Propriétés du script).
//    2. Coller la clé PUBLIQUE loggée dans  js/config.js :
//         export const VAPID_PUBLIC_KEY = '<...>';
//    3. (Optionnel) Propriété de script  VAPID_SUBJECT  = 'mailto:vous@email'.
//    4. (Optionnel) Propriété  SEUIL_PUSH_E85  = 0.70  (€/L).
//    5. Tester :  testEnvoyerPush()  (après s'être abonné dans l'app).
//
//  Dépend des globales de Code.gs / RefreshPrix.gs :
//    SPREADSHEET_ID, PUSHSUBS_SHEET, jsonResponse()
// ============================================================

// Source jsrsasign (signature ES256/P-256). CDN réputé, chargé via eval.
var JSRSASIGN_URL =
  'https://cdnjs.cloudflare.com/ajax/libs/jsrsasign/11.1.0/jsrsasign-all-min.js';

// ── Récupère le code de jsrsasign (cache best-effort) ────────
function _getJsrsasignSrc() {
  var cache = CacheService.getScriptCache();
  var src = null;
  try { src = cache.get('jsrsasign_src'); } catch (e) { src = null; }
  if (!src) {
    src = UrlFetchApp.fetch(JSRSASIGN_URL, { muteHttpExceptions: true }).getContentText();
    try { cache.put('jsrsasign_src', src, 21600); } catch (e) { /* > 100 Ko → non caché */ }
  }
  return src;
}

// ── Helpers octets / hex / base64url ─────────────────────────
function _hexToBytes(hex) {
  var a = [];
  for (var i = 0; i < hex.length; i += 2) a.push(parseInt(hex.substr(i, 2), 16));
  return a;
}
function _toSigned(arr) { return arr.map(function (v) { v &= 0xff; return v > 127 ? v - 256 : v; }); }
function _b64url(arr)   { return Utilities.base64EncodeWebSafe(_toSigned(arr)).replace(/=+$/, ''); }

// ─────────────────────────────────────────────────────────────
//  Génère la paire de clés VAPID (jsrsasign). Stocke la privée
//  (hex) dans les Propriétés, loggue la publique (base64url, 65 o).
// ─────────────────────────────────────────────────────────────
function generateVapidKeys() {
  // jsrsasign référence navigator/window au chargement → shims (scope partagé par eval)
  var navigator = { appName: 'Netscape', userAgent: 'GAS', appVersion: '5.0' };
  var window = {};
  var src = _getJsrsasignSrc();
  eval(src);                                   // expose KJUR / KEYUTIL dans ce scope
  if (typeof KEYUTIL === 'undefined') throw new Error('jsrsasign non chargé.');

  var kp      = KEYUTIL.generateKeypair('EC', 'secp256r1');
  var prvHex  = kp.prvKeyObj.prvKeyHex;        // scalaire privé (hex)
  var pubHex  = kp.pubKeyObj.pubKeyHex;        // "04" + X + Y (non compressé)
  if (prvHex.length < 64) prvHex = ('0'.repeat(64) + prvHex).slice(-64); // pad 32 o

  var pubB64 = _b64url(_hexToBytes(pubHex));

  var props = PropertiesService.getScriptProperties();
  props.setProperty('VAPID_PRIVATE', prvHex);
  props.setProperty('VAPID_PUBLIC',  pubB64);

  Logger.log('✅ VAPID généré.');
  Logger.log('VAPID_PUBLIC_KEY (à coller dans js/config.js) :\n' + pubB64);
  return { publicKey: pubB64 };
}

// ─────────────────────────────────────────────────────────────
//  Prépare l'envoi : charge jsrsasign et la clé privée une seule fois.
//  Retourne envoyer(endpoint) → code HTTP, ou null si VAPID n'est pas prêt.
// ─────────────────────────────────────────────────────────────
function _pushEmetteur_() {
  var props   = PropertiesService.getScriptProperties();
  var prvHex  = props.getProperty('VAPID_PRIVATE');
  var pubB64  = props.getProperty('VAPID_PUBLIC');
  var subject = props.getProperty('VAPID_SUBJECT')
             || ('mailto:' + (Session.getEffectiveUser().getEmail() || 'no-reply@example.com'));
  if (!prvHex || !pubB64) { Logger.log('VAPID non configuré — exécuter generateVapidKeys().'); return null; }

  // jsrsasign référence navigator/window au chargement → shims (scope partagé par eval)
  var navigator = { appName: 'Netscape', userAgent: 'GAS', appVersion: '5.0' };
  var window = {};
  var src = _getJsrsasignSrc();
  eval(src);                                   // KJUR disponible dans ce scope
  if (typeof KJUR === 'undefined') { Logger.log('jsrsasign non chargé — push annulée.'); return null; }

  var prvKey = new KJUR.crypto.ECDSA({ curve: 'secp256r1', prv: prvHex });

  return function (endpoint) {
    var m       = String(endpoint).match(/^(https?:\/\/[^\/]+)/);
    var header  = JSON.stringify({ typ: 'JWT', alg: 'ES256' });
    var exp     = Math.floor(Date.now() / 1000) + 12 * 3600;   // < 24 h (RFC 8292)
    var payload = JSON.stringify({ aud: m ? m[1] : endpoint, exp: exp, sub: subject });
    var jwt     = KJUR.jws.JWS.sign('ES256', header, payload, prvKey);
    var resp = UrlFetchApp.fetch(endpoint, {
      method: 'post',
      muteHttpExceptions: true,
      contentLength: 0,
      headers: {
        'Authorization': 'vapid t=' + jwt + ', k=' + pubB64,
        'TTL': '86400',
        'Urgency': 'normal'
      }
    });
    var code = resp.getResponseCode();
    if (code < 200 || code >= 300) Logger.log('push code ' + code + ' : ' + resp.getContentText().slice(0, 120));
    return code;
  };
}

// ─────────────────────────────────────────────────────────────
//  W49 + W128 — Envoi du matin : prix bas et rappels d'entretien.
//  best = { E85:{station,prix}, GAZOLE:{...}, SP98:{...} } (clés
//  éventuellement absentes). Un abonné reçoit UN réveil (push sans payload) si :
//    • un carburant passe sous SON seuil (colonnes SeuilE85/SeuilGazole/SeuilSP98
//      de _PushSubs ; seuil absent ou ≤ 0 = carburant désactivé), ou
//    • il a activé les rappels d'entretien et une opération est à annoncer.
//  Les textes sont écrits dans la colonne Attente AVANT l'envoi ; le Service Worker
//  les lit par ?action=pushMessages. force=true ignore les seuils (test).
// ─────────────────────────────────────────────────────────────
function envoyerPushPrixBasMulti(best, force) {
  var subs = _readPushSubs();
  if (!subs.length) { Logger.log('Aucun abonné push.'); return; }

  var ss      = SpreadsheetApp.openById(SPREADSHEET_ID);
  var rappels = force ? {} : _rappelsParCompte_(ss, subs);
  var envois  = [];
  subs.forEach(function (s) {
    var messages = _messagesPrix_(best, s, force);
    var dus = s.entretien && rappels[s.email];
    if (dus) {
      rappelsNouveaux_(dus, s.vus).forEach(function (r) {
        messages.push({ t: r.titre, b: r.corps, tag: 'entretien-' + r.cle, url: './#/accueil' });
      });
    }
    // Rien de neuf à annoncer : on oublie quand même les opérations faites depuis.
    if (messages.length) envois.push({ sub: s, messages: messages, dus: dus });
    else if (dus) _ecrireVus_(ss, s, dus);
  });

  var ok = 0, gone = 0, err = 0;
  var envoyer = envois.length ? _pushEmetteur_() : null;
  if (envoyer) envois.forEach(function (e) {
    try {
      _ecrireAttente_(ss, e.sub.endpoint, e.messages);
      var code = envoyer(e.sub.endpoint);
      if (code === 404 || code === 410) { _removePushSub(e.sub.endpoint); gone++; }
      else if (code >= 200 && code < 300) {
        ok++;
        if (e.dus) _ecrireVus_(ss, e.sub, e.dus);   // échec d'envoi : le rappel repartira demain
      } else err++;
    } catch (ex) { err++; Logger.log('push err : ' + ex.message); }
  });
  Logger.log('Push du matin : ' + ok + ' ok, ' + gone + ' expirés, ' + err + ' erreurs, '
    + (subs.length - envois.length) + ' sans message.');
}

// Messages « prix bas » d'un abonné (prix du jour <= son seuil > 0).
function _messagesPrix_(best, s, force) {
  var noms = { E85: '🌿 E85', GAZOLE: '⚫ Gazole', SP98: '💧 SP98' };
  return Object.keys(noms).filter(function (k) {
    var seuil = Number(s.seuils && s.seuils[k]);
    var rec   = best && best[k];
    return rec && (force || (seuil > 0 && Number(rec.prix) <= seuil));
  }).map(function (k) {
    var rec = best[k];
    return {
      t: noms[k] + ' avantageux !',
      b: noms[k] + ' à ' + Number(rec.prix).toFixed(3) + ' €/L'
        + (rec.station ? '\n📍 ' + String(rec.station).replace(/^Secteur - /, '') : ''),
      tag: 'price-push-' + k, url: './#/carte'
    };
  });
}

// Rappels d'entretien par compte abonné. Une erreur ne bloque pas les alertes de prix.
function _rappelsParCompte_(ss, subs) {
  var out = {};
  var auj = Utilities.formatDate(new Date(), depTz_(ss), 'yyyy-MM-dd');
  subs.forEach(function (s) {
    if (!s.entretien || !s.email || out[s.email] !== undefined) return;
    try { out[s.email] = rappelsEntretienCompte_(ss, s.email, auj); }
    catch (e) { out[s.email] = null; Logger.log('W128 rappels : ' + e.message); }
  });
  return out;
}

// Notification d'essai demandée depuis les Réglages. Retourne le code HTTP (0 = envoi impossible).
function _envoyerEssai_(ss, endpoint) {
  try {
    var envoyer = _pushEmetteur_();
    if (!envoyer) return 0;
    _ecrireAttente_(ss, endpoint, [{ t: '🔔 Notification d’essai',
      b: 'Les rappels d’entretien arriveront ici, le matin.', tag: 'essai', url: './#/accueil' }]);
    return envoyer(endpoint);
  } catch (e) { Logger.log('W128 essai : ' + e.message); return 0; }
}

// ?action=pushMessages&endpoint=… : textes de la dernière push de CET appareil. L'adresse
// d'abonnement, longue et connue du seul appareil, tient lieu de clé d'accès.
function handlePushMessages(endpoint) {
  var ss  = SpreadsheetApp.openById(SPREADSHEET_ID);
  var sh  = ss.getSheetByName(PUSHSUBS_SHEET);
  var row = sh && endpoint ? sh.getDataRange().getValues().slice(1)
    .filter(function (r) { return String(r[0]) === String(endpoint); })[0] : null;
  return jsonResponse({ messages: row ? _jsonOu_(row[IDX_PUSH_ATTENTE], []) : [] });
}

// Rétrocompat : ancienne signature E85. station/prix → best={E85:...}.
function envoyerPushPrixBas(station, prix, force) {
  envoyerPushPrixBasMulti({ E85: { station: station, prix: prix } }, force);
}

// Test manuel : force l'envoi aux abonnés (ignore les seuils) avec des prix fictifs.
function testEnvoyerPush() {
  envoyerPushPrixBasMulti({
    E85:    { station: 'Test E85',    prix: 0.689 },
    GAZOLE: { station: 'Test Gazole', prix: 1.559 },
    SP98:   { station: 'Test SP98',   prix: 1.799 },
  }, true);
}

// ─────────────────────────────────────────────────────────────
//  Stockage des abonnements (_PushSubs) — appelé depuis doPost.
// ─────────────────────────────────────────────────────────────
//  Colonnes _PushSubs : A Endpoint · B p256dh · C auth · D Seuil(E85 hérité) ·
//  E Date · F SeuilE85 · G SeuilGazole · H SeuilSP98 · I Email ·
//  J Entretien (1 = rappels activés) · K EntretienVus { cle: etat } déjà annoncés ·
//  L Attente (textes de la dernière push).
//  La colonne D (héritée) reste écrite = SeuilE85 pour rétrocompat.
var PUSH_HEADERS = ['Endpoint', 'p256dh', 'auth', 'Seuil', 'Date', 'SeuilE85', 'SeuilGazole', 'SeuilSP98',
                    'Email', 'Entretien', 'EntretienVus', 'Attente'];
var IDX_PUSH_EMAIL = 8, IDX_PUSH_ENTRETIEN = 9, IDX_PUSH_VUS = 10, IDX_PUSH_ATTENTE = 11;

function handleSavePushSub(ss, payload, email) {
  var sub = payload.subscription;
  if (!sub || !sub.endpoint) return jsonResponse({ success: false, error: 'subscription manquante' });

  // Deux envois simultanés du même appareil créaient deux lignes, donc deux notifications.
  var lock = LockService.getScriptLock();
  try { lock.waitLock(10000); }
  catch (e) { return jsonResponse({ success: false, error: 'Serveur occupé, réessayez dans un instant.' }); }
  var res;
  try { res = _enregistrerPushSub_(ss, payload, email); }
  finally { SpreadsheetApp.flush(); lock.releaseLock(); }

  // Essai immédiat : compte vérifié seulement, et limité en nombre.
  if (payload.essai) res.essai = email && !rateLimit('push_' + email) ? _envoyerEssai_(ss, sub.endpoint) : 0;
  return jsonResponse(res);
}

function _enregistrerPushSub_(ss, payload, email) {
  var sub  = payload.subscription;
  var sh   = _getPushSubsSheet(ss);
  var data = sh.getDataRange().getValues();
  var keys = sub.keys || {};

  // Seuils par carburant : payload.seuils {E85,GAZOLE,SP98}. Rétrocompat :
  // ancien payload.seuil → E85 uniquement. '' = carburant désactivé.
  var seuils = payload.seuils || {};
  var sE85   = (seuils.E85    != null) ? seuils.E85    : (payload.seuil != null ? payload.seuil : '');
  var sGAZ   = (seuils.GAZOLE != null) ? seuils.GAZOLE : '';
  var sSP98  = (seuils.SP98   != null) ? seuils.SP98   : '';

  var i = 1;
  while (i < data.length && String(data[i][0]) !== sub.endpoint) i++;
  var avant = data[i] || [];
  var mailAvant = String(avant[IDX_PUSH_EMAIL] || '').toLowerCase();
  // Session Google expirée à l'ouverture de l'app : le compte déjà rattaché est gardé.
  var mail = email ? String(email).toLowerCase() : mailAvant;
  var entretien = payload.entretien ? 1 : '';
  var garde = entretien && mail === mailAvant;   // autre compte ou rappels coupés : on repart de zéro

  var row = [sub.endpoint, keys.p256dh || '', keys.auth || '',
             sE85 || '', new Date(), sE85 || '', sGAZ || '', sSP98 || '', mail,
             entretien, garde ? (avant[IDX_PUSH_VUS] || '') : '', garde ? (avant[IDX_PUSH_ATTENTE] || '') : ''];
  if (i < data.length) sh.getRange(i + 1, 1, 1, row.length).setValues([row]);
  else sh.appendRow(row);
  return { success: true, updated: i < data.length };
}

function _getPushSubsSheet(ss) {
  var sh = ss.getSheetByName(PUSHSUBS_SHEET);
  if (!sh) {
    sh = ss.insertSheet(PUSHSUBS_SHEET);
    sh.appendRow(PUSH_HEADERS);
    sh.getRange(1, 1, 1, PUSH_HEADERS.length)
      .setFontWeight('bold').setBackground('#1B3A5C').setFontColor('#FFFFFF');
    sh.setFrozenRows(1);
    return sh;
  }
  // Migration douce : complète les en-têtes manquants (seuils, U7 Email, W128 Entretien).
  if (String(sh.getRange(1, PUSH_HEADERS.length).getValue()) !== 'Attente') {
    sh.getRange(1, 1, 1, PUSH_HEADERS.length).setValues([PUSH_HEADERS])
      .setFontWeight('bold').setBackground('#1B3A5C').setFontColor('#FFFFFF');
  }
  return sh;
}

function _readPushSubs() {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  var sh = ss.getSheetByName(PUSHSUBS_SHEET);
  if (!sh) return [];
  return sh.getDataRange().getValues().slice(1)
    .filter(function (r, i, rows) {                    // une seule ligne par appareil
      return r[0] && rows.findIndex(function (x) { return x[0] === r[0]; }) === i;
    })
    .map(function (r) {
      // Seuils par carburant (F,G,H) ; repli E85 sur l'ancienne colonne D.
      var sE85 = (r[5] !== '' && r[5] != null) ? r[5] : r[3];
      return {
        endpoint: String(r[0]),
        keys: { p256dh: String(r[1] || ''), auth: String(r[2] || '') },
        seuil: r[3],                                   // rétrocompat
        seuils: { E85: sE85, GAZOLE: r[6], SP98: r[7] },
        email: String(r[IDX_PUSH_EMAIL] || '').toLowerCase(),   // U7 — compte rattaché
        entretien: Number(r[IDX_PUSH_ENTRETIEN]) === 1,          // W128
        vus: _jsonOu_(r[IDX_PUSH_VUS], {})
      };
    });
}

function _removePushSub(endpoint) {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  var sh = ss.getSheetByName(PUSHSUBS_SHEET);
  if (!sh) return;
  var data = sh.getDataRange().getValues();
  for (var i = data.length - 1; i >= 1; i--) {
    if (String(data[i][0]) === endpoint) sh.deleteRow(i + 1);
  }
}

function _jsonOu_(v, defaut) {
  try { return JSON.parse(String(v || '')) || defaut; } catch (e) { return defaut; }
}

// Écrit une cellule de la ligne de l'appareil, retrouvée à chaque fois (les lignes bougent).
function _ecrirePushCellule_(ss, endpoint, idx, valeur) {
  var sh = ss.getSheetByName(PUSHSUBS_SHEET);
  var i  = sh.getDataRange().getValues().findIndex(function (r, n) { return n > 0 && String(r[0]) === endpoint; });
  if (i > 0) sh.getRange(i + 1, idx + 1).setValue(valeur);
}

function _ecrireAttente_(ss, endpoint, messages) {
  _ecrirePushCellule_(ss, endpoint, IDX_PUSH_ATTENTE, JSON.stringify(messages));
  SpreadsheetApp.flush();   // lisible par l'appareil dès la réception
}

// Mémorise l'état des opérations en cours ; celles qui n'y sont plus sont oubliées.
function _ecrireVus_(ss, sub, dus) {
  var vus = {};
  dus.forEach(function (r) { vus[r.cle] = r.etat; });
  var json = JSON.stringify(vus);
  if (json !== JSON.stringify(sub.vus)) _ecrirePushCellule_(ss, sub.endpoint, IDX_PUSH_VUS, json);
}
