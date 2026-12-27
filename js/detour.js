/* ═══════════════════════════════════════════════════════════════════════
   detour.js : W118 · Détour rentable ou non

   Compare chaque station à la plus proche qui vend le même carburant :
     net = litres du plein × (prix de la plus proche − prix de la station)
           − carburant brûlé par les km en plus (aller-retour).
   La conso vient des mesures « plein à plein » (conso.js). Les distances connues sont
   à vol d'oiseau : ROUTE_FACTEUR les ramène à un ordre de grandeur routier.
   Usure et temps passé ne sont pas comptés.
   ═══════════════════════════════════════════════════════════════════════ */
import { state } from './state.js';
import { FUEL_CONFIG } from './config.js';
import { escHtml } from './utils.js';
import { getAllRecords } from './historique.js';
import { computeConsoMoy } from './refmodel.js';
import { computeSurconso, matchType } from './statsParams.js';
import { consoEstPartiel } from './conso.js';

/** Route ÷ vol d'oiseau, moyenne usuelle. */
export const ROUTE_FACTEUR = 1.3;
/** Écart net (€) sous lequel un détour ne change rien. */
export const DETOUR_MARGE = 0.5;
const NB_PLEINS = 10;   // pleins récents pris pour le volume habituel

const _nb = v => { const n = Number(v); return isFinite(n) && n > 0 ? n : 0; };

/**
 * @param {{prix:number, dist:number, prixRef:number, distRef:number, litres:number, conso:number}} p
 *   distances en mètres à vol d'oiseau, conso en L/100 km
 * @returns {{gain:number, trajet:number, net:number, km:number, etat:'ok'|'warn'|'err'}}
 */
export function computeDetour({ prix, dist, prixRef, distRef, litres, conso }) {
  const km     = 2 * ROUTE_FACTEUR * Math.max(0, dist - distRef) / 1000;
  const gain   = litres * (prixRef - prix);
  const trajet = km * conso / 100 * prix;
  const net    = gain - trajet;
  const etat   = net >= DETOUR_MARGE ? 'ok' : (net > -DETOUR_MARGE ? 'warn' : 'err');
  return { gain, trajet, net, km, etat };
}

/** Volume habituel : médiane des derniers pleins complets, avec ce carburant si possible. */
export function litresHabituels(records, fuel) {
  const pleins = (records || [])
    .filter(r => _nb(r['Nb. Litres']) && !consoEstPartiel(r['Plein partiel']))
    .sort((a, b) => String(b.Date || b.Horodatage || '').localeCompare(String(a.Date || a.Horodatage || '')));
  const memes = pleins.filter(r => matchType(r.Type, fuel));
  const l = (memes.length ? memes : pleins).slice(0, NB_PLEINS)
    .map(r => _nb(r['Nb. Litres'])).sort((a, b) => a - b);
  if (!l.length) return 0;
  const m = Math.floor(l.length / 2);
  return l.length % 2 ? l[m] : (l[m - 1] + l[m]) / 2;
}

/** Conso (L/100 km) avec ce carburant ; E85 et SP98 se déduisent l'un de l'autre. */
export function consoPour(records, fuel) {
  const mesuree = computeConsoMoy(records, fuel);
  if (mesuree > 0) return { conso: mesuree, mesuree: true };
  const autre = { E85: 'SP98', SP98: 'E85' }[fuel];
  const base  = autre ? computeConsoMoy(records, autre) : 0;
  if (!(base > 0)) return { conso: 0, mesuree: false };
  const ratio = 1 + computeSurconso(records);
  return { conso: fuel === 'E85' ? base * ratio : base / ratio, mesuree: false };
}

/**
 * Verdict pour une liste de stations { name, dist, prices }.
 * @returns {{etat:'calcule', ref, best, par:Map, litres, conso, mesuree}
 *          | {etat:'vehicule'|'pleins'|'rien'}}
 *   best : station au meilleur gain net, null si aucun détour n'est rentable ;
 *   par  : station → résultat de computeDetour (sans la plus proche).
 */
