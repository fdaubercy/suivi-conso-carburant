/* ═══════════════════════════════════════════════════════════════════════
   simulateur.js : W124 · Date de rentabilité selon le prix de l'E85 et les km par an

   Part de l'état actuel (économie déjà faite, frais déjà payés) et projette :
     économie par km = part des km à l'E85 × conso E85 × (prix réf. × ratioConso − prix E85)
     conversion      : reste ÷ (économie par km × km par an)
     tous les frais  : reste ÷ (économie par an − dépenses courantes par an)
   Les règles de frais sont celles de couverture.js (W115). Les calculs sont purs ;
   seuls les réglages en cours de l'utilisateur sont gardés, le temps de la visite.
   ═══════════════════════════════════════════════════════════════════════ */

const JOUR_MS = 86400000;
const AN_JOURS = 365.25;
const HORIZON_ANS = 30;        // au-delà, une date n'a plus de sens
const RECUL_MIN_JOURS = 60;    // en deçà, pas de rythme kilométrique fiable
const KM_AN_DEFAUT = 10000;
const PAS_KM = 100;
const PAS_PRIX = 0.01;

const _temps = r => new Date(String(r.Date || r.Horodatage || '').slice(0, 10) + 'T12:00:00').getTime();

/** Km par an sur les 12 mois qui précèdent le dernier relevé (une année pleine gomme les
 *  saisons), sinon sur tout l'historique ; null sans 60 jours de recul. */
export function kmParAn(records) {
  const pts = (records || [])
    .map(r => ({ t: _temps(r), km: Number(r['Km compteur']) || 0 }))
    .filter(p => p.km > 0 && !isNaN(p.t))
    .sort((a, b) => a.t - b.t || a.km - b.km);
  if (!pts.length) return null;
  const fin = pts[pts.length - 1];
  // Dernier relevé d'il y a un an ou plus ; à défaut, le tout premier.
  const debut = pts.filter(p => fin.t - p.t >= 365 * JOUR_MS).pop() || pts[0];
  const jours = (fin.t - debut.t) / JOUR_MS;
  if (jours < RECUL_MIN_JOURS || !(fin.km > debut.km)) return null;
  return (fin.km - debut.km) / jours * AN_JOURS;
}

/** Part des km roulés à l'E85 depuis le premier plein E85, estimée d'après les litres. */
export function partE85(records, estE85, surconso) {
  const debut = Math.min(...records.filter(estE85).map(_temps).filter(t => !isNaN(t)));
  let e85 = 0, autre = 0;
  records.forEach(r => {
    const litres = Number(r['Nb. Litres']) || 0;
    if (!(_temps(r) >= debut)) return;
    if (estE85(r)) e85 += litres / (1 + surconso);
    else autre += litres;
  });
  return e85 > 0 ? e85 / (e85 + autre) : 1;
}

/** Date du plein E85 où l'économie cumulée a remboursé la conversion, ou null. */
export function dateAmortissement(pleins, ecoOf, cout) {
  let cumul = 0;
  const tries = pleins.map(r => ({ r, t: _temps(r) })).filter(x => !isNaN(x.t)).sort((a, b) => a.t - b.t);
  for (const { r, t } of tries) {
    cumul += Number(ecoOf(r)) || 0;
    if (cumul >= cout) return new Date(t);
  }
  return null;
}

/**
 * @param {{econ:number, conversion:number, frais:number, courantAn:number, conso:number,
 *          ratioConso:number, prixRef:number, part:number, maintenant?:Date}} base
 * @param {{prix:number, km:number}} choix
 * @returns {{ecoAn:number, soldeAn:number, solde:number, couvert:boolean,
 *            dateConversion:Date|null, dateFrais:Date|null, kmMin:number|null, prixMax:number|null}}
 *   dateConversion, dateFrais : null si déjà fait, jamais, ou au-delà de 30 ans ;
 *   dateFrais, frais déjà couverts : date où l'avance serait épuisée ;
 *   kmMin, prixMax : seuils à partir desquels l'économie dépasse les dépenses courantes.
 */
export function simuler(base, { prix, km }) {
  const { econ, conversion, frais, courantAn, conso, ratioConso, prixRef, part,
          maintenant = new Date() } = base;
  const dans = ans => (ans >= 0 && ans <= HORIZON_ANS
    ? new Date(maintenant.getTime() + ans * AN_JOURS * JOUR_MS) : null);
  const litresKm = part * conso / 100;
  const ecoKm   = litresKm * (prixRef * ratioConso - prix);
  const ecoAn   = ecoKm * km;
  const soldeAn = ecoAn - courantAn;
  const solde   = econ - frais;
  const couvert = solde >= 0;
  const prixMax = prixRef * ratioConso - courantAn / (litresKm * km);
  return {
    ecoAn, soldeAn, solde, couvert,
    dateConversion: econ < conversion && ecoAn > 0 ? dans((conversion - econ) / ecoAn) : null,
    dateFrais: couvert === (soldeAn < 0) && soldeAn !== 0 ? dans(-solde / soldeAn) : null,
    kmMin: ecoKm > 0 ? courantAn / ecoKm : null,
    prixMax: prixMax > 0 ? prixMax : null,
  };
}

