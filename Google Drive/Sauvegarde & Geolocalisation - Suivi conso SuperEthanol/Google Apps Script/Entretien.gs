// FICHIER GÉNÉRÉ depuis js/entretienCalcul.js par « npm run sync:conso » : ne pas modifier ici.
/* ═══════════════════════════════════════════════════════════════════════
   entretienCalcul.js : LE calcul des échéances d'entretien (W123), partagé
   app / script Google (W128, notification du matin)

   Une opération a un intervalle en km et/ou en mois. La dernière fois vient des
   dépenses dont l'intitulé contient son nom, ou de la correction de l'utilisateur.
   Kilométrage actuel = dernier plein ; kilométrage d'une dépense estimé entre les
   deux pleins qui l'entourent. Préavis : 15 % de l'intervalle, 1 000 km ou 30 jours
   au plus.

   ⚠️ Ce fichier est la SOURCE UNIQUE. `Entretien.gs` en est une copie générée par
   `npm run sync:conso` (un test échoue si elle diverge), donc ici : aucun import,
   aucun accès DOM ni stockage, et des noms préfixés « entretien » (Apps Script
   partage un seul espace de noms entre ses fichiers).
   ═══════════════════════════════════════════════════════════════════════ */

const ENTRETIEN_BASE = ['Vidange', 'Révision', 'Pneus'];
const ENTRETIEN_JOUR_MS = 86400000;
const ENTRETIEN_RYTHME_FENETRE_J = 365;   // une année entière : lisse les saisons
const ENTRETIEN_RYTHME_MIN_J = 30;
const ENTRETIEN_PREAVIS_PART = 0.15;
const ENTRETIEN_PREAVIS_KM_MAX = 1000;
const ENTRETIEN_PREAVIS_J_MAX = 30;

/* ─── Dates et textes ─── */
function entretienJour(v) {
  const m = String(v || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / ENTRETIEN_JOUR_MS : NaN;
}
const entretienIso = jour => new Date(Math.round(jour) * ENTRETIEN_JOUR_MS).toISOString().slice(0, 10);

/** Même quantième n mois plus tard, ramené à la fin du mois si besoin (31/01 + 1 → 28/02). */
function entretienAjouterMois(jour, n) {
  const d = new Date(jour * ENTRETIEN_JOUR_MS);
  const fin = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0)).getUTCDate();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, Math.min(d.getUTCDate(), fin)) / ENTRETIEN_JOUR_MS;
}

/** Mots comparables : sans accent, en minuscules, sans marque de pluriel. */
const entretienMots = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .split(/[^a-z0-9]+/).filter(Boolean).map(m => (m.length > 3 ? m.replace(/[sx]$/, '') : m));
const entretienCle = nom => entretienMots(nom).join(' ');

/** L'intitulé contient-il tous les mots du nom ? (« Pneus » ↔ « Pneu avant ») */
function entretienCorrespond(intitule, nom) {
  const dans = new Set(entretienMots(intitule));
  const cherches = entretienMots(nom);
  return cherches.length > 0 && cherches.every(m => dans.has(m));
}

/* ─── Opérations ─── */
const entretienPositif = v => (Number(v) > 0 && isFinite(Number(v)) ? Math.round(Number(v)) : null);

function entretienNormaliser(o) {
  const nom = String(o?.nom || '').trim();
  if (!entretienCle(nom)) return null;
  const faitKm = o.fait_km === '' || o.fait_km == null ? NaN : Number(o.fait_km);
  return {
    nom, km: entretienPositif(o.km), mois: entretienPositif(o.mois),
    fait_le: isNaN(entretienJour(o.fait_le)) ? '' : String(o.fait_le).slice(0, 10),
    fait_km: isFinite(faitKm) && faitKm >= 0 ? Math.round(faitKm) : null,
    ignorees: Array.isArray(o.ignorees) ? o.ignorees.map(String) : [],
  };
}