export function analyserDetours(stations, fuel) {
  const liste = (stations || []).filter(s => _nb(s.prices?.[fuel]) && s.dist != null);
  if (liste.length < 2) return { etat: 'rien' };
  const veh = state.currentVehiculeNom;
  if (!veh) return { etat: 'vehicule' };
  const tous = getAllRecords();
  if (!tous.length) return { etat: 'rien' };   // historique pas encore chargé
  const siens = tous.filter(r => (r['Véhicule'] || r['Vehicule'] || '') === veh);
  const { conso, mesuree } = consoPour(siens, fuel);
  const litres = litresHabituels(siens, fuel);
  if (!(conso > 0) || !(litres > 0)) {
    // Un carburant que le véhicule n'a jamais reçu n'appelle aucun message.
    return { etat: !siens.length || siens.some(r => matchType(r.Type, fuel)) ? 'pleins' : 'rien' };
  }

  const prix = s => _nb(s.prices[fuel]);
  const ref = liste.reduce((a, b) => (b.dist < a.dist || (b.dist === a.dist && prix(b) < prix(a)) ? b : a));
  const par = new Map();
  let best = null;
  liste.forEach(s => {
    if (s === ref) return;
    const d = computeDetour({ prix: prix(s), dist: s.dist, prixRef: prix(ref), distRef: ref.dist, litres, conso });
    par.set(s, d);
    if (d.etat === 'ok' && (!best || d.net > par.get(best).net)) best = s;
  });
  return { etat: 'calcule', ref, best, par, litres, conso, mesuree };
}

const _fmt = (n, d) => n.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });
const _eur = n => _fmt(Math.abs(n), 2) + '\u00a0€';
const _signe = n => (n < 0 ? '−' : '+') + _eur(n);

/** Étiquette d'une station dans une liste ('' sans calcul). */
export function etiquetteDetour(a, s) {
  if (a.etat !== 'calcule') return '';
  if (s === a.ref) return '<span class="detour-tag">la plus proche</span>';
  const d = a.par.get(s);
  return d ? `<span class="detour-tag ${d.etat}">${_signe(d.net)} net</span>` : '';
}

/** Bandeau de synthèse ('' s'il n'y a rien à dire). */
export function buildDetour(a, fuel) {
  const bloc = (cls, html) => `<div class="detour ${cls}">${html}</div>`;
  const nom = FUEL_CONFIG[fuel]?.short || fuel;
  if (a.etat === 'vehicule') return bloc('info', '<span>Choisir un véhicule pour savoir si un détour est rentable.</span>');
  if (a.etat === 'pleins')   return bloc('info', `<span>Détour rentable ou non : il faut au moins deux pleins complets en ${nom} avec le kilométrage.</span>`);
  if (a.etat !== 'calcule') return '';

  const base = `<small>Plein habituel de ${_fmt(a.litres, 0)} L, ${_fmt(a.conso, 1)} L/100 km ${a.mesuree ? 'mesurés' : 'estimés'}. `
    + 'Aller-retour depuis la position, distances estimées, carburant seul.</small>';
  const ref = escHtml(a.ref.name);
  if (!a.best) {
    return bloc('info', `<strong>Aucun détour rentable</strong><span>Autant aller au plus près : ${ref}.</span>${base}`);
  }
  const d = a.par.get(a.best);
  const trajet = d.km >= 0.1
    ? `${_eur(d.gain)} gagnés sur le plein, ${_eur(d.trajet)} de trajet (${_fmt(d.km, 1)} km de plus)`
    : `${_eur(d.gain)} gagnés sur le plein, sans trajet en plus`;
  return bloc('ok', `<strong>Détour rentable : ${escHtml(a.best.name)}</strong>`
    + `<span>${_signe(d.net)} net par rapport à la plus proche (${ref}) : ${trajet}.</span>${base}`);
}