/* ─── Affichage ─── */
const _eur  = n => Math.round(n).toLocaleString('fr-FR') + ' €';
const _prix = n => n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €/L';
const _km   = n => Math.round(n).toLocaleString('fr-FR') + ' km';
const _mois = d => d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
const _arrondi = (n, pas) => Math.round(Math.round(n / pas) * pas * 100) / 100;

function _ecart(date, dateActuelle) {
  if (!date || !dateActuelle) return '';
  const mois = Math.round((date - dateActuelle) / (JOUR_MS * AN_JOURS / 12));
  if (!mois) return '';
  const n = Math.abs(mois);
  const duree = n < 24 ? `${n} mois` : `${(n / 12).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} ans`;
  return ` (${duree} plus ${mois < 0 ? 'tôt' : 'tard'} qu'avec vos valeurs actuelles)`;
}

function _ligneConversion(b, s, actuel) {
  if (!(b.conversion > 0)) return '';
  let texte;
  if (b.econ >= b.conversion) {
    texte = b.amortieLe
      ? `déjà amortie, depuis le <strong>${b.amortieLe.toLocaleDateString('fr-FR')}</strong>`
      : '<strong>déjà amortie</strong>';
  } else if (s.dateConversion) {
    texte = `amortie vers <strong>${_mois(s.dateConversion)}</strong>${_ecart(s.dateConversion, actuel.dateConversion)}`;
  } else {
    texte = s.ecoAn > 0 ? `<strong>pas avant ${HORIZON_ANS} ans</strong>` : '<strong>jamais amortie</strong> à ce prix';
  }
  return `<div class="simu-ligne">Conversion : ${texte}</div>`;
}

function _ligneFrais(s, actuel) {
  let texte;
  if (s.couvert) {
    if (s.soldeAn >= 0) texte = `<strong>déjà couverts</strong>, et l'avance grandit de ${_eur(s.soldeAn)} par an`;
    else if (s.dateFrais) texte = `couverts aujourd'hui, mais l'avance serait épuisée vers <strong>${_mois(s.dateFrais)}</strong>`;
    else texte = `<strong>déjà couverts</strong>, pour plus de ${HORIZON_ANS} ans`;
  } else if (s.dateFrais) {
    texte = `couverts vers <strong>${_mois(s.dateFrais)}</strong>${_ecart(s.dateFrais, actuel.dateFrais)}`;
  } else if (s.soldeAn > 0) {
    texte = `<strong>pas avant ${HORIZON_ANS} ans</strong>`;
  } else {
    texte = '<strong>jamais couverts</strong> dans ces conditions';
  }
  let seuil = '';
  if (s.soldeAn <= 0 && s.ecoAn > 0) {
    const km = `rouler plus de ${_km(Math.ceil(s.kmMin / PAS_KM) * PAS_KM)} par an`;
    const prix = s.prixMax >= 0.01 ? ` ou payer l'E85 moins de ${_prix(Math.floor(s.prixMax * 100) / 100)}` : '';
    seuil = `<div class="simu-detail">Pour dépasser les dépenses courantes, il faudrait ${km}${prix}.</div>`;
  }
  return `<div class="simu-ligne">Tous les frais : ${texte}</div>${seuil}`;
}

/** Résultat pour un choix de prix et de km. */
export function buildResultat(b, choix) {
  const s = simuler(b, choix);
  const actuel = simuler(b, b.defaut);
  const eco = s.ecoAn > 0
    ? `Économie E85 : ${_eur(s.ecoAn)} par an`
    : `À ce prix, l'E85 ne fait rien gagner face au ${b.refShort}`;
  const courant = b.courantConnu
    ? `dépenses courantes : ${_eur(b.courantAn)} par an`
    : 'dépenses courantes à venir non comptées (moins de 2 mois de recul)';
  return `${_ligneFrais(s, actuel)}${_ligneConversion(b, s, actuel)}
    <div class="simu-detail">${eco} · ${courant}</div>`;
}

/**
 * Données du simulateur, ou null s'il n'a rien à simuler.
 * @param {{couverture:object|null, records:object[], pleinsE85:object[], estE85:Function,
 *          conso:number, rm:object, refMoyen:number, refShort:string, surconso:number,
 *          ecoOf:Function, veh:string, depuis:Date, maintenant?:Date}} p
 *   depuis : début de la période des prix récents.
 */
