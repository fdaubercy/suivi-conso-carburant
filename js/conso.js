/* ═══════════════════════════════════════════════════════════════════════
   conso.js : LE calcul de consommation (W111), partagé app / script Google

   Règle « plein à plein » :
     • seul un plein COMPLET ferme une mesure ; elle court depuis le plein complet
       précédent du même véhicule ;
     • litres = tous les litres ajoutés depuis, pleins partiels compris ;
     • un plein sans kilométrage compte comme un partiel ;
     • carburant mesuré = celui qui vient d'être BRÛLÉ (plein d'ouverture et
       partiels), pas celui qu'on ajoute ; plusieurs carburants → 'MIXTE' ;
     • moyenne = somme des litres / somme des km (jamais une moyenne de moyennes) ;
     • une conso hors de [1 ; 60] L/100 est une erreur de saisie, elle est écartée.

   ⚠️ Ce fichier est la SOURCE UNIQUE. `Conso.gs` en est une copie générée par
   `npm run sync:conso` (un test échoue si elle diverge), donc ici : aucun import,
   aucun accès DOM. `vba/modConso.bas` applique la même règle aux mêmes cas de test
   (tests/fixtures/conso-cas.json).
   ═══════════════════════════════════════════════════════════════════════ */

export const CONSO_L100_MIN = 1;
export const CONSO_L100_MAX = 60;
export const CONSO_SURCONSO_MIN = 0.15;
export const CONSO_SURCONSO_MAX = 0.40;

/** Valeur de la colonne « Plein partiel » → booléen (vide = plein complet). */
export function consoEstPartiel(v) {
  return v === true || /^(oui|true|vrai|1|x)$/i.test(String(v == null ? '' : v).trim());
}

/** Libellé de carburant → clé (E85, SP98, SP95, E10, GAZOLE, GPLC, AUTRE). */
export function consoCarburant(type) {
  const t = String(type || '').toLowerCase();
  if (t.indexOf('e85') >= 0 || t.indexOf('ethanol') >= 0) return 'E85';
  if (/gazole|diesel|gasoil/.test(t)) return 'GAZOLE';
  if (t.indexOf('98') >= 0) return 'SP98';
  if (t.indexOf('e10') >= 0) return 'E10';
  if (t.indexOf('95') >= 0) return 'SP95';
  if (t.indexOf('gpl') >= 0) return 'GPLC';
  return 'AUTRE';
}

/** Date (Date, 'yyyy-mm-dd', 'yyyy-mm-dd hh:mm:ss') → millisecondes locales, 0 si illisible. */
export function consoTemps(v) {
  if (Object.prototype.toString.call(v) === '[object Date]') return v.getTime() || 0;
  const s = String(v || '').trim().replace(' ', 'T');
  return new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? s + 'T00:00:00' : s).getTime() || 0;
}

/** Nombre, virgule décimale acceptée ; 0 si illisible. */
export function consoNombre(v) {
  const n = Number(typeof v === 'string' ? v.replace(',', '.') : v);
  return isFinite(n) ? n : 0;
}

/** Pleins regroupés par véhicule, triés par date puis kilométrage. */
export function consoParVehicule(pleins) {
  const parVeh = new Map();
  (pleins || []).forEach(p => {
    const veh = String(p.veh || '').trim();
    if (!parVeh.has(veh)) parVeh.set(veh, []);
    parVeh.get(veh).push({
      ref: p.ref, veh, t: consoTemps(p.date), carburant: consoCarburant(p.type),
      km: consoNombre(p.km), litres: consoNombre(p.litres), cout: consoNombre(p.cout),
      partiel: consoEstPartiel(p.partiel),
    });
  });
  parVeh.forEach(liste => liste.sort((a, b) => (a.t - b.t) || (a.km - b.km)));
  return parVeh;
}

/**
 * Mesures de consommation, une par plein complet qui en ferme une.
 * @param {Array} pleins { ref, veh, date, type, km, litres, cout, partiel } (ordre libre)
 * @param {boolean} [avecAberrantes] garder aussi les mesures hors [1 ; 60] L/100
 * @returns {Array} { ref, veh, t, carburant, litres, km, cout, conso, partiels }
 *   `ref` est celui du plein qui ferme la mesure.
 */
export function consoMesures(pleins, avecAberrantes) {
  const mesures = [];
  consoParVehicule(pleins).forEach(liste => {
    let kmDepart = 0, litres = 0, cout = 0, partiels = 0, brules = {};
    liste.forEach(p => {
      litres += p.litres;
      cout   += p.cout;
      if (p.partiel || p.km <= 0) {
        if (p.litres > 0) { partiels++; brules[p.carburant] = true; }
        return;
      }
      const km = p.km - kmDepart;
      if (kmDepart > 0 && km > 0 && p.litres > 0) {
        const conso = litres / km * 100;
        const types = Object.keys(brules);
        if (avecAberrantes || (conso >= CONSO_L100_MIN && conso <= CONSO_L100_MAX)) {
          mesures.push({ ref: p.ref, veh: p.veh, t: p.t, litres, km, cout, conso, partiels,
                         carburant: types.length === 1 ? types[0] : 'MIXTE' });
        }
      }
      kmDepart = p.km; litres = 0; cout = 0; partiels = 0;
      brules = {}; brules[p.carburant] = true;
    });
  });
  return mesures;
}

/** Totaux d'une liste de mesures : { litres, km, cout, conso, cout100, nb }. */
export function consoTotaux(mesures, carburant) {
  const tot = { litres: 0, km: 0, cout: 0, conso: 0, cout100: 0, nb: 0 };
  (mesures || []).forEach(m => {
    if (carburant && m.carburant !== carburant) return;
    tot.litres += m.litres; tot.km += m.km; tot.cout += m.cout; tot.nb++;
  });
  if (tot.km > 0) {
    tot.conso   = tot.litres / tot.km * 100;
    tot.cout100 = tot.cout / tot.km * 100;
  }
  return tot;
}

/** Surconsommation E85 / SP98 (fraction bornée), ou 0 si elle n'est pas mesurable. */
export function consoSurconso(mesures) {
  const e85  = consoTotaux(mesures, 'E85').conso;
  const sp98 = consoTotaux(mesures, 'SP98').conso;
  if (!(e85 > sp98 && sp98 > 0)) return 0;
  return Math.min(CONSO_SURCONSO_MAX, Math.max(CONSO_SURCONSO_MIN, e85 / sp98 - 1));
}

/** Km parcourus entre deux instants (ms, fin exclue), depuis le dernier relevé
 *  d'AVANT la période ; à défaut, depuis le premier de la période. */
export function consoKmPeriode(pleins, debut, fin) {
  let total = 0;
  consoParVehicule(pleins).forEach(liste => {
    let avant = 0, min = 0, max = 0;
    liste.forEach(p => {
      if (p.km <= 0 || p.t >= fin) return;
      if (p.t < debut) { avant = p.km; return; }
      if (!min || p.km < min) min = p.km;
      if (p.km > max) max = p.km;
    });
    if (max > 0) total += max - (avant > 0 && avant <= min ? avant : min);
  });
  return total;
}
