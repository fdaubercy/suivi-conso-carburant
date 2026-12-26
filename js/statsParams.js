/* ─── W87 — Paramètres & helpers partagés des stats (feuille du graphe de deps) ───
   Réglages localStorage (kit, coûts, budget, objectif CO₂, carburant de référence),
   modèle de comparaison (essence/diesel) et petits utilitaires. Ce module ne dépend
   que de config/refmodel/historique : il est importé aussi bien par le cœur (stats.js,
   computeStats) que par les rendus (statsCharts.js), sans créer de cycle. */
import { FUEL_CONFIG, DEFAULT_SURCONSO,
         BUDGET_KEY, CO2_OBJECTIF_KEY, DEFAULT_CO2_OBJECTIF,
         SURCONSO_KEY, SURCONSO_MIN, SURCONSO_MAX,
         ECART_REF_KEY, DEFAULT_ECART_REF,
         CARBURANT_REF_KEY, DEFAULT_CARBURANT_REF,
         CONSO_DIESEL_REF_KEY, VEHICULE_DIESEL_REF_KEY } from './config.js';
import { computeConsoMoy, buildRefModel, mesuresConso } from './refmodel.js';
import { consoSurconso } from './conso.js';
import { getAllRecords } from './historique.js';
import { getConvField, getDepensesTotal } from './depenses.js';
import { estConverti } from './fiche.js';
import { state } from './state.js';

/* ─── Constantes partagées ─── */
export const MONTHS_WINDOW = 6;
export const SPARK_KEY = 'suivi_e85_spark_fuels';

/* ─── W34 — Couleurs des courbes par carburant ─── */
export const SPARK_COLORS = {
  E85:    '#1D9E75',
  SP98:   '#2E75B6',
  SP95:   '#60a5fa',
  E10:    '#10b981',
  GAZOLE: '#94a3b8',
  GPLC:   '#f59e0b',
};

/* ─── Colonnes GS pour les prix station ─── */
export const FUEL_PRICE_COL = {
  E85:    'E85 station (€/L)',
  SP98:   'SP98 station (€/L)',
  SP95:   'SP95 station (€/L)',
  E10:    'E10 station (€/L)',
  GAZOLE: 'Gazole station (€/L)',
  GPLC:   'GPLc station (€/L)',
};

export const MOIS_FR_LONG = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
                             'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];

/** Matche un Type GS (label complet "SuperEthanol E85") avec une cle FUEL_CONFIG (E85). */
export function matchType(rType, fuelKey) {
  if (!rType || !fuelKey) return false;
  const t = String(rType).toLowerCase();
  const cfg = FUEL_CONFIG[fuelKey];
  if (!cfg) return false;
  return t === cfg.label.toLowerCase()
      || t.includes(cfg.short.toLowerCase())
      || (fuelKey === 'E85' && t.includes('ethanol'));
}

/* ─── Prix du boîtier (kit) de conversion — par véhicule (repli global) ─── */
export function getKitPrix(veh = state.currentVehiculeNom) {
  return getConvField('kit_prix', veh);
}

/* ─── W91 — Coût TOTAL de conversion pour un véhicule (= COUT_TOTAL Excel) ───
   boîtier + pose + carte grise + assurance − aide + Σ dépenses E85 du véhicule
   (borné ≥ 0 ; W114 : l'entretien courant n'en fait pas partie). Postes fixes par
   véhicule avec repli global. W113 : 0 pour un véhicule non converti ; sans véhicule
   choisi, somme des véhicules présents dans les pleins. */
export function getCoutTotalConversion(veh = state.currentVehiculeNom, records = getAllRecords()) {
  if (!veh) {
    const noms = [...new Set(records.map(r => r['Véhicule'] || r['Vehicule'] || ''))];
    if (noms.some(Boolean)) return noms.reduce((s, n) => s + _coutConversion(n, records), 0);
  }
  return _coutConversion(veh, records);
}

function _coutConversion(veh, records) {
  if (!estConverti(veh, records)) return 0;
  const total = getConvField('kit_prix', veh)
    + getConvField('cout_pose', veh)
    + getConvField('cout_carte_grise', veh)
    + getConvField('surcout_assurance', veh)
    - getConvField('aide_deduite', veh)
    + getDepensesTotal(veh, 'e85');
  return Math.max(0, total);
}

/* ─── X67 — Écart €/L retranché au prix SP98 pour la référence (≥ 0, défaut 0) ─── */
export function getEcartRef() {
  const n = Number(localStorage.getItem(ECART_REF_KEY));
  return isFinite(n) && n >= 0 ? n : DEFAULT_ECART_REF;
}

/* ─── Carburant de référence courant (SP98 par défaut) ─── */
export function getCarburantRef() {
  return localStorage.getItem(CARBURANT_REF_KEY) || DEFAULT_CARBURANT_REF;
}
/** Libellé court d'un carburant (ex. 'GAZOLE' → 'Gazole', repli sur la clé). */
export function refShortOf(refKey) {
  return (FUEL_CONFIG[refKey] && FUEL_CONFIG[refKey].short) || refKey;
}

/* ─── Modèle de référence pour la comparaison (essence ou diesel) ───
   Lit les réglages localStorage puis délègue au module pur refmodel.js.
   La conso diesel est mesurée sur TOUT l'historique (le véhicule diesel de
   référence est distinct du véhicule E85 courant). */
