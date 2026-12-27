/* ═══════════════════════════════════════════════════════════════════════
   offline.js — File d'attente hors-ligne + synchronisation

   Flux :
     submitForm() échoue réseau
       → queuePlein(payload)         : sauve dans localStorage
       → updateOfflineBadge()        : badge "N en attente" dans le header
     window 'online'  / SW message
       → syncQueue()                 : complète les prix station, envoie chaque entrée → GAS
       → clearFromQueue(id)          : retire les succès
       → événement 'plein-added'     : main.js rafraîchit l'historique et les stats
═══════════════════════════════════════════════════════════════════════ */

import { GAS_URL, APP_TOKEN, FUEL_KEYS } from './config.js';
import { showFeedback } from './ui.js';
import { getIdToken, isAuthed, authEnabled, promptLogin, getUser, sessionExpiree } from './auth.js';
import { getStationPricesAt } from './secteur.js';

const QUEUE_KEY = 'suivi_e85_offline_queue';

/* W82 — anti-rebond du retry visibilitychange : sans garde, initOffline
   retente syncQueue() à CHAQUE retour au premier plan (bascule d'onglet,
   verrouillage/déverrouillage mobile…), même juste après une sync réussie. */
const VISIBILITY_RETRY_MIN_MS = 30_000;
let _lastSyncAttemptTs = 0;

const PRIX_STATION_MAX_MS = 15_000;   // W110 : au-delà, le plein part sans attendre les relevés

/* ─── File d'attente (localStorage) ─────────────────────────────────── */

export function getQueue() {
  try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]'); }
  catch { return []; }
}

export function getPendingCount() { return getQueue().length; }

/** Ajoute un plein à la file, rattaché au compte de l'appareil (même session expirée).
 *  Stockage saturé : nouvel essai sans la photo du ticket. Renvoie { sansPhoto }, ou
 *  null si rien n'a pu être enregistré. */
export function queuePlein(payload) {
  const queue = getQueue();
  const email = getUser()?.email || sessionExpiree() || '';
  const { ticketPhoto, ...sansPhoto } = payload;
  for (const p of ticketPhoto ? [payload, sansPhoto] : [payload]) {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify([...queue, { id: Date.now(), ts: new Date().toISOString(), email, payload: p }]));
      updateOfflineBadge();
      return { sansPhoto: p !== payload };
    } catch { /* quota : essai suivant */ }
  }
  return null;
}

function clearFromQueue(id) {
  const queue = getQueue().filter(e => e.id !== id);
  localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
}

/** W110 — Prix station du plein, complétés par les relevés de la station à sa date.
 *  Un carburant présent mais vide a été cherché à la saisie (station qui n'en vend pas) :
 *  il reste vide. Best-effort : l'envoi du plein n'est jamais bloqué. */
async function _completerPrixStation({ station, date, stationPrices }) {
  const connus = stationPrices || {};
  const absents = FUEL_KEYS.filter(k => !(k in connus));
  if (!station || !date || !absents.length) return connus;
  let minuteur;
  try {
    const releves = await Promise.race([
      getStationPricesAt(station, date),
      new Promise(r => { minuteur = setTimeout(r, PRIX_STATION_MAX_MS, {}); }),
    ]);
    return { ...connus, ...Object.fromEntries(absents.filter(k => releves[k] > 0).map(k => [k, releves[k]])) };
  } catch {
    return connus;
  } finally {
    clearTimeout(minuteur);
  }
}

/* ─── Synchronisation ────────────────────────────────────────────────── */

