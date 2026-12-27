/* ═══════════════════════════════════════════════════════════════════════
   saison.js : W121 · Consommation été / hiver, à carburant égal

   Hiver = novembre à mars, comme l'alerte de consommation (derive.js). Une mesure
   « plein à plein » (conso.js) compte dans la saison du plein qui la ferme ; toutes
   les années sont réunies, les mesures de carburants mélangés sont écartées.
   L'écart n'est dit net que s'il dépasse la marge à 90 % de fiabilite.js.
   ═══════════════════════════════════════════════════════════════════════ */
import { FUEL_CONFIG } from './config.js';
import { mesuresConso } from './refmodel.js';
import { estHiver } from './derive.js';
import { statConso, margeConso } from './fiabilite.js';
import { escHtml } from './utils.js';

export const SAISON_NB_MIN = 3;   // mesures nécessaires dans chaque saison

/**
 * Une ligne par carburant dont les deux saisons sont mesurées ; à défaut, une seule
 * ligne « en attente » (ecart null) pour le dernier carburant mesuré.
 * @param {Array} mesures mesures de consoMesures() d'UN véhicule
 * @returns {{veh, carburant, ete:{conso,nb}, hiver:{conso,nb}, ecart:number|null, net:boolean}[]}
 */
export function computeSaisons(mesures) {
  const pures = (mesures || []).filter(m => FUEL_CONFIG[m.carburant]).sort((a, b) => b.t - a.t);
  const lignes = [...new Set(pures.map(m => m.carburant))].map(carburant => {
    const ete   = statConso(pures.filter(m => !estHiver(m.t)), carburant);
    const hiver = statConso(pures.filter(m => estHiver(m.t)), carburant);
    const pret  = Math.min(ete.nb, hiver.nb) >= SAISON_NB_MIN;
    const ecart = pret ? hiver.conso / ete.conso - 1 : null;
    return {
      veh: pures[0].veh, carburant, ecart,
      ete: { conso: ete.conso, nb: ete.nb }, hiver: { conso: hiver.conso, nb: hiver.nb },
      net: pret && Math.abs(Math.log(1 + ecart)) > margeConso([ete, hiver]),
    };
  });
  const prets = lignes.filter(l => l.ecart !== null);
  return prets.length ? prets : lignes.slice(0, 1);
}

/** Comparaison par véhicule ('' = tous, jamais mélangés). */
export function comparerSaisons(records, veh = '') {
  const parVeh = new Map();
  mesuresConso(records).forEach(m => {
    if (veh && m.veh !== veh) return;
    if (!parVeh.has(m.veh)) parVeh.set(m.veh, []);
    parVeh.get(m.veh).push(m);
  });
  return [...parVeh.values()].flatMap(computeSaisons);
}

const _l100 = n => n.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const _pleins = n => `${n} plein${n > 1 ? 's' : ''}`;

function _bilan(l) {
  if (l.ecart === null) {
    const manque = [['été', l.ete.nb], ['hiver', l.hiver.nb]]
      .filter(([, nb]) => nb < SAISON_NB_MIN)
      .map(([nom, nb]) => `${_pleins(SAISON_NB_MIN - nb)} d'${nom}`);
    return `Il manque encore ${manque.join(' et ')} pour comparer.`;
  }
  const pct = Math.round(Math.abs(l.ecart) * 100);
  if (!pct) return 'Même consommation l\'hiver que l\'été.';
  const litres = _l100(Math.abs(l.hiver.conso - l.ete.conso));
  const sens = l.ecart > 0 ? 'de plus' : 'de moins';
  const phrase = `<strong>${pct} % ${sens} l'hiver</strong>, soit ${litres} L aux 100 km.`;
  return l.net ? phrase : `${phrase} Écart encore trop faible pour conclure : il reste dans la variation normale d'un plein à l'autre.`;
}

/** Contenu de la carte « Été / hiver » ('' si aucune mesure). */
export function buildSaisons(lignes) {
  if (!lignes?.length) return '';
  const blocs = lignes.map(l => {
    const max = Math.max(l.ete.conso, l.hiver.conso);
    const barre = (nom, classe, s) => s.nb ? `
        <div class="cmp-metric">
          <span class="cmp-mlabel">${nom}</span>
          <div class="cmp-track"><div class="cmp-fill ${classe}" style="width:${(s.conso / max * 100).toFixed(0)}%"></div></div>
          <span class="cmp-mval">${_l100(s.conso)} L</span>
          <span class="cmp-nb">${_pleins(s.nb)}</span>
        </div>` : '';
    return `
      <div class="cmp-veh">
        <div class="cmp-name">${escHtml(l.veh || 'Véhicule')} · ${FUEL_CONFIG[l.carburant].short}</div>
        ${barre('Été', 'ete', l.ete)}${barre('Hiver', 'hiver', l.hiver)}
        <p class="saison-bilan">${_bilan(l)}</p>
      </div>`;
  }).join('');
  return `
    <p class="section-title">Consommation été / hiver</p>
    <div class="cmp-list saison">${blocs}</div>
    <p class="saison-note">L/100 km, hiver de novembre à mars, toutes années réunies. Seuls les pleins complets comptent. Le type de trajets joue aussi.</p>`;
}