export function getRefModelForStats(byVeh, surconso) {
  return buildRefModel({
    refKey:   getCarburantRef(),
    consoE85: computeConsoMoy(byVeh, 'E85'),
    surconso,
    ecartRef: getEcartRef(),
    allRecords: getAllRecords(),
    vehiculeDieselRef:   localStorage.getItem(VEHICULE_DIESEL_REF_KEY) || '',
    consoDieselManuelle: Number(localStorage.getItem(CONSO_DIESEL_REF_KEY)) || 0,
  });
}
/** Colonne « prix station » du carburant de référence, par plein E85. */
export function refPriceCol(isDiesel) {
  return isDiesel ? 'Gazole station (€/L)' : 'SP98 station (€/L)';
}
/* ─── W93 — Économie par plein E85 vs carburant de référence (historique) ───
   Même modèle que computeStats (économie brute à parité de coût/km), appliqué
   plein par plein et PAR VÉHICULE (surconso, conso E85 et prix réf. moyen propres
   au véhicule) : Σ des économies d'un véhicule = économie brute des stats.
   Un plein sans prix de référence exploitable (ni station, ni moyenne) est ignoré.
   Renvoie Map(record → { eco, ref }) keyée par IDENTITÉ d'objet. */
export function computeEcoByFill(records) {
  const map = new Map();
  const byVeh = {};
  (records || []).forEach(r => {
    const v = r['Véhicule'] || r['Vehicule'] || '';
    (byVeh[v] || (byVeh[v] = [])).push(r);
  });
  const ref = refShortOf(getCarburantRef());
  Object.values(byVeh).forEach(list => {
    const e85 = list.filter(r =>
      matchType(r.Type, 'E85') && Number(r['Prix €/L']) > 0 && Number(r['Nb. Litres']) > 0
    );
    if (!e85.length) return;
    const rm = getRefModelForStats(list, computeSurconso(list));
    if (!(rm.ratioConso > 0)) return;
    const col = refPriceCol(rm.isDiesel);
    const connus = e85.map(r => Number(r[col]) || 0).filter(p => p > 0);
    const refMoyen = connus.length ? connus.reduce((s, p) => s + p, 0) / connus.length : 0;
    // Surconso du plein vs réf. : conso du plein / conso réf. équivalente − 1, la conso
    // réf. valant conso E85 moyenne × ratioConso. Un plein partiel n'a pas de conso ; les
    // mesures où un autre carburant a brûlé sont écartées.
    const consoE85 = new Map(mesuresConso(list)
      .filter(m => m.carburant === 'E85').map(m => [m.ref, m.conso]));
    const moyE85 = computeConsoMoy(list, 'E85');
    const surcMoy = surconsoVsRef(rm.ratioConso);
    e85.forEach(r => {
      const refPrix = rm.refPriceFromFill(r, refMoyen);
      if (!(refPrix > 0)) return;
      const lit = Number(r['Nb. Litres']);
      const e = { eco: lit * rm.ratioConso * refPrix - lit * Number(r['Prix €/L']), ref };
      if (consoE85.has(r) && moyE85 > 0) {
        e.surc = consoE85.get(r) / (moyE85 * rm.ratioConso) - 1;
        e.surcMoy = surcMoy;
      }
      map.set(r, e);
    });
  });
  return map;
}

/** Surconso E85 exprimée vs le carburant de référence (pour l'affichage). */
export function surconsoVsRef(ratioConso) {
  return ratioConso > 0 ? (1 / ratioConso - 1) : 0;
}

/* ─── X70 — Borne de plausibilité de la surconso E85 (= clamp Excel J8) ─── */
export function clampSurconso(s) {
  return Math.min(SURCONSO_MAX, Math.max(SURCONSO_MIN, s));
}

/* ─── W39 — Objectif de budget carburant mensuel (€, localStorage) ───
   0 / vide / invalide = budget désactivé (aucune barre affichée). */
export function getBudgetMensuel() {
  const n = Number(localStorage.getItem(BUDGET_KEY));
  return isFinite(n) && n > 0 ? n : 0;
}

/* ─── W51 — Objectif CO₂ annuel évité (kg, localStorage) ───
   Vide / invalide = valeur par défaut DEFAULT_CO2_OBJECTIF. */
export function getObjectifCo2() {
  const raw = localStorage.getItem(CO2_OBJECTIF_KEY);
  const n = Number(raw);
  return raw != null && raw !== '' && isFinite(n) && n > 0 ? n : DEFAULT_CO2_OBJECTIF;
}

/* ─── P1 — Surconso de repli (partagée avec Excel via l'onglet Parametres) ───
   Quand l'app ne peut PAS calculer la surconso dynamiquement (pas de pleins
   S98), elle utilise la valeur saisie côté Excel (cellule J7) si elle a été
   synchronisée, sinon DEFAULT_SURCONSO. */
export function getSurconsoFallback() {
  const raw = localStorage.getItem(SURCONSO_KEY);
  const n = Number(raw);
  return raw != null && raw !== '' && isFinite(n) && n > 0 ? n : DEFAULT_SURCONSO;
}

/** Clé 'YYYY-MM' du mois courant. */
export function currentMonthKey() {
  const t = new Date();
  return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0');
}

/** Clé 'YYYY-MM' d'un enregistrement (null si date invalide). */
export function monthKeyOf(r) {
  const d = new Date(String(r.Date || r.Horodatage || '').replace(' ', 'T'));
  if (isNaN(d)) return null;
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}
/** Libellé long d'une clé 'YYYY-MM' (ex. 'Août 2026'). */
export function monthLabelOf(key) {
  const [y, m] = key.split('-').map(Number);
  return MOIS_FR_LONG[m - 1] + ' ' + y;
}

/* ─── Surconsommation E85 dynamique (cellule J8 Excel) ───
   conso E85 / conso SP98 − 1, bornée [0,15 ; 0,40] (X70). Repli : valeur
   synchronisée depuis Excel, sinon DEFAULT_SURCONSO. */
export function computeSurconso(records) {
  return consoSurconso(mesuresConso(records)) || getSurconsoFallback();
}
