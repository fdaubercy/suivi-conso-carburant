/* ═══════════════════════════════════════════════════════════════════════
   couverture.js : W115 · L'économie E85 couvre-t-elle TOUS les frais du véhicule ?

   Frais = coût net de conversion + dépenses courantes enregistrées (hors carburant).
   S'ajoute à l'économie nette, qui ne déduit que la conversion (W114).
   Module sans état ni accès au stockage.
   ═══════════════════════════════════════════════════════════════════════ */

const MOIS_MS = 86400000 * 30.44;
const RECUL_MIN_MOIS = 2;   // en deçà, un rythme mensuel n'a pas de sens

/**
 * @param {{econBrute:number, conversion:number, courantes:{date:string, montant:number}[],
 *          debutE85?:Date|null, maintenant?:Date}} p
 * @returns {null | {frais:number, conversion:number, courant:number, econ:number, solde:number,
 *                   pct:number, couvert:boolean, rythme:null|{econ:number, courant:number}}}
 *   rythme : € par mois, économie et dépenses courantes sur la même période
 *   (du 1er plein E85 à aujourd'hui) ; null sans recul suffisant.
 */
export function computeCouverture({ econBrute, conversion, courantes = [], debutE85 = null, maintenant = new Date() }) {
  const somme = l => l.reduce((s, d) => s + (Number(d.montant) || 0), 0);
  const courant = somme(courantes);
  const frais = conversion + courant;
  if (!(frais > 0)) return null;

  const mois = debutE85 ? (maintenant - debutE85) / MOIS_MS : 0;
  let rythme = null;
  if (mois >= RECUL_MIN_MOIS) {
    const depuis = courantes.filter(d => new Date(d.date + 'T23:59:59') >= debutE85);
    rythme = { econ: econBrute / mois, courant: somme(depuis) / mois };
  }
  const solde = econBrute - frais;
  return { frais, conversion, courant, econ: econBrute, solde,
           pct: Math.max(0, (econBrute / frais) * 100), couvert: solde >= 0, rythme };
}

const _eur = n => Math.round(n).toLocaleString('fr-FR') + ' €';

function _verdictRythme(c) {
  if (!c.rythme || !(c.courant > 0)) return '';
  const { econ, courant } = c.rythme;
  const detail = `économie ${_eur(econ)}/mois, dépenses courantes ${_eur(courant)}/mois depuis le premier plein E85`;
  let verdict = '';
  if (!c.couvert) {
    verdict = econ > courant
      ? 'À ce rythme, l\'écart se réduit : '
      : 'À ce rythme, l\'économie ne rattrape pas les frais : ';
  }
  return `<div class="renta-eta">${verdict}${detail}</div>`;
}

/** Bloc « Frais du véhicule couverts » de la carte Stats ('' si rien à couvrir). */
export function buildCouverture(c) {
  if (!c) return '';
  // Arrondi inférieur : jamais « 100 % » tant que tout n'est pas couvert.
  const pct = Math.floor(c.pct);
  const w = Math.min(100, pct);
  const reste = c.couvert
    ? `<span class="renta-done">tous les frais sont couverts, ${_eur(c.solde)} d'avance</span>`
    : `<span class="renta-left">reste ${_eur(-c.solde)} à couvrir</span>`;
  const detail = c.courant > 0
    ? `Conversion ${_eur(c.conversion)} + dépenses courantes ${_eur(c.courant)}, hors carburant`
    : 'Aucune dépense courante enregistrée : ajoutez entretien, réparations ou assurance dans Réglages, bloc Dépenses.';
  return `
    <div class="renta-box couverture-box ${c.couvert ? 'done' : 'go'}">
      <div class="renta-head">
        <span class="renta-label">🧾 Frais du véhicule couverts</span>
        <span class="renta-amount">${Math.round(c.econ).toLocaleString('fr-FR')} / ${_eur(c.frais)}</span>
      </div>
      <div class="renta-track gauge-track" role="progressbar" aria-label="Frais du véhicule couverts par l'économie E85" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${w}" aria-valuetext="${pct} %, ${_eur(c.econ)} économisés pour ${_eur(c.frais)} de frais">
        <div class="renta-fill" style="width:${w}%"></div>
      </div>
      <div class="renta-foot">${reste} · ${pct} %</div>
      <div class="renta-eta">${detail}</div>
      ${_verdictRythme(c)}
    </div>`;
}
