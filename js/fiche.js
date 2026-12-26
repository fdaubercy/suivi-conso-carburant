/* ═══════════════════════════════════════════════════════════════════════
   fiche.js — W113 · Fiche d'un véhicule

   Champs : carburant d'origine, réservoir (L), conversion E85 ('' = automatique,
   'oui', 'non') et date de conversion. Ils sont rangés avec les coûts de
   conversion du véhicule (map CONV_BY_VEH_KEY), donc déjà synchronisés entre
   appareils par la clé Parametres « conversion_veh », sans changement côté serveur.
   ═══════════════════════════════════════════════════════════════════════ */
import { FUEL_KEYS } from './config.js';
import { state } from './state.js';
import { CONV_FIELDS, getConvBucket, setConvBucket, getDepensesTotal } from './depenses.js';
import { matchType } from './refmodel.js';

/** Marge sur la contenance : le goulot et la réserve dépassent la valeur constructeur. */
export const RESERVOIR_MARGE = 1.1;

const _vehOf = r => r['Véhicule'] || r['Vehicule'] || '';

const VALIDE = {
  carburant:       v => (FUEL_KEYS.includes(v) ? v : ''),
  reservoir:       v => (Number(v) > 0 && isFinite(Number(v)) ? Number(v) : ''),
  conversion:      v => (v === 'oui' || v === 'non' ? v : ''),
  date_conversion: v => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : ''),
};

/** Fiche normalisée d'un véhicule ('' = non renseigné). */
export function getFiche(veh = state.currentVehiculeNom) {
  const b = getConvBucket(veh);
  return Object.fromEntries(Object.keys(VALIDE).map(k => [k, VALIDE[k](b[k])]));
}

/** Écrit un champ de la fiche ; une valeur vide ou invalide l'efface. */
export function setFicheField(champ, veh, valeur) {
  if (!VALIDE[champ] || !veh) return;
  const b = getConvBucket(veh);
  const v = VALIDE[champ](valeur);
  if (v === '') delete b[champ]; else b[champ] = v;
  setConvBucket(veh, b);
}

/**
 * Le véhicule est-il converti à l'E85 (donc concerné par le coût du kit) ?
 * La fiche décide ; à défaut : un coût saisi pour lui, une dépense E85 ou un plein
 * d'E85 le prouvent. Sans aucun plein ni carburant connu, on le suppose converti
 * (l'app sert d'abord à suivre une conversion).
 */
export function estConverti(veh, records = []) {
  const f = getFiche(veh);
  if (f.conversion) return f.conversion === 'oui';
  if (f.date_conversion) return true;
  if (f.carburant === 'E85') return false;   // flex-fuel d'origine : pas de kit
  const b = getConvBucket(veh);
  if (CONV_FIELDS.some(d => Number(b[d.field]) > 0)) return true;
  if (getDepensesTotal(veh, 'e85') > 0) return true;
  const siens = (records || []).filter(r => _vehOf(r) === (veh || ''));
  if (siens.some(r => matchType(r.Type, 'E85'))) return true;
  return !siens.length && !f.carburant;
}

/** Carburant à proposer à la saisie (null si la fiche ne le dit pas). */
export function carburantUsuel(veh, records = []) {
  const f = getFiche(veh);
  if (f.conversion === 'oui' || f.date_conversion) return 'E85';
  if (!f.carburant) return null;
  return estConverti(veh, records) ? 'E85' : f.carburant;
}

/** Message si les litres saisis dépassent le réservoir, sinon ''. */
export function alerteReservoir(litres, veh = state.currentVehiculeNom) {
  const cap = getFiche(veh).reservoir;
  const l = Number(litres);
  if (!cap || !(l > cap * RESERVOIR_MARGE)) return '';
  return `⚠️ ${l.toLocaleString('fr-FR')} L pour un réservoir de ${cap.toLocaleString('fr-FR')} L : vérifiez la saisie.`;
}