/** Opérations suivies : celles de base puis celles ajoutées (`brut` = champ `entretiens`). */
function entretienOperations(brut) {
  const reglees = (Array.isArray(brut) ? brut : []).map(entretienNormaliser).filter(Boolean);
  const base = ENTRETIEN_BASE.map(nom =>
    ({ ...(reglees.find(o => entretienCle(o.nom) === entretienCle(nom)) || entretienNormaliser({ nom })), nom, base: true }));
  const cles = new Set(base.map(o => entretienCle(o.nom)));
  const ajoutees = reglees.filter(o => !cles.has(entretienCle(o.nom)) && cles.add(entretienCle(o.nom)));
  return [...base, ...ajoutees.map(o => ({ ...o, base: false }))];
}

/* ─── Kilométrage ─── */
/** Relevés du compteur d'un véhicule, un par jour, du plus ancien au plus récent. */
function entretienReleves(records, veh) {
  const parJour = new Map();
  (records || []).forEach(r => {
    if ((r['Véhicule'] || r['Vehicule'] || '') !== veh) return;
    const km = Number(r['Km compteur']);
    const jour = entretienJour(r.Date || r.Horodatage);
    if (km > 0 && !isNaN(jour)) parJour.set(jour, Math.max(km, parJour.get(jour) || 0));
  });
  return [...parJour].map(([jour, km]) => ({ jour, km })).sort((a, b) => a.jour - b.jour);
}

/** Kilométrage à une date : relevé du jour, sinon proportion entre les deux pleins voisins.
 *  Null avant le premier plein ; après le dernier, celui du dernier plein. */
function entretienKmALaDate(releves, date) {
  const jour = entretienJour(date);
  const avant = releves.filter(r => r.jour <= jour).pop();
  if (!avant) return null;
  if (avant.jour === jour) return { km: avant.km, estime: false };
  const apres = releves.find(r => r.jour > jour);
  if (!apres || apres.km < avant.km) return { km: avant.km, estime: true };
  const part = (jour - avant.jour) / (apres.jour - avant.jour);
  return { km: Math.round(avant.km + part * (apres.km - avant.km)), estime: true };
}

/** Rythme en km/jour sur l'année qui précède le dernier plein, ou null sans recul. */
function entretienRythme(releves) {
  const fin = releves[releves.length - 1];
  const debut = fin && releves.find(r => r.jour >= fin.jour - ENTRETIEN_RYTHME_FENETRE_J);
  const jours = fin ? fin.jour - debut.jour : 0;
  return jours >= ENTRETIEN_RYTHME_MIN_J && fin.km > debut.km ? (fin.km - debut.km) / jours : null;
}

/* ─── Échéances ─── */
function entretienDerniereFois(op, faites, releves) {
  const dep = faites.find(d => !op.ignorees.includes(String(d.id)));
  if (op.fait_le && (!dep || op.fait_le >= dep.date)) {
    const lu = op.fait_km != null ? { km: op.fait_km, estime: false } : entretienKmALaDate(releves, op.fait_le);
    return { date: op.fait_le, km: lu?.km ?? null, estime: !!lu?.estime, source: 'saisie', intitule: '' };
  }
  if (!dep) return null;
  const lu = entretienKmALaDate(releves, dep.date);
  return { date: dep.date, km: lu?.km ?? null, estime: !!lu?.estime, source: 'depense', intitule: dep.intitule };
}

/** Écart en km entre les deux dernières dépenses de l'opération, ou null. */
function entretienEcartObserve(op, faites, releves) {
  const jours = faites.filter((d, i) => !op.ignorees.includes(String(d.id)) && (i === 0 || d.date !== faites[i - 1].date));
  const [a, b] = jours.slice(0, 2).map(d => entretienKmALaDate(releves, d.date)?.km);
  return a > b ? a - b : null;
}

