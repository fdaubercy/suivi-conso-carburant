/* ═══════════════════════════════════════════════════════════════════════
   entretien.js : W123 · Rappels d'entretien au kilométrage

   Une opération (Vidange, Révision, Pneus, ou ajoutée) a un intervalle en km
   et/ou en mois, réglé par l'utilisateur : l'app n'en propose aucun, il dépend
   du véhicule. La dernière fois vient des dépenses dont l'intitulé contient le
   nom de l'opération ; une dépense n'ayant pas de compteur, son kilométrage est
   estimé entre les deux pleins qui l'entourent. L'utilisateur peut le corriger.

   Le calcul est dans js/entretienCalcul.js, partagé avec le script Google.

   Rangé dans la map CONV_BY_VEH_KEY (champ `entretiens`), comme la fiche : déjà
   synchronisé par la clé Parametres « conversion_veh », sans changement serveur.
     entretiens : [{ nom, km?, mois?, fait_le?, fait_km?, ignorees?: [id dépense] }]
   ═══════════════════════════════════════════════════════════════════════ */
import { getConvBucket, setConvBucket, getDepenses } from './depenses.js';
import { entretienCle as cleNom, entretienCorrespond as correspond, entretienNormaliser as normaliser,
         entretienOperations, entretienReleves as relevesKm, entretienEtats } from './entretienCalcul.js';

export { entretienCorrespond as correspond, entretienReleves as relevesKm, entretienKmALaDate as kmALaDate,
         entretienRythme as rythmeKmJour } from './entretienCalcul.js';

/* ─── Réglages par véhicule ─── */
/** Opérations du véhicule : celles de base puis celles ajoutées. */
export const getOperations = veh => entretienOperations(getConvBucket(veh).entretiens);

function enregistrer(veh, operations) {
  const utiles = operations
    .filter(o => !o.base || o.km || o.mois || o.fait_le)
    .map(({ nom, km, mois, fait_le, fait_km, ignorees }) => ({
      nom, ...(km && { km }), ...(mois && { mois }), ...(fait_le && { fait_le }),
      ...(fait_le && fait_km != null && { fait_km }), ...(ignorees.length && { ignorees }),
    }));
  const b = getConvBucket(veh);
  if (utiles.length) b.entretiens = utiles; else delete b.entretiens;
  setConvBucket(veh, b);
}

/** Ajoute une opération. Renvoie false si le nom est vide ou déjà présent. */
export function ajouterOperation(veh, nom) {
  const ops = getOperations(veh);
  const o = normaliser({ nom });
  if (!veh || !o || ops.some(x => cleNom(x.nom) === cleNom(nom))) return false;
  enregistrer(veh, [...ops, { ...o, base: false }]);
  return true;
}

export function supprimerOperation(veh, nom) {
  enregistrer(veh, getOperations(veh).filter(o => o.base || o.nom !== nom));
}

/** Modifie des champs d'une opération (valeur vide ou invalide = effacée). */
export function modifierOperation(veh, nom, champs) {
  if (!veh) return;
  enregistrer(veh, getOperations(veh).map(o =>
    (o.nom === nom ? { ...normaliser({ ...o, ...champs, nom }), base: o.base } : o)));
}

/** Corrige la dernière fois. Les dépenses plus récentes déjà connues sont écartées ;
 *  une dépense ajoutée ensuite reprendra la main. Date vide = retour aux dépenses. */
export function corrigerDerniere(veh, nom, date, km) {
  const ignorees = date
    ? getDepenses(veh).filter(d => correspond(d.intitule, nom) && String(d.date) > date).map(d => String(d.id))
    : [];
  modifierOperation(veh, nom, { fait_le: date || '', fait_km: date ? km : null, ignorees });
}

/* ─── Échéances ─── */
/** État de chaque opération d'un véhicule (voir entretienEtats). */
export function computeEntretiens(veh, records, aujourdhui) {
  return entretienEtats(getConvBucket(veh).entretiens, getDepenses(veh), relevesKm(records, veh), aujourdhui);
}

/** Opérations dépassées puis proches, tous véhicules donnés confondus. */
export function entretiensAFaire(vehicules, records, aujourdhui) {
  return vehicules
    .flatMap(vehicule => computeEntretiens(vehicule, records, aujourdhui).map(e => ({ ...e, vehicule })))
    .filter(e => e.etat === 'depasse' || e.etat === 'bientot')
    .sort((a, b) => (a.etat === b.etat ? 0 : a.etat === 'depasse' ? -1 : 1));
}
