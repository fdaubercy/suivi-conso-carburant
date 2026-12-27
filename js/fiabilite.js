/* ═══════════════════════════════════════════════════════════════════════
   fiabilite.js : W119 · Indice de confiance et fourchette de l'économie E85

   L'économie dépend de deux valeurs incertaines :
     • ratioConso (conso de référence / conso E85), mesuré sur un nombre limité de
       pleins : la dispersion constatée d'un plein à l'autre donne la marge ;
     • le prix de référence, remplacé par le prix moyen quand un plein n'en a pas.
   Avec 2 ou 3 mesures, la dispersion constatée ne veut rien dire : elle est mélangée à
   une dispersion habituelle (CV_BASE, comptée comme CV_BASE_POIDS mesures).
   Les limites de surconso (15 à 40 %, conso.js) bornent la fourchette. Si la mesure
   brute en sort, la fourchette montre à la fois la mesure et la valeur retenue.
   La saison n'est pas prise en compte. Module sans état ni accès au stockage.
   ═══════════════════════════════════════════════════════════════════════ */
import { CONSO_SURCONSO_MIN, CONSO_SURCONSO_MAX, consoTotaux } from './conso.js';

const CV_BASE = 0.08;
const CV_BASE_POIDS = 4;
const Z90 = 1.645;                    // fourchette à 90 %
const MARGE_REF_ESTIMEE = 0.15;       // conso diesel saisie ou par défaut
const PRIX_ECART_DEFAUT = 0.10;       // €/L, dispersion inconnue (un seul prix relevé)
const NB_MIN_FAIBLE = 3;              // moins de mesures : fiabilité faible
const NB_MIN_ELEVEE = 5;              // moins de mesures : jamais « élevée »
const ECART_ELEVEE = 0.10;            // demi-fourchette / économie brute
const ECART_MOYENNE = 0.25;

/** Quantile de Student à 90 % (bilatéral), développement en 1/ddl. */
const _t90 = ddl => Z90 + 1.524 / ddl + 1.420 / (ddl * ddl);

/** Conso d'un carburant : { conso, nb, nEff, sce } (sce : somme des carrés des écarts relatifs). */
export function statConso(mesures, carburant) {
  const liste = (mesures || []).filter(m => m.carburant === carburant);
  const { conso, nb, km } = consoTotaux(liste);
  if (!nb) return { conso: 0, nb: 0, nEff: 0, sce: 0 };
  return {
    conso, nb,
    nEff: km * km / liste.reduce((s, m) => s + m.km * m.km, 0),
    sce: liste.reduce((s, m) => s + (m.conso / conso - 1) ** 2, 0),
  };
}

/** Marge relative à 90 % d'une conso, ou d'un rapport de deux consos. */
export function margeConso(stats) {
  const ddl = CV_BASE_POIDS + stats.reduce((s, x) => s + x.nb - 1, 0);
  const cv2 = (CV_BASE_POIDS * CV_BASE ** 2 + stats.reduce((s, x) => s + x.sce, 0)) / ddl;
  return _t90(ddl) * Math.sqrt(cv2 * stats.reduce((s, x) => s + 1 / x.nEff, 0));
}

/** Fourchette de la surconso face à une essence, et état de la mesure. */
function _surconso(e85, ref, retenue) {
  if (!(e85.conso > ref.conso && ref.conso > 0)) {
    return { etat: e85.nb && ref.nb ? 'incoherente' : 'estimee',
             min: Math.min(CONSO_SURCONSO_MIN, retenue), max: Math.max(CONSO_SURCONSO_MAX, retenue) };
  }
  const brute = e85.conso / ref.conso - 1;
  const m = margeConso([e85, ref]);
  const min = (1 + brute) * Math.exp(-m) - 1;
  const max = (1 + brute) * Math.exp(m) - 1;
  if (brute < CONSO_SURCONSO_MIN || brute > CONSO_SURCONSO_MAX) {
    return { etat: retenue < min || retenue > max ? 'horsLimites' : 'limite', brute,
             min: Math.min(min, retenue), max: Math.max(max, retenue) };
  }
  return { etat: 'mesuree', min: Math.max(CONSO_SURCONSO_MIN, min), max: Math.min(CONSO_SURCONSO_MAX, max) };
}