export async function syncQueue({ manual = false } = {}) {
  const queue = getQueue();
  if (!queue.length) {
    if (manual) showFeedback('info', 'Rien à synchroniser', 'Aucun plein en attente.');
    return;
  }
  // W82 — on n'arme la garde visibilitychange que sur une vraie tentative de sync
  // (file non vide) : une sync à vide ne fait aucun appel réseau à débruiter.
  _lastSyncAttemptTs = Date.now();

  // U7 — si l'auth est active mais l'utilisateur déconnecté, on diffère le flush
  // jusqu'à la reconnexion (sinon le GAS rejetterait les pleins en mode strict).
  if (authEnabled() && !isAuthed()) {
    if (manual) {
      const s = queue.length > 1;
      showFeedback(
        'info',
        '🔐 Reconnexion requise',
        `Reconnecte-toi pour envoyer ${queue.length} plein${s ? 's' : ''} en attente.`,
      );
      promptLogin();   // relance l'invite Google ; auth-changed relancera la sync
    }
    return;
  }

  // Un plein saisi par un autre compte attend la reconnexion de ce compte.
  const email = getUser()?.email;
  const aEnvoyer = queue.filter(e => !e.email || !email || e.email === email);
  if (!aEnvoyer.length) {
    if (manual) showFeedback('info', 'Pleins d’un autre compte', `Reconnectez-vous avec ${queue[0].email} pour les envoyer.`);
    return;
  }

  let synced = 0;
  let failed = 0;
  let offline = false;

  for (const entry of aEnvoyer) {
    try {
      const { payload } = entry;
      if (payload.station) payload.stationPrices = await _completerPrixStation(payload);
      const idToken = getIdToken();   // U7 — token FRAIS (celui mis en file peut avoir expiré)
      const json = await fetch(GAS_URL, {
        method: 'POST', redirect: 'follow',
        body: JSON.stringify({ ...payload, token: APP_TOKEN, idToken }), // S6 + U7
      }).then(r => r.json());

      if (json.success) {
        clearFromQueue(entry.id);
        synced++;
      } else {
        failed++;
      }
    } catch {
      /* Toujours hors-ligne — on arrête pour ne pas flood */
      offline = true;
      break;
    }
  }

  updateOfflineBadge();

  if (synced > 0) {
    const s = synced > 1;
    showFeedback(
      'success',
      `${synced} plein${s ? 's' : ''} synchronisé${s ? 's' : ''} ✓`,
      `Les pleins enregistrés hors-ligne ont été envoyés à Google Sheets.`,
    );
    /* Même mise à jour qu'après un plein saisi en ligne (historique, stats, accueil) */
    window.dispatchEvent(new window.CustomEvent('plein-added'));
  }

  if (failed > 0) {
    showFeedback('error', 'Sync partielle', `${failed} plein${failed > 1 ? 's' : ''} non synchronisé${failed > 1 ? 's' : ''} — vérifiez votre accès à Google Sheets.`);
  }

  if (manual && offline && synced === 0 && failed === 0) {
    showFeedback('error', '📵 Toujours hors-ligne', 'Connexion indisponible — vos pleins restent en file d\'attente.');
  }
}

/* ─── Badge header ───────────────────────────────────────────────────── */

export function updateOfflineBadge() {
  const n     = getPendingCount();
  const badge = document.getElementById('offlineBadge');
  if (!badge) return;
  if (n > 0) {
    badge.textContent = `📵 ${n} hors-ligne`;
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }
}

/* ─── Encart « Mode hors-ligne » (visible seulement hors-ligne) ──────── */

export function updateOfflineRow() {
  const row = document.getElementById('offlineRow');
  if (!row) return;
  row.hidden = navigator.onLine;
}

/* ─── Init ───────────────────────────────────────────────────────────── */

export function initOffline() {
  /* W82 — baseline de la garde visibilitychange remise à zéro à l'init : le
     1er retour au premier plan après le démarrage doit pouvoir synchroniser. */
  _lastSyncAttemptTs = 0;

  /* Affichage initial du badge + encart hors-ligne */
  updateOfflineBadge();
  updateOfflineRow();

  /* Badge cliquable → sync manuelle (visible en ligne comme hors-ligne dès
     qu'un plein est en file). Sur session expirée, syncQueue relance la
     connexion ; sinon il envoie la file. */
  const badge = document.getElementById('offlineBadge');
  if (badge) {
    badge.setAttribute('role', 'button');
    badge.setAttribute('tabindex', '0');
    badge.setAttribute('aria-label', 'Synchroniser les pleins en attente');
    badge.addEventListener('click', () => syncQueue({ manual: true }));
    badge.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); syncQueue({ manual: true }); }
    });
  }

  /* Sync automatique dès le retour réseau */
  window.addEventListener('online', () => {
    updateOfflineRow();
    showFeedback('info', '🌐 Connexion rétablie', 'Synchronisation des pleins en attente…');
    // Session expirée pendant la coupure : le dire et proposer la reconnexion.
    syncQueue({ manual: getPendingCount() > 0 && authEnabled() && !isAuthed() });
  });

  /* Passage hors-ligne : afficher l'encart d'information */
  window.addEventListener('offline', () => {
    updateOfflineRow();
    showFeedback('info', '📵 Hors-ligne', 'Vos pleins seront mis en file d\'attente et envoyés au retour du réseau.');
  });

  /* Retour au premier plan : retenter la sync (l'événement « online » n'est pas
     fiable sur PWA mobile / iOS — c'est ce déclencheur qui débloque la file).
     W82 — anti-rebond : on ignore un retour au premier plan survenant moins de
     VISIBILITY_RETRY_MIN_MS après la dernière tentative de sync, pour éviter un
     appel réseau à chaque bascule d'onglet / verrouillage-déverrouillage mobile. */
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !navigator.onLine) return;
    if (Date.now() - _lastSyncAttemptTs < VISIBILITY_RETRY_MIN_MS) return;
    syncQueue();
  });

  /* Message reçu du Service Worker (Background Sync) */
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', e => {
      if (e.data?.type === 'SYNC_PLEINS') syncQueue();
    });
  }

  /* Enregistrer un Background Sync si le navigateur le supporte */
  if ('serviceWorker' in navigator && 'SyncManager' in window) {
    navigator.serviceWorker.ready
      .then(reg => reg.sync.register('sync-pleins'))
      .catch(() => { /* silencieux si non supporté */ });
  }
}