/**
 * État de chaque opération d'un véhicule. `brut` : ses opérations réglées ; `depensesVeh` :
 * ses dépenses actives, de la plus récente à la plus ancienne ; `releves` : entretienReleves().
 * `etat` : 'a-regler' (pas d'intervalle) · 'inconnu' (dernière fois ou km manquant)
 *        · 'ok' · 'bientot' · 'depasse'
 * `resteKm` part du dernier compteur relevé ; `prevue` est la première échéance
 * atteinte (date fixée par les mois, ou estimée au rythme de l'année écoulée).
 */
function entretienEtats(brut, depensesVeh, releves, aujourdhui) {
  const kmActuel = releves.length ? Math.max(...releves.map(r => r.km)) : null;
  const rythme = entretienRythme(releves);
  const auj = entretienJour(aujourdhui);
  const depenses = depensesVeh.filter(d => d.categorie !== 'Kit' && !isNaN(entretienJour(d.date)));

  return entretienOperations(brut).map(op => {
    const faites = depenses.filter(d => entretienCorrespond(d.intitule, op.nom));
    const derniere = entretienDerniereFois(op, faites, releves);
    const res = {
      ...op, derniere, kmActuel, ecartObserve: entretienEcartObserve(op, faites, releves),
      kmDepuis: derniere?.km != null && kmActuel != null ? Math.max(0, kmActuel - derniere.km) : null,
      cibleKm: null, resteKm: null, cibleDate: null, resteJours: null, prevue: null, etat: 'a-regler',
    };
    if (!op.km && !op.mois) return res;

    if (op.km && derniere?.km != null && kmActuel != null) {
      res.cibleKm = derniere.km + op.km;
      res.resteKm = res.cibleKm - kmActuel;
    }
    if (op.mois && derniere) {
      const cible = entretienAjouterMois(entretienJour(derniere.date), op.mois);
      res.cibleDate = entretienIso(cible);
      res.resteJours = cible - auj;
    }
    if (res.resteKm == null && res.resteJours == null) { res.etat = 'inconnu'; return res; }

    const seuilKm = Math.min(ENTRETIEN_PREAVIS_KM_MAX, op.km * ENTRETIEN_PREAVIS_PART);
    const seuilJ = Math.min(ENTRETIEN_PREAVIS_J_MAX, op.mois * 30 * ENTRETIEN_PREAVIS_PART);
    const touche = (km, j) => (res.resteKm != null && res.resteKm <= km) || (res.resteJours != null && res.resteJours <= j);
    res.etat = touche(0, 0) ? 'depasse' : touche(seuilKm, seuilJ) ? 'bientot' : 'ok';

    if (res.etat !== 'depasse') {
      const parKm = res.resteKm != null && rythme
        ? Math.max(auj, releves[releves.length - 1].jour + res.resteKm / rythme) : Infinity;
      const parDate = res.cibleDate ? entretienJour(res.cibleDate) : Infinity;
      const premiere = Math.min(parKm, parDate);
      if (isFinite(premiere)) res.prevue = { date: entretienIso(premiere), estimee: parKm < parDate };
    }
    return res;
  });
}

const entretienPluriel = (n, mot) => entretienNombre(n) + ' ' + mot + (n > 1 ? 's' : '');

/** « 12 500 » : espaces des milliers posés à la main, identiques dans l'app et le script Google. */
function entretienNombre(n) {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, '\u202f');
}

/** « dans 450 km », « en retard de 12 jours »… selon la limite la plus pressante. */
function entretienTexteReste(e) {
  const km = e.resteKm, j = e.resteJours;
  const depasses = [km != null && km < 0 && entretienNombre(-km) + ' km', j != null && j < 0 && entretienPluriel(-j, 'jour')].filter(Boolean);
  if (depasses.length) return 'en retard de ' + depasses.join(' et ');
  if (e.etat === 'depasse') return 'à faire maintenant';
  return 'dans ' + [km != null && entretienNombre(km) + ' km', j != null && entretienPluriel(j, 'jour')].filter(Boolean).join(' ou ');
}
