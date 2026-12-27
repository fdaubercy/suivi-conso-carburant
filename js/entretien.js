/* ═══════════════════════════════════════════════════════════════════════
   entretien.js : W123 · Rappels d'entretien au kilométrage

   Une opération (Vidange, Révision, Pneus, ou ajoutée) a un intervalle en km
   et/ou en mois, réglé par l'utilisateur : l'app n'en propose aucun, il dépend
   du véhicule. La dernière fois vient des dépenses dont l'intitulé contient le
   nom de l'opération ; une dépense n'ayant pas de compteur, son kilométrage est
   estimé entre les deux pleins qui l'entourent. L'utilisateur peut le corriger.

   Rangé dans la map CONV_BY_VEH_KEY (champ `entretiens`), comme la fiche : déjà
   synchronisé par la clé Parametres « conversion_veh », sans changement serveur.
     entretiens : [{ nom, km?, mois?, fait_le?, fait_km?, ignorees?: [id dépense] }]
   ═══════════════════════════════════════════════════════════════════════ */
import { getConvBucket, setConvBucket, getDepenses } from './depenses.js';

const OPERATIONS_BASE = ['Vidange', 'Révision', 'Pneus'];

const DAY_MS = 86400000;
const RYTHME_FENETRE_J = 365;   // une année entière : lisse les saisons
const RYTHME_MIN_J = 30;
const PREAVIS_PART = 0.15;
const PREAVIS_KM_MAX = 1000;
const PREAVIS_J_MAX = 30;

/* ─── Dates et textes ─── */
function jourDe(v) {
  const m = String(v || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY_MS : NaN;
}
const isoDe = jour => new Date(Math.round(jour) * DAY_MS).toISOString().slice(0, 10);

/** Même quantième n mois plus tard, ramené à la fin du mois si besoin (31/01 + 1 → 28/02). */
function ajouterMois(jour, n) {
  const d = new Date(jour * DAY_MS);
  const fin = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0)).getUTCDate();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, Math.min(d.getUTCDate(), fin)) / DAY_MS;
}

/** Mots comparables : sans accent, en minuscules, sans marque de pluriel. */
const mots = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .split(/[^a-z0-9]+/).filter(Boolean).map(m => (m.length > 3 ? m.replace(/[sx]$/, '') : m));
const cleNom = nom => mots(nom).join(' ');

/** L'intitulé contient-il tous les mots du nom ? (« Pneus » ↔ « Pneu avant ») */
export function correspond(intitule, nom) {
  const dans = new Set(mots(intitule));
  const cherches = mots(nom);
  return cherches.length > 0 && cherches.every(m => dans.has(m));
}

/* ─── Réglages par véhicule ─── */
const positif = v => (Number(v) > 0 && isFinite(Number(v)) ? Math.round(Number(v)) : null);

function normaliser(o) {
  const nom = String(o?.nom || '').trim();
  if (!cleNom(nom)) return null;
  const faitKm = o.fait_km === '' || o.fait_km == null ? NaN : Number(o.fait_km);
  return {
    nom, km: positif(o.km), mois: positif(o.mois),
    fait_le: isNaN(jourDe(o.fait_le)) ? '' : String(o.fait_le).slice(0, 10),
    fait_km: isFinite(faitKm) && faitKm >= 0 ? Math.round(faitKm) : null,
    ignorees: Array.isArray(o.ignorees) ? o.ignorees.map(String) : [],
  };
}

/** Opérations du véhicule : celles de base puis celles ajoutées. */
export function getOperations(veh) {
  const brut = getConvBucket(veh).entretiens;
  const reglees = (Array.isArray(brut) ? brut : []).map(normaliser).filter(Boolean);
  const base = OPERATIONS_BASE.map(nom =>
    ({ ...(reglees.find(o => cleNom(o.nom) === cleNom(nom)) || normaliser({ nom })), nom, base: true }));
  const cles = new Set(base.map(o => cleNom(o.nom)));
  const ajoutees = reglees.filter(o => !cles.has(cleNom(o.nom)) && cles.add(cleNom(o.nom)));
  return [...base, ...ajoutees.map(o => ({ ...o, base: false }))];
}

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

/* ─── Kilométrage ─── */
/** Relevés du compteur d'un véhicule, un par jour, du plus ancien au plus récent. */
export function relevesKm(records, veh) {
  const parJour = new Map();
  (records || []).forEach(r => {
    if ((r['Véhicule'] || r['Vehicule'] || '') !== veh) return;
    const km = Number(r['Km compteur']);
    const jour = jourDe(r.Date || r.Horodatage);
    if (km > 0 && !isNaN(jour)) parJour.set(jour, Math.max(km, parJour.get(jour) || 0));
  });
  return [...parJour].map(([jour, km]) => ({ jour, km })).sort((a, b) => a.jour - b.jour);
}

/** Kilométrage à une date : relevé du jour, sinon proportion entre les deux pleins voisins.
 *  Null avant le premier plein ; après le dernier, celui du dernier plein. */
