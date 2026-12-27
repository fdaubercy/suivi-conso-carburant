/* ═══════════════════════════════════════════════════════════════════════
   rentabilite.js : W117 · Prix d'équilibre de l'E85, écran Saisie

   Prix d'équilibre = prix du carburant de référence × ratioConso. À ce prix au
   litre, un km à l'E85 coûte autant qu'un km au carburant de référence ; le coût
   de la conversion n'entre pas dans ce calcul. La surconso et la référence sont
   celles des Stats (statsParams.js), jamais recalculées ici.
   ═══════════════════════════════════════════════════════════════════════ */
import { state } from './state.js';
import { getAllRecords } from './historique.js';
import { mesuresConso } from './refmodel.js';
import { consoSurconso } from './conso.js';
import { computeSurconso, getSurconsoFallback, getRefModelForStats, getEcartRef,
         matchType, refPriceCol, refShortOf, surconsoVsRef } from './statsParams.js';
import { estConverti, getFiche } from './fiche.js';
import { resolveHistPrice, loadSectorPrices } from './secteur.js';

/** Écart (€/L) sous lequel les deux carburants reviennent au même. */
export const EQUILIBRE_MARGE = 0.03;
/** Âge maximal (jours) d'un relevé du secteur utilisé comme référence. */
const RELEVE_MAX_JOURS = 7;

const _prix = v => { const n = parseFloat(v); return isFinite(n) && n > 0 ? n : 0; };

/**
 * @param {{ratioConso:number, prixRef:number, prixE85?:number}} p
 * @returns {null | {equilibre:number, marge:number|null, etat:'info'|'ok'|'warn'|'err'}}
 *   marge : équilibre − prix E85 (négative si l'E85 coûte plus cher au km) ;
 *   etat 'info' : prix de l'E85 inconnu.
 */
export function computeEquilibre({ ratioConso, prixRef, prixE85 = 0 }) {
  if (!(ratioConso > 0) || !(prixRef > 0)) return null;
  const equilibre = prixRef * ratioConso;
  if (!(prixE85 > 0)) return { equilibre, marge: null, etat: 'info' };
  const marge = equilibre - prixE85;
  const etat = Math.abs(marge) < EQUILIBRE_MARGE ? 'warn' : (marge > 0 ? 'ok' : 'err');
  return { equilibre, marge, etat };
}

/** Modèle conso du véhicule courant, ou null s'il ne roule pas à l'E85. */
function _modele() {
  const veh = state.currentVehiculeNom;
  const all = getAllRecords();
  // Sans véhicule choisi, comparer les consos de véhicules différents n'a pas de sens.
  const siens = veh ? all.filter(r => (r['Véhicule'] || r['Vehicule'] || '') === veh) : [];
  if (veh && getFiche(veh).carburant !== 'E85' && !estConverti(veh, siens)
      && !siens.some(r => matchType(r.Type, 'E85'))) return null;
  const rm = getRefModelForStats(siens, veh ? computeSurconso(siens) : getSurconsoFallback());
  const mesuree = rm.isDiesel || consoSurconso(mesuresConso(siens)) > 0;
  return { rm, mesuree };
}

/** Prix de référence : à la station, sinon dernier relevé le moins cher du secteur. */
function _reference(rm, aujourdhui) {
  const cherche = fuel => {
    const station = _prix(state._stationPrices[fuel]);
    if (station) return { fuel, prix: station, releve: '' };
    const s = resolveHistPrice('', aujourdhui, fuel);
    if (!s || (new Date(aujourdhui) - new Date(s.date)) / 86400000 > RELEVE_MAX_JOURS) return null;
    return { fuel, prix: s.prix, releve: s.date };
  };
  // SP95 / E10 : leur propre prix ; à défaut SP98 − écart, comme dans les Stats.
  const propre = rm.refKey !== 'SP98' ? cherche(rm.refKey) : null;
  if (propre || rm.isDiesel) return propre && { ...propre, ecart: 0 };
  const sp98 = cherche('SP98');
  if (!sp98) return null;
  return { ...sp98, ecart: getEcartRef(),
           prix: rm.refPriceFromFill({ [refPriceCol(false)]: sp98.prix }, 0) };
}

const _eur = n => n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 3 }) + ' €/L';
const _eur2 = n => n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €/L';

