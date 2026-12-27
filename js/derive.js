/* ═══════════════════════════════════════════════════════════════════════
   derive.js : W120 · Alerte de consommation anormale (dérive)

   Compare les derniers pleins complets d'un véhicule à sa consommation habituelle,
   carburant par carburant : l'écart normal entre SP98 et E85 ne compte donc pas.
   Mesures « plein à plein » de js/conso.js (pleins partiels compris, mélanges écartés).
   Réglage des seuils : simulé sur un an de pleins avec 6 à 8 % de dispersion et un effet
   de saison ; en dessous de 15 % ou de 5 pleins, les fausses alertes deviennent courantes.
   ═══════════════════════════════════════════════════════════════════════ */
import { CONSO_L100_MIN, CONSO_L100_MAX, consoTotaux } from './conso.js';
import { mesuresConso } from './refmodel.js';
import { FUEL_CONFIG, DERIVE_VU_KEY } from './config.js';
import { estConverti } from './fiche.js';

export const DERIVE_NB_RECENTS = 5;      // pleins complets récents à comparer
export const DERIVE_NB_REF_MIN = 6;      // mesures antérieures nécessaires
export const DERIVE_SEUIL      = 0.15;   // hausse signalée
export const DERIVE_MARGE_FROID = 0.05;  // tolérance en plus, l'hiver, sans hiver de comparaison
const HAUSSE_MIN_PAR_PLEIN = 0.03;       // chaque plein récent doit dépasser l'habitude
const JOUR_MS = 86400000;
const REF_MAX_JOURS = 365;
const SAISON_JOURS = 45;

