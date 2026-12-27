/* ═══════════════════════════════════════════════════════════════════════
   reservoir.js : W122 · Autonomie prudente et mélange estimé dans le réservoir

   Niveau : un plein complet remet le réservoir à sa contenance (fiche du véhicule) ;
   il restait donc « contenance − litres ajoutés ». Avant un plein partiel, le reste
   se déduit des km parcourus.
   Mélange : ce reste garde ses proportions, rouler ne les change pas. Ce qui précède le
   premier plein connu est compté comme inconnu, et cette part se dilue à chaque plein.
   Autonomie : conso des pleins les plus gourmands, et une réserve jamais comptée.
   Module sans DOM ni stockage ; affichage : js/reservoirUI.js.
   ═══════════════════════════════════════════════════════════════════════ */
import { consoParVehicule, consoTotaux } from './conso.js';
import { pleinsConso, mesuresConso } from './refmodel.js';

export const RESERVE_PART = 0.10;      // part de la contenance jamais comptée
export const NB_MESURES   = 10;        // pleins complets récents, par carburant
const MARGE_MIN = 1.10;                // conso majorée d'au moins 10 %
const MARGE_MIN_PEU = 1.20;            // de 20 % avec moins de 3 mesures
const MARGE_MAX = 1.40;                // au-delà : erreur de saisie probable

/**
 * Conso moyenne à l'E85 et à l'essence, et majoration prudente.
 * Un carburant jamais mesuré se déduit de l'autre avec la surconso.
 * @returns {null | {e85, autre, marge, nb}}
 */
export function consosReservoir(mesures, surconso) {
  const der = garde => mesures.filter(garde).sort((a, b) => a.t - b.t).slice(-NB_MESURES);
  let groupes = [der(m => m.carburant === 'E85'), der(m => !['E85', 'MIXTE'].includes(m.carburant))];
  let [e85, autre] = groupes.map(g => consoTotaux(g).conso);
  if (!e85 && !autre) {
    groupes = [der(() => true)];
    e85 = autre = consoTotaux(groupes[0]).conso;
    if (!e85) return null;
  }
  if (!e85) e85 = autre * (1 + surconso);
  if (!autre) autre = e85 / (1 + surconso);

  // 9e décile des écarts à la moyenne : un seul plein aberrant sur dix ne le déplace pas.
  const ecarts = groupes.flatMap(g => { const moy = consoTotaux(g).conso; return g.map(m => m.conso / moy); })
    .sort((a, b) => a - b);
  const nb = ecarts.length;
  const p90 = ecarts[Math.ceil(nb * 0.9) - 1];
  return { e85, autre, nb, marge: Math.min(MARGE_MAX, Math.max(nb < 3 ? MARGE_MIN_PEU : MARGE_MIN, p90)) };
}

/**
 * État du réservoir juste après le dernier plein d'un véhicule.
 * @param {Array}  records  tous les pleins
 * @param {string} veh      véhicule
 * @param {number} capacite contenance du réservoir (L)
 * @param {number} surconso surconsommation E85 (fraction)
 * @returns {null | {t, km, complet, niveauConnu, niveau, e85Min, e85Max, melange, conso, nb, autonomie, limiteKm}}
 *   e85Min / e85Max : bornes de la part d'E85 (0 à 1), écartées par la part inconnue.
 *   melange : faux si le véhicule n'a jamais reçu d'E85. km, autonomie et limiteKm
 *   valent null quand ils ne sont pas calculables.
 */
export function etatReservoir(records, veh, capacite, surconso) {
  const cap = Number(capacite);
  if (!(cap > 0)) return null;
  const siens = (records || []).filter(r => (r['Véhicule'] || r['Vehicule'] || '') === veh);
  const pleins = [...consoParVehicule(pleinsConso(siens)).values()].flat().filter(p => p.litres > 0);
  if (!pleins.length) return null;
  const consos = consosReservoir(mesuresConso(siens), surconso);

  // niveau : estimation moyenne (mélange) ; prudent : estimation basse (autonomie).
  // e85 et inconnu sont des parts du contenu, de 0 à 1.
  let niveau = null, prudent = 0, e85 = 0, inconnu = 1, kmPrec = 0, niveauConnu = false;
  const consoMelange = part => consos.e85 * part + consos.autre * (1 - part);

  pleins.forEach(p => {
    const litres = Math.min(p.litres, cap);
    const kmOk = p.km > 0 && p.km >= kmPrec;
    let reste, restePrudent;
    if (!p.partiel) {
      reste = restePrudent = cap - litres;
      niveauConnu = true;
    } else if (niveau != null && kmOk && kmPrec > 0 && consos) {
      const bu = (p.km - kmPrec) / 100;
      reste        = Math.max(0, niveau  - bu * consoMelange(e85 + inconnu / 2));
      restePrudent = Math.max(0, prudent - bu * consoMelange(e85 + inconnu) * consos.marge);
    } else {
      // Reste impossible à chiffrer : au plus le niveau précédent, donc mélange tout inconnu.
      reste = niveau ?? cap;
      restePrudent = 0;
      e85 = 0; inconnu = 1; niveauConnu = false;
    }
    reste = Math.min(reste, cap - litres);
    niveau  = reste + litres;
    prudent = Math.min(cap, restePrudent + litres);
    e85     = (e85 * reste + (p.carburant === 'E85' ? litres : 0)) / niveau;
    inconnu = inconnu * reste / niveau;
    kmPrec  = kmOk ? p.km : 0;
  });

  const dernier = pleins[pleins.length - 1];
  const melange = pleins.some(p => p.carburant === 'E85');
  if (!melange) inconnu = 0;
  const e85Max = Math.min(1, e85 + inconnu);
  const conso = consos ? consoMelange(e85Max) * consos.marge : null;
  const km = kmPrec > 0 ? kmPrec : null;
  const autonomie = conso && niveauConnu
    ? Math.max(0, Math.floor((prudent - cap * RESERVE_PART) / conso * 10) * 10) : null;
  return {
    t: dernier.t, km, complet: !dernier.partiel, niveauConnu,
    niveau, e85Min: e85, e85Max, melange, conso, nb: consos ? consos.nb : 0, autonomie,
    limiteKm: km != null && autonomie != null ? km + autonomie : null,
  };
}