export function preparerSimulation({ couverture, records, pleinsE85, estE85, conso, rm, refMoyen,
                                     refShort, surconso, ecoOf, veh, depuis, maintenant = new Date() }) {
  if (!couverture || !pleinsE85.length || !(conso > 0) || !(rm.ratioConso > 0)) return null;
  // Mêmes pleins pour les deux prix : leur écart reste celui d'une même période.
  const recents = pleinsE85.filter(r => _temps(r) >= depuis);
  const retenus = recents.length ? recents
    : [pleinsE85.reduce((m, r) => (_temps(r) > _temps(m) ? r : m))];
  const moyenne = f => retenus.reduce((s, r) => s + f(r), 0) / retenus.length;
  const prixRef = moyenne(r => rm.refPriceFromFill(r, refMoyen));
  if (!(prixRef > 0)) return null;
  const km = kmParAn(records);
  return {
    veh, maintenant, conso, prixRef, refShort,
    ratioConso: rm.ratioConso,
    part: partE85(records, estE85, surconso),
    econ: couverture.econ, conversion: couverture.conversion, frais: couverture.frais,
    courantConnu: !!couverture.rythme,
    courantAn: couverture.rythme ? couverture.rythme.courant * 12 : 0,
    amortieLe: dateAmortissement(pleinsE85, ecoOf, couverture.conversion),
    kmMesure: km !== null,
    defaut: { prix: _arrondi(moyenne(r => Number(r['Prix €/L'])), PAS_PRIX),
              km: Math.max(PAS_KM, _arrondi(km ?? KM_AN_DEFAUT, PAS_KM)) },
  };
}

let _base = null;             // données du dernier affichage
const _choix = new Map();     // véhicule → { prix, km } choisis pendant la visite

const _change = (c, d) => c.prix !== d.prix || c.km !== d.km;

/** Bloc « Simulateur » de la carte Stats ('' si rien à simuler). */
export function buildSimulateur(b) {
  _base = b;
  if (!b) return '';
  const d = b.defaut;
  const c = _choix.get(b.veh) || d;
  const prixMin = Math.min(0.5, d.prix), prixMax = Math.max(1.5, d.prix);
  const kmMax = Math.max(20000, Math.ceil(d.km * 2 / 1000) * 1000);
  const part = Math.round(b.part * 100);
  return `
    <div class="renta-box simu-box">
      <div class="renta-head"><span class="renta-label">🔮 Simuler la date de rentabilité</span></div>
      <label class="simu-champ" for="simuPrix"><span>Prix de l'E85</span><output id="simuPrixVal" for="simuPrix">${_prix(c.prix)}</output></label>
      <input type="range" id="simuPrix" class="simu-range" min="${prixMin}" max="${prixMax}" step="${PAS_PRIX}" value="${c.prix}" aria-valuetext="${_prix(c.prix)}">
      <label class="simu-champ" for="simuKm"><span>Km par an</span><output id="simuKmVal" for="simuKm">${_km(c.km)}</output></label>
      <input type="range" id="simuKm" class="simu-range" min="${PAS_KM}" max="${kmMax}" step="${PAS_KM}" value="${c.km}" aria-valuetext="${_km(c.km)}">
      <div id="simuResultat" class="simu-resultat" role="status">${buildResultat(b, c)}</div>
      <button type="button" id="simuReset" class="simu-reset"${_change(c, d) ? '' : ' hidden'}>Revenir à mes valeurs (${_prix(d.prix)}, ${_km(d.km)})</button>
      <div class="simu-detail">Hypothèses : ${b.refShort} à ${_prix(b.prixRef)}, conso E85 de ${b.conso.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} L/100 km${part < 100 ? `, ${part} % des km à l'E85` : ''}, dépenses courantes au même rythme.${b.kmMesure ? '' : ' Km par an à régler : pas assez de recul pour les mesurer.'}</div>
    </div>`;
}

function _actualiser() {
  const c = _choix.get(_base.veh) || _base.defaut;
  const poser = (id, valeur, texte) => {
    const el = document.getElementById(id);
    el.value = valeur;
    el.setAttribute('aria-valuetext', texte);
    document.getElementById(id + 'Val').textContent = texte;
  };
  poser('simuPrix', c.prix, _prix(c.prix));
  poser('simuKm', c.km, _km(c.km));
  document.getElementById('simuResultat').innerHTML = buildResultat(_base, c);
  document.getElementById('simuReset').hidden = !_change(c, _base.defaut);
}

/** Écoute les curseurs ; délégué sur #statsBox, dont le contenu est refait à chaque rendu. */
export function initSimulateur() {
  const box = document.getElementById('statsBox');
  box?.addEventListener('input', e => {
    if (!_base || !['simuPrix', 'simuKm'].includes(e.target.id)) return;
    _choix.set(_base.veh, { prix: Number(document.getElementById('simuPrix').value),
                            km: Number(document.getElementById('simuKm').value) });
    _actualiser();
  });
  box?.addEventListener('click', e => {
    if (!_base || !e.target.closest('#simuReset')) return;
    _choix.delete(_base.veh);
    _actualiser();
    document.getElementById('simuPrix').focus();   // le bouton cliqué vient d'être masqué
  });
}