function _mediane(vals) {
  const s = [...vals].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Novembre à mars : l'hiver de l'alerte (W120) et de la comparaison été / hiver (W121). */
export const estHiver = t => [10, 11, 0, 1, 2].includes(new Date(t).getMonth());

/** Même période de l'année, un an plus tôt (± 45 jours). */
const _memeSaison = (t, fin) => Math.abs(fin - t - 365 * JOUR_MS) <= SAISON_JOURS * JOUR_MS;

/**
 * Dérive d'un véhicule, sur le carburant de sa dernière mesure.
 * Référence : la même saison un an plus tôt si elle compte assez de pleins, sinon les
 * 12 mois précédents. Médiane : une erreur de saisie isolée ne la déplace pas.
 * @param {Array} mesures mesures de consoMesures() d'UN véhicule
 * @returns {null | {veh, carburant, conso, habitude, hausse, nb, dernierT, memeSaison}}
 */
export function computeDerive(mesures) {
  const pures = (mesures || [])
    .filter(m => m.carburant !== 'MIXTE' && m.conso >= CONSO_L100_MIN && m.conso <= CONSO_L100_MAX)
    .sort((a, b) => a.t - b.t);
  if (!pures.length) return null;
  const { veh, carburant, t: dernierT } = pures[pures.length - 1];
  const siennes = pures.filter(m => m.carburant === carburant);
  const recents = siennes.slice(-DERIVE_NB_RECENTS);
  const avant   = siennes.slice(0, -DERIVE_NB_RECENTS);
  if (recents.length < DERIVE_NB_RECENTS) return null;

  const saison = avant.filter(m => _memeSaison(m.t, dernierT));
  const memeSaison = saison.length >= DERIVE_NB_REF_MIN;
  const ref = memeSaison ? saison : avant.filter(m => recents[0].t - m.t <= REF_MAX_JOURS * JOUR_MS);
  if (ref.length < DERIVE_NB_REF_MIN) return null;

  const habitude = _mediane(ref.map(m => m.conso));
  const conso    = consoTotaux(recents).conso;
  const hausse   = conso / habitude - 1;
  // Le froid augmente la conso : sans hiver de comparaison, on demande un écart plus net.
  const compareHiver = memeSaison || ref.filter(m => estHiver(m.t)).length * 2 >= ref.length;
  const seuil = DERIVE_SEUIL + (estHiver(dernierT) && !compareHiver ? DERIVE_MARGE_FROID : 0);
  if (hausse < seuil) return null;
  if (recents.some(m => m.conso < habitude * (1 + HAUSSE_MIN_PAR_PLEIN))) return null;
  return { veh, carburant, conso, habitude, hausse, nb: recents.length, dernierT, memeSaison };
}

/* ─── « J'ai vérifié » : masque l'alerte jusqu'à DERIVE_NB_RECENTS nouveaux pleins ───
   Propre à l'appareil : { "véhicule|carburant": instant de la dernière mesure vue }. */
function _lireVus() {
  try { return JSON.parse(localStorage.getItem(DERIVE_VU_KEY) || '{}') || {}; } catch { return {}; }
}

export function masquerDerive(cle, dernierT) {
  const vus = _lireVus();
  vus[cle] = Number(dernierT);
  try { localStorage.setItem(DERIVE_VU_KEY, JSON.stringify(vus)); } catch { /* quota */ }
}

export function reafficherDerive(cle) {
  const vus = _lireVus();
  delete vus[cle];
  try { localStorage.setItem(DERIVE_VU_KEY, JSON.stringify(vus)); } catch { /* quota */ }
}

/**
 * Dérives en cours, une par véhicule au plus.
 * @param {Array}  records tous les pleins
 * @param {string} [veh]   véhicule affiché ('' = tous)
 * @returns {Array} dérives complétées de { cle, masquee, restants, converti }
 */
export function derivesEnCours(records, veh = '') {
  const parVeh = new Map();
  mesuresConso(records).forEach(m => {
    if (veh && m.veh !== veh) return;
    if (!parVeh.has(m.veh)) parVeh.set(m.veh, []);
    parVeh.get(m.veh).push(m);
  });
  const vus = _lireVus();
  return [...parVeh.values()].map(mesures => {
    const d = computeDerive(mesures);
    if (!d) return null;
    const cle = d.veh + '|' + d.carburant;
    const vu = Number(vus[cle]) || 0;
    const nouveaux = mesures.filter(m => m.carburant === d.carburant && m.t > vu).length;
    const restants = vu ? Math.max(0, DERIVE_NB_RECENTS - nouveaux) : 0;
    return { ...d, cle, restants, masquee: restants > 0, converti: estConverti(d.veh, records) };
  }).filter(Boolean);
}

const _esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const _l100 = n => n.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function _aVerifier(d) {
  const pistes = ['pression des pneus', 'freins qui frottent', 'filtre à air'];
  if (d.carburant !== 'GAZOLE') pistes.push('bougies');
  if (d.carburant === 'E85' && d.converti) pistes.push('boîtier E85');
  return pistes.join(', ');
}

/** Bloc d'alerte de la carte Stats ('' si aucune dérive). */
export function buildDerives(derives) {
  return (derives || []).map(d => {
    const fuel = (FUEL_CONFIG[d.carburant] && FUEL_CONFIG[d.carburant].short) || d.carburant;
    const nom = _esc(d.veh || 'Véhicule');
    const cle = _esc(d.cle);
    if (d.masquee) {
      const s = d.restants > 1 ? 's' : '';
      return `<div class="derive-masquee">Alerte de consommation masquée (${nom}), encore ${d.restants} plein${s} avant un nouveau contrôle.
        <button type="button" class="derive-btn" data-derive-voir="${cle}">Réafficher</button></div>`;
    }
    const base = d.memeSaison ? 'à la même période l\'an dernier' : 'd\'habitude';
    return `
    <div class="derive-box" role="status">
      <div class="derive-titre">⚠️ Consommation en hausse : ${nom}</div>
      <div><strong>${_l100(d.conso)} L/100 km</strong> (${_esc(fuel)}) sur les ${d.nb} derniers pleins complets, contre ${_l100(d.habitude)} ${base} : <strong>+${Math.round(d.hausse * 100)} %</strong>.</div>
      <div class="derive-detail">À vérifier : ${_aVerifier(d)}.</div>
      <div class="derive-detail">Le froid, l'autoroute ou des trajets plus courts peuvent aussi l'expliquer, comme un plein partiel non coché.</div>
      <button type="button" class="derive-btn" data-derive-vu="${cle}" data-derive-t="${d.dernierT}">J'ai vérifié, masquer</button>
    </div>`;
  }).join('');
}