/** Fourchette de la surconso face au gazole, roulé sur un autre véhicule. */
function _surconsoDiesel(e85, ref, retenue) {
  const m = ref.nb ? margeConso([e85, ref]) : Math.hypot(margeConso([e85]), MARGE_REF_ESTIMEE);
  return { etat: ref.nb ? 'mesuree' : 'estimee',
           min: (1 + retenue) * Math.exp(-m) - 1, max: (1 + retenue) * Math.exp(m) - 1 };
}

/**
 * @param {object} p
 * @param {Array}  p.mesures      mesures de consoMesures() du véhicule
 * @param {Array}  [p.mesuresDiesel] celles du véhicule diesel de référence
 * @param {boolean} p.isDiesel
 * @param {number} p.surconso     surconso retenue par l'app, face à la référence
 * @param {number} p.coutE85      € payés en E85
 * @param {number} p.coutRef      € équivalents au carburant de référence
 * @param {{litres:number, prixRef:number}[]} p.pleins pleins E85 (prixRef 0 = inconnu)
 * @param {number} p.conversion   coût total de conversion
 * @param {number} [p.nbVehicules]
 * @returns {null | {niveau:'faible'|'moyenne'|'elevee', raison:string, brute:null|{min,max},
 *   nette:null|{min,max}, surconso:object|null, conso:object|null, nbRef:number, nbE85:number,
 *   nbPleins:number, sansPrix:number, isDiesel:boolean}}
 *   raison : '' | 'vehicules' | 'prix' | 'conso' (fourchette non calculable).
 */
export function computeFiabilite({ mesures, mesuresDiesel = [], isDiesel, surconso, coutE85, coutRef,
                                   pleins, conversion = 0, nbVehicules = 1 }) {
  if (!pleins?.length) return null;
  const e85 = statConso(mesures, 'E85');
  const ref = isDiesel ? statConso(mesuresDiesel, 'GAZOLE') : statConso(mesures, 'SP98');
  const connus = pleins.map(p => p.prixRef).filter(p => p > 0);
  const base = { niveau: 'faible', brute: null, nette: null, surconso: null, conso: null, isDiesel,
                 nbRef: ref.nb, nbE85: e85.nb, nbPleins: pleins.length, sansPrix: pleins.length - connus.length };
  if (nbVehicules > 1) return { ...base, raison: 'vehicules' };
  if (!connus.length)  return { ...base, raison: 'prix' };
  if (isDiesel && !e85.nb) return { ...base, raison: 'conso' };

  const s = { ...(isDiesel ? _surconsoDiesel : _surconso)(e85, ref, surconso), valeur: surconso };
  const econ = coutRef - coutE85;
  const econA = x => coutRef * (1 + surconso) / (1 + x) - coutE85;

  // Prix manquants : l'écart au prix moyen peut aller dans le même sens pour tous.
  const moyen = connus.reduce((a, p) => a + p, 0) / connus.length;
  const ecartPrix = connus.length > 1
    ? Math.sqrt(connus.reduce((a, p) => a + (p - moyen) ** 2, 0) / (connus.length - 1)) : PRIX_ECART_DEFAUT;
  const litresSansPrix = pleins.reduce((a, p) => a + (p.prixRef > 0 ? 0 : p.litres), 0);
  const margePrix = Z90 * ecartPrix * litresSansPrix / (1 + surconso);

  const min = econ - Math.hypot(econ - econA(s.max), margePrix);
  const max = econ + Math.hypot(econA(s.min) - econ, margePrix);

  const nbMin = Math.min(e85.nb, ref.nb);
  const ecart = econ > 0 ? (max - min) / 2 / econ : Infinity;
  let niveau = 'moyenne';
  if (!['mesuree', 'limite'].includes(s.etat) || nbMin < NB_MIN_FAIBLE || ecart > ECART_MOYENNE) niveau = 'faible';
  else if (s.etat === 'mesuree' && nbMin >= NB_MIN_ELEVEE && ecart <= ECART_ELEVEE) niveau = 'elevee';

  const mE = e85.nb ? margeConso([e85]) : 0;
  return {
    ...base, niveau, raison: '', surconso: s,
    brute: { min, max },
    nette: { min: min - conversion, max: max - conversion },
    conso: e85.nb ? { valeur: e85.conso, min: e85.conso * Math.exp(-mE), max: e85.conso * Math.exp(mE) } : null,
  };
}

const _eur  = n => (Math.round(n) || 0).toLocaleString('fr-FR') + '\u00a0€';
const _pct  = n => Math.round(n * 100) || 0;
const _l100 = n => n.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const _nb   = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;