/** Contenu du bandeau. `ref` = { fuel, prix, releve, ecart }. */
export function buildEquilibre(c, { prixE85, ref, surconso, mesuree }) {
  const nom = refShortOf(ref.fuel);
  // Arrondi inférieur : ne jamais annoncer rentable un prix qui ne l'est pas.
  const max = _eur2(Math.floor(c.equilibre * 100 + 1e-9) / 100);
  const verdict = {
    info: '',
    ok:   `À ${_eur(prixE85)}, il reste ${_eur2(c.marge || 0)} de marge.`,
    warn: `À ${_eur(prixE85)}, l'E85 et le ${nom} reviennent au même.`,
    err:  `À ${_eur(prixE85)}, l'E85 revient plus cher que le ${nom}.`,
  }[c.etat];
  const source = ref.releve
    ? ` (le moins cher du secteur, relevé du ${ref.releve.slice(8, 10)}/${ref.releve.slice(5, 7)})` : '';
  const ecart = ref.ecart > 0 ? `, écart de ${_eur(ref.ecart)} déduit` : '';
  const pct = Math.round(surconso * 100);
  return `<strong>E85 rentable jusqu'à ${max}</strong>`
    + (verdict ? `<span>${verdict}</span>` : '')
    + `<small>${nom} à ${_eur(ref.prix)}${source}${ecart} · surconso ${pct < 0 ? '−' : '+'}${Math.abs(pct)} % ${mesuree ? 'mesurée' : 'estimée'}</small>`;
}

const _demandes = new Set();   // relevés du secteur déjà demandés pendant cette visite

function _aujourdhui() {
  const t = new Date();
  return [t.getFullYear(), String(t.getMonth() + 1).padStart(2, '0'), String(t.getDate()).padStart(2, '0')].join('-');
}

/** Met à jour le bandeau #rentabilite. Masqué sans prix de référence, pour un plein
 *  passé ou en modification, et pour un véhicule qui ne roule pas à l'E85. */
export function updateRentabilite() {
  const el = document.getElementById('rentabilite');
  if (!el) return;
  const rendre = (cls, html) => {
    el.className = 'rentabilite' + (cls ? ' ' + cls : '');
    if (el.innerHTML !== html) el.innerHTML = html;
  };

  const jour = _aujourdhui();
  const date = document.getElementById('fDate')?.value;
  const m = state._edition || (date && date < jour) ? null : _modele();
  if (!m) { rendre('', ''); return; }

  const ref = _reference(m.rm, jour);
  const attendu = m.rm.refKey;
  if ((!ref || ref.releve || ref.fuel !== attendu)) _chargerSecteur(attendu, m.rm.isDiesel);

  // Le prix tapé (celui de la pompe) l'emporte sur le prix publié.
  const saisi = state.currentType === 'E85' ? _prix(document.getElementById('fPrix')?.value) : 0;
  const prixE85 = saisi || _prix(state._stationPrices.E85);
  const c = ref && computeEquilibre({ ratioConso: m.rm.ratioConso, prixRef: ref.prix, prixE85 });
  if (!c) { rendre('', ''); return; }
  rendre(c.etat, buildEquilibre(c, {
    prixE85, ref, surconso: surconsoVsRef(m.rm.ratioConso), mesuree: m.mesuree,
  }));
}

function _chargerSecteur(refKey, isDiesel) {
  const fuels = (isDiesel ? [refKey] : [refKey, 'SP98']).filter(f => !_demandes.has(f));
  if (!fuels.length) return;
  fuels.forEach(f => _demandes.add(f));
  Promise.all([...new Set(fuels)].map(f => loadSectorPrices(f))).then(updateRentabilite);
}

/** Rafraîchit le bandeau quand un prix, le carburant, le véhicule ou un réglage change. */
export function initRentabilite() {
  const champs = ['fPrix', 'fLitres', 'fCout', 'fDate'];
  ['input', 'change'].forEach(evt => document.addEventListener(evt, e => {
    if (champs.includes(e.target?.id)) updateRentabilite();
  }));
  document.addEventListener('click', e => {
    if (e.target.closest?.('[data-fuel-key]')) updateRentabilite();
  });
  ['viewchange', 'vehicule-changed', 'fiche-modifiee', 'parametres-synced']
    .forEach(evt => window.addEventListener(evt, updateRentabilite));
}
