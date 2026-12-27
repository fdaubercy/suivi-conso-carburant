/* ═══════════════════════════════════════════════════════════════════════
   comptes.js — W96 · Données de l'appareil séparées par compte Google

   Les réglages, véhicules, dépenses et caches vivent dans des clés localStorage
   uniques. Quand un AUTRE compte se connecte (ou à la déconnexion), celles du
   compte sortant sont rangées dans « suivi_e85_compte:<email> » et celles du
   compte entrant sont remises en place. Les autres modules continuent de lire
   les mêmes clés.

   Hors périmètre :
     • la file hors-ligne : chaque plein y porte déjà l'email de son compte ;
     • les préférences de l'appareil (thème, page d'ouverture, blocs repliés).
   Une session EXPIRÉE ne range rien : le compte reste celui de l'appareil.
   ═══════════════════════════════════════════════════════════════════════ */
import {
  VEHICULES_KEY, LAST_VEHICULE_KEY, VEHICULES_META_KEY, VEHICULES_SYNC_KEY,
  HIST_CACHE_KEY, HIST_SINCE_KEY, SUPPR_ATTENTE_KEY, DRAFT_KEY, STATS_CACHE_KEY, HIST_SEEN_KEY, DERIVE_VU_KEY,
  KIT_PRIX_KEY, BUDGET_KEY, CO2_OBJECTIF_KEY, SURCONSO_KEY, PARAMS_META_KEY,
  COUT_POSE_KEY, COUT_CARTEGRISE_KEY, COUT_ENTRETIEN_KEY, SURCOUT_ASSURANCE_KEY, AIDE_DEDUITE_KEY,
  CARBURANT_REF_KEY, ECART_REF_KEY, PROJ_NB_RECENTS_KEY, CONSO_DIESEL_REF_KEY, VEHICULE_DIESEL_REF_KEY,
  DEPENSES_KEY, CONV_BY_VEH_KEY, PINNED_STATIONS_KEY, COMPTE_ACTIF_KEY, COMPTE_PREFIX,
} from './config.js';

/** Clés rangées puis restituées au compte. Toute clé synchronisée par
 *  parametres.js doit y figurer (vérifié par tests/comptes.test.js). */
export const CLES_COMPTE = [
  VEHICULES_KEY, LAST_VEHICULE_KEY, VEHICULES_META_KEY, VEHICULES_SYNC_KEY,
  KIT_PRIX_KEY, BUDGET_KEY, CO2_OBJECTIF_KEY, SURCONSO_KEY, PARAMS_META_KEY,
  COUT_POSE_KEY, COUT_CARTEGRISE_KEY, COUT_ENTRETIEN_KEY, SURCOUT_ASSURANCE_KEY, AIDE_DEDUITE_KEY,
  CARBURANT_REF_KEY, ECART_REF_KEY, PROJ_NB_RECENTS_KEY, CONSO_DIESEL_REF_KEY, VEHICULE_DIESEL_REF_KEY,
  DEPENSES_KEY, CONV_BY_VEH_KEY, PINNED_STATIONS_KEY, HIST_SEEN_KEY, DERIVE_VU_KEY, DRAFT_KEY,
  'notif_E85_seuil', 'notif_GAZOLE_seuil', 'notif_SP98_seuil',
  'notif_E85_enabled', 'notif_GAZOLE_enabled', 'notif_SP98_enabled',
  'notif_ENTRETIEN_enabled',                // W128 : réglage de l'appareil, propre au compte
  'notif_e85_enabled', 'notif_e85_seuil',   // ancien schéma, relu par notifications.js
];
/** Caches rechargés depuis le serveur : effacés, jamais rangés. */
export const CLES_CACHE = [HIST_CACHE_KEY, HIST_SINCE_KEY, SUPPR_ATTENTE_KEY, STATS_CACHE_KEY];

const _norm = email => String(email || '').trim().toLowerCase();

/** Compte auquel appartiennent les données actuellement en place ('' = aucun). */
export function compteActif() {
  try { return localStorage.getItem(COMPTE_ACTIF_KEY) || ''; } catch { return ''; }
}

function _vider() {
  [...CLES_COMPTE, ...CLES_CACHE].forEach(k => localStorage.removeItem(k));
}

/** Range les données en place sous l'email de leur compte, puis libère les clés.
 *  Si le rangement échoue (stockage plein), l'exception remonte AVANT tout effacement. */
function _ranger(email) {
  const sac = {};
  CLES_COMPTE.forEach(k => {
    const v = localStorage.getItem(k);
    if (v != null) sac[k] = v;
  });
  CLES_CACHE.forEach(k => localStorage.removeItem(k));   // fait de la place
  if (Object.keys(sac).length) localStorage.setItem(COMPTE_PREFIX + email, JSON.stringify(sac));
  _vider();
}

function _restituer(email) {
  let sac = null;
  try { sac = JSON.parse(localStorage.getItem(COMPTE_PREFIX + email) || 'null'); } catch { sac = null; }
  if (!sac) return false;
  const brouillon = localStorage.getItem(DRAFT_KEY);     // saisie commencée avant la connexion
  _vider();
  localStorage.removeItem(COMPTE_PREFIX + email);        // libère la place avant de réécrire
  CLES_COMPTE.forEach(k => { if (sac[k] != null) localStorage.setItem(k, sac[k]); });
  if (brouillon != null) localStorage.setItem(DRAFT_KEY, brouillon);
  return true;
}

/**
 * Met en place les données du compte qui se connecte.
 * Aucun compte actif et rien de rangé (1re connexion, mise à jour de l'app) :
 * les données présentes sont adoptées telles quelles.
 * @returns {boolean} true si les données ont changé de main (page à recharger).
 */
export function activerCompte(email) {
  const nouveau = _norm(email);
  const actuel  = compteActif();
  if (!nouveau || nouveau === actuel) return false;
  if (actuel) _ranger(actuel);
  // Déjà déconnecté : une réponse réseau tardive a pu réécrire un cache de l'ancien compte.
  else if (localStorage.getItem(COMPTE_ACTIF_KEY) != null) CLES_CACHE.forEach(k => localStorage.removeItem(k));
  const restitue = _restituer(nouveau);
  localStorage.setItem(COMPTE_ACTIF_KEY, nouveau);
  return !!actuel || restitue;
}

/** Déconnexion volontaire : range les données du compte, l'appareil redevient neutre. */
export function rangerCompte(email) {
  const e = compteActif() || _norm(email);
  if (!e) return false;
  _ranger(e);
  localStorage.setItem(COMPTE_ACTIF_KEY, '');   // '' = déconnecté ; clé absente = jamais identifié
  return true;
}

/** Suppression du compte : efface ses données, ses pleins en attente et son rangement,
 *  sans toucher à celles des autres comptes de l'appareil. */
export function oublierCompte(email, cleFile) {
  const e = _norm(email);
  _vider();
  localStorage.removeItem(COMPTE_PREFIX + e);
  localStorage.setItem(COMPTE_ACTIF_KEY, '');
  try {
    const file = JSON.parse(localStorage.getItem(cleFile) || '[]');
    localStorage.setItem(cleFile, JSON.stringify(file.filter(p => p.email && _norm(p.email) !== e)));
  } catch { /* file absente ou illisible */ }
}