const NIVEAUX = {
  faible:  { nom: 'faible',  points: '●○○' },
  moyenne: { nom: 'moyenne', points: '●●○' },
  elevee:  { nom: 'élevée',  points: '●●●' },
};

function _ligneSurconso(f) {
  const s = f.surconso;
  const carb = f.isDiesel ? 'gazole' : 'SP98';
  const val = `Surconsommation E85 : <strong>${_pct(s.valeur)} %</strong> (entre ${_pct(s.min)} et ${_pct(s.max)} %)`;
  const mes = `${_nb(f.nbRef, 'mesure')} ${carb} et ${f.nbE85} E85`;
  const min = _pct(CONSO_SURCONSO_MIN), max = _pct(CONSO_SURCONSO_MAX);
  if (s.etat === 'estimee') {
    const manque = f.isDiesel || !f.nbRef ? carb : 'E85';
    return `${val}, estimée faute de mesure ${manque}.`;
  }
  if (s.etat === 'incoherente') return `${val}, estimée : la consommation mesurée à l'E85 ne dépasse pas celle au SP98 (${mes}).`;
  if (s.etat !== 'mesuree') return `${val}. Les pleins donnent ${_pct(s.brute)} % (${mes}), hors des limites plausibles de ${min} à ${max} %.`;
  return `${val}, sur ${mes}.`;
}

function _conseil(f) {
  if (f.niveau === 'elevee') return '';
  const s = f.surconso;
  if (s.etat === 'incoherente' || s.etat === 'horsLimites') {
    return 'À vérifier dans l\'historique : un plein partiel non coché ou un kilométrage erroné.';
  }
  if (f.isDiesel && !f.nbRef) return 'Pour une vraie mesure, choisissez un véhicule diesel de référence dans Réglages.';
  if (f.nbRef < NB_MIN_ELEVEE && !f.isDiesel) {
    return 'D\'autres pleins complets au SP98, compteur relevé, réduiraient cette fourchette.';
  }
  if (f.nbE85 < NB_MIN_ELEVEE) return 'La fourchette se réduira avec vos prochains pleins complets à l\'E85.';
  return '';
}

/** Bloc « Fiabilité » sous l'économie nette ('' si rien à évaluer). */
export function buildFiabilite(f, refShort, ouvert = false) {
  if (!f) return '';
  const n = NIVEAUX[f.niveau];
  const titre = `<span class="fiab-points" aria-hidden="true">${n.points}</span> <strong>Fiabilité ${n.nom}</strong>`;
  if (f.raison) {
    const pourquoi = {
      vehicules: 'choisissez un véhicule pour obtenir une fourchette.',
      prix: `aucun prix ${refShort} n'est enregistré sur vos pleins E85, l'économie affichée n'a pas de sens.`,
      conso: 'pas encore assez de pleins E85 complets pour mesurer la consommation.',
    }[f.raison];
    return `<div class="fiab ${f.niveau}"><div class="fiab-tete">${titre}<span>${pourquoi}</span></div></div>`;
  }
  const lignes = [
    `Économie brute : entre ${_eur(f.brute.min)} et ${_eur(f.brute.max)}.`,
    _ligneSurconso(f),
    f.conso ? `Consommation E85 : <strong>${_l100(f.conso.valeur)} L/100 km</strong> (entre ${_l100(f.conso.min)} et ${_l100(f.conso.max)}).` : '',
    f.sansPrix
      ? `Prix ${refShort} manquant sur ${_nb(f.sansPrix, 'plein')} E85 sur ${f.nbPleins}, remplacé par le prix moyen.`
      : `Prix ${refShort} connu pour tous les pleins E85.`,
    f.nette.min < 0 && f.nette.max > 0 ? 'La fourchette passe par zéro : la conversion est peut-être déjà amortie, peut-être pas encore.' : '',
  ].filter(Boolean);
  const conseil = _conseil(f);
  return `
    <details class="fiab ${f.niveau}"${ouvert ? ' open' : ''}>
      <summary class="fiab-tete">${titre}<span>économie nette entre <b>${_eur(f.nette.min)}</b> et <b>${_eur(f.nette.max)}</b></span></summary>
      <ul>${lignes.map(l => `<li>${l}</li>`).join('')}</ul>
      ${conseil ? `<p>${conseil}</p>` : ''}
      <p class="fiab-note">Fourchettes à 90 %, d'après l'écart d'un plein à l'autre. L'effet de la saison n'est pas compté.</p>
    </details>`;
}