export function kmALaDate(releves, date) {
  const jour = jourDe(date);
  const avant = releves.filter(r => r.jour <= jour).pop();
  if (!avant) return null;
  if (avant.jour === jour) return { km: avant.km, estime: false };
  const apres = releves.find(r => r.jour > jour);
  if (!apres || apres.km < avant.km) return { km: avant.km, estime: true };
  const part = (jour - avant.jour) / (apres.jour - avant.jour);
  return { km: Math.round(avant.km + part * (apres.km - avant.km)), estime: true };
}

/** Rythme en km/jour sur l'année qui précède le dernier plein, ou null sans recul. */
export function rythmeKmJour(releves) {
  const fin = releves[releves.length - 1];
  const debut = fin && releves.find(r => r.jour >= fin.jour - RYTHME_FENETRE_J);
  const jours = fin ? fin.jour - debut.jour : 0;
  return jours >= RYTHME_MIN_J && fin.km > debut.km ? (fin.km - debut.km) / jours : null;
}

/* ─── Échéances ─── */
function derniereFois(op, faites, releves) {
  const dep = faites.find(d => !op.ignorees.includes(String(d.id)));
  if (op.fait_le && (!dep || op.fait_le >= dep.date)) {
    const lu = op.fait_km != null ? { km: op.fait_km, estime: false } : kmALaDate(releves, op.fait_le);
    return { date: op.fait_le, km: lu?.km ?? null, estime: !!lu?.estime, source: 'saisie', intitule: '' };
  }
  if (!dep) return null;
  const lu = kmALaDate(releves, dep.date);
  return { date: dep.date, km: lu?.km ?? null, estime: !!lu?.estime, source: 'depense', intitule: dep.intitule };
}

/** Écart en km entre les deux dernières dépenses de l'opération, ou null. */
function ecartObserve(op, faites, releves) {
  const jours = faites.filter((d, i) => !op.ignorees.includes(String(d.id)) && (i === 0 || d.date !== faites[i - 1].date));
  const [a, b] = jours.slice(0, 2).map(d => kmALaDate(releves, d.date)?.km);
  return a > b ? a - b : null;
}

/**
 * État de chaque opération d'un véhicule.
 * `etat` : 'a-regler' (pas d'intervalle) · 'inconnu' (dernière fois ou km manquant)
 *        · 'ok' · 'bientot' · 'depasse'
 * `resteKm` part du dernier compteur relevé ; `prevue` est la première échéance
 * atteinte (date fixée par les mois, ou estimée au rythme de l'année écoulée).
 */
export function computeEntretiens(veh, records, aujourdhui) {
  const releves = relevesKm(records, veh);
  const kmActuel = releves.length ? Math.max(...releves.map(r => r.km)) : null;
  const rythme = rythmeKmJour(releves);
  const auj = jourDe(aujourdhui);
  const depenses = getDepenses(veh).filter(d => d.categorie !== 'Kit' && !isNaN(jourDe(d.date)));

  return getOperations(veh).map(op => {
    const faites = depenses.filter(d => correspond(d.intitule, op.nom));
    const derniere = derniereFois(op, faites, releves);
    const res = {
      ...op, derniere, kmActuel, ecartObserve: ecartObserve(op, faites, releves),
      kmDepuis: derniere?.km != null && kmActuel != null ? Math.max(0, kmActuel - derniere.km) : null,
      cibleKm: null, resteKm: null, cibleDate: null, resteJours: null, prevue: null, etat: 'a-regler',
    };
    if (!op.km && !op.mois) return res;

    if (op.km && derniere?.km != null && kmActuel != null) {
      res.cibleKm = derniere.km + op.km;
      res.resteKm = res.cibleKm - kmActuel;
    }
    if (op.mois && derniere) {
      const cible = ajouterMois(jourDe(derniere.date), op.mois);
      res.cibleDate = isoDe(cible);
      res.resteJours = cible - auj;
    }
    if (res.resteKm == null && res.resteJours == null) { res.etat = 'inconnu'; return res; }

    const seuilKm = Math.min(PREAVIS_KM_MAX, op.km * PREAVIS_PART);
    const seuilJ = Math.min(PREAVIS_J_MAX, op.mois * 30 * PREAVIS_PART);
    const touche = (km, j) => (res.resteKm != null && res.resteKm <= km) || (res.resteJours != null && res.resteJours <= j);
    res.etat = touche(0, 0) ? 'depasse' : touche(seuilKm, seuilJ) ? 'bientot' : 'ok';

    if (res.etat !== 'depasse') {
      const parKm = res.resteKm != null && rythme
        ? Math.max(auj, releves[releves.length - 1].jour + res.resteKm / rythme) : Infinity;
      const parDate = res.cibleDate ? jourDe(res.cibleDate) : Infinity;
      const premiere = Math.min(parKm, parDate);
      if (isFinite(premiere)) res.prevue = { date: isoDe(premiere), estimee: parKm < parDate };
    }
    return res;
  });
}

/** Opérations dépassées puis proches, tous véhicules donnés confondus. */
export function entretiensAFaire(vehicules, records, aujourdhui) {
  return vehicules
    .flatMap(vehicule => computeEntretiens(vehicule, records, aujourdhui).map(e => ({ ...e, vehicule })))
    .filter(e => e.etat === 'depasse' || e.etat === 'bientot')
    .sort((a, b) => (a.etat === b.etat ? 0 : a.etat === 'depasse' ? -1 : 1));
}
