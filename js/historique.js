/* ─── Historique des 10 derniers pleins (via GET ?action=export) ─── */
import { GAS_URL, APP_TOKEN, FUEL_CONFIG, HIST_CACHE_KEY, HIST_SINCE_KEY, CSV_SEP_KEY } from './config.js';
import { getIdToken, authEnabled, isAuthed } from './auth.js';
import { state } from './state.js';
import { showFeedback } from './ui.js';
import { renderStationsCard } from './stationsmap.js';
import { getSectorMinForDate } from './secteur.js';   // W38 — prix mini du secteur par jour
import { brandInfo } from './brand.js';                // W65 — icône d'enseigne (+ log inconnues)
import { mesuresConso } from './refmodel.js';
import { consoEstPartiel } from './conso.js';
import { DELAI_ANNULATION_MS, getSuppressions, ajouterSuppression, retirerSuppression, envoyerSuppression,
  envoyerAvantFermeture, proposerAnnulation, initBandeauAnnulation } from './suppression.js';

let _lastRecord  = null;   // memorise le plein le plus recent pour dupliquerDernier()
let _allRecords  = [];     // memorise TOUS les enregistrements pour validation km retrograde
let _consoByKey  = new Map();   // conso L/100 par plein (méthode plein-à-plein), cf. _consoFor
let _consoSrc    = null;        // référence de _allRecords ayant servi au dernier calcul
let _ecoProvider = null;        // W93 — calcul de l'économie par plein (injecté par main.js)
let _ecoByRec    = new Map();   // W93 — record → { eco, ref }, recalculé à chaque rendu de liste

const _envoyees  = new Set();   // W127 : sync_id supprimés pendant cette session (réponse d'export en retard)

const RECENT_COUNT = 10;        // nb de pleins affichés dans la liste « derniers pleins »

/* ─── Cache localStorage ─── */
function _loadCache() {
  try {
    const arr = JSON.parse(localStorage.getItem(HIST_CACHE_KEY) || '[]');
    return Array.isArray(arr) ? arr.filter(estPleinValide) : [];   // anti-fantôme (01/01/1970)
  } catch { return []; }
}
function _saveCache(records) {
  try { localStorage.setItem(HIST_CACHE_KEY, JSON.stringify(records)); } catch { /* quota / private */ }
}
/** Enregistre la liste affichée ET les pleins dont la suppression n'est pas encore
 *  envoyée : le serveur les a toujours, le cache doit lui rester conforme. */
function _persister() {
  _saveCache([..._allRecords, ...getSuppressions().flatMap(e => e.records)]);
}
/** W127 : retire de l'affichage les pleins supprimés, envoyés ou non. */
function _sansSupprimes(records) {
  const caches = new Set([..._envoyees, ...getSuppressions().map(e => e.sync_id)]);
  return caches.size ? records.filter(r => !caches.has(String(r.sync_id || ''))) : records;
}
function _loadSince() {
  try { return localStorage.getItem(HIST_SINCE_KEY) || null; } catch { return null; }
}
function _saveSince(ts) {
  try { localStorage.setItem(HIST_SINCE_KEY, ts); } catch { /* quota / private */ }
}

/** Clé stable d'un enregistrement, pour dédupliquer / supprimer une ligne
 *  quand le sync_id manque (plein local jamais synchronisé, doublon fantôme).
 *  Combine date + km + litres + prix + station + type normalisés. */
function _recordKey(r) {
  return [
    isoDate(r.Date || r.Horodatage),
    Number(r['Km compteur'] || 0),
    Number(r['Nb. Litres'] || 0),
    Number(r['Prix €/L'] || 0),
    String(r['Station essence'] || '').trim().toLowerCase(),
    String(r.Type || '').trim().toLowerCase(),
  ].join('|');
}

/** Anti-corruption (bug « plein au 01/01/1970 ») : écarte les lignes « fantômes »
 *  qui survivent dans le cache localStorage même après le filtre serveur (GAS
 *  `handleExport`) — soit un echo d'en-tête de l'onglet `_ImportGS` (cellule
 *  Type/sync_id contenant le libellé de colonne), soit une date epoch Unix
 *  (`new Date(0)` = 01/01/1970, issue d'une date non parsable coercée à 0). */
export function estPleinValide(r) {
  if (!r) return false;
  // Ligne d'en-tête dupliquée (echo de `_ImportGS`) renvoyée ou mise en cache
  if (String(r.sync_id || r['sync_id'] || '').trim().toLowerCase() === 'sync_id') return false;
  if (String(r.Type || '').trim().toLowerCase() === 'type') return false;
  // Date absente ou epoch Unix → enregistrement corrompu (01/01/1970)
  const raw = String(r.Date || r.Horodatage || '').trim();
  if (!raw) return false;
  const d = new Date(raw.replace(' ', 'T'));
  return !isNaN(d.getTime()) && d.getFullYear() > 1970;
}

/** X75 — Le cache diverge-t-il des sync_id actifs renvoyés par le serveur (`ids`) ?
 *  Le différentiel `?since=` filtre sur l'Horodatage : un plein poussé plus tard
 *  avec un Horodatage ancien (Excel bulkAdd) n'est jamais renvoyé. Un plein local
 *  sans sync_id est ignoré ; `ids` absent (ancien GAS) → pas de divergence. */
export function cacheDesynchronise(records, ids) {
  if (!Array.isArray(ids)) return false;
  const actifs = new Set(ids.map(String));
  const locaux = new Set(records.map(r => String(r.sync_id || r['sync_id'] || '')).filter(Boolean));
  return actifs.size !== locaux.size || [...actifs].some(id => !locaux.has(id));
}

/** Vide le cache historique et force un rechargement complet depuis le GAS. */
export async function forceRefreshHistorique() {
  try { localStorage.removeItem(HIST_CACHE_KEY); } catch { /* best-effort */ }
  try { localStorage.removeItem(HIST_SINCE_KEY); } catch { /* best-effort */ }
  _allRecords = [];
  return chargerHistorique();
}

/** Charge et affiche les 10 derniers pleins dans #historiqueList.
 *  Utilise un cache localStorage + sync différentielle (?since=) pour
 *  limiter les données téléchargées sur les chargements successifs. */
export async function chargerHistorique() {
  const el = document.getElementById('historiqueList');
  if (!el) return;

  el.innerHTML = '<div class="hist-msg">Chargement…</div>';

  try {
    const cachedRecords = _loadCache();
    const since         = _loadSince();

    // Mode différentiel si on a déjà un cache : n'envoyer que les nouveaux
    const idToken = getIdToken();   // U7 — identité du compte
    const fetchExport = async (sinceTs) => {
      const url = GAS_URL + '?action=export'
        + (sinceTs ? '&since=' + encodeURIComponent(sinceTs) : '')
        + '&token=' + encodeURIComponent(APP_TOKEN)   // S6
        + (idToken ? '&idToken=' + encodeURIComponent(idToken) : '');   // U7
      const resp = await fetch(url, { redirect: 'follow' });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      return resp.json();
    };

    const diff = !!(since && cachedRecords.length);
    let data = await fetchExport(diff ? since : null);
    let allRecords;

    if (diff) {
      const incoming = data.records || [];
      // Fusion différentielle : n'ajouter que les enregistrements absents du
      // cache. Clé = sync_id si présent, SINON clé composite (date/km/litres/
      // station/type). Sans cette clé de repli, une ligne SANS sync_id était
      // ré-ajoutée à CHAQUE sync → doublon « fantôme » jamais supprimable.
      const existingIds  = new Set(
        cachedRecords.map(r => String(r.sync_id || r['sync_id'] || '')).filter(Boolean)
      );
      const existingKeys = new Set(cachedRecords.map(_recordKey));
      const newRecords = incoming.filter(r => {
        const sid = String(r.sync_id || r['sync_id'] || '');
        return sid ? !existingIds.has(sid) : !existingKeys.has(_recordKey(r));
      });
      // X76 — un sync_id déjà en cache revient s'il a été modifié ailleurs
      // (Modifié_le >= since côté GAS) : la version serveur remplace la locale.
      const majParSid = new Map(incoming
        .map(r => [String(r.sync_id || r['sync_id'] || ''), r])
        .filter(([sid]) => sid && existingIds.has(sid)));
      const base = majParSid.size
        ? cachedRecords.map(r => majParSid.get(String(r.sync_id || r['sync_id'] || '')) || r)
        : cachedRecords;
      allRecords = newRecords.length ? [...base, ...newRecords] : base;

      // S3 — suppression bidirectionnelle : purge les pleins effacés ailleurs
      // (Excel / autre client). Le serveur renvoie « deleted:[sync_id,…] ».
      const deletedIds = Array.isArray(data.deleted) ? data.deleted.map(String) : [];
      if (deletedIds.length) {
        const delSet = new Set(deletedIds);
        allRecords = allRecords.filter(
          r => !delSet.has(String(r.sync_id || r['sync_id'] || ''))
        );
      }

      // X75 — cache divergent des sync_id actifs du serveur → rechargement complet
      if (cacheDesynchronise(allRecords, data.ids)) {
        data = await fetchExport(null);
        allRecords = data.records || [];
      }
    } else {
      // Chargement complet (premier démarrage ou cache absent)
      allRecords = data.records || [];
    }

    // Anti-fantôme (bug 01/01/1970) : écarter les lignes d'en-tête dupliquées et
    // les dates epoch qui survivent dans le cache malgré le filtre serveur (GAS),
    // AVANT persistance et affichage.
    allRecords = allRecords.filter(estPleinValide);

    // Mettre à jour le cache et le timestamp de dernière sync
    _saveCache(allRecords);
    _saveSince(new Date().toISOString());
    allRecords = _sansSupprimes(allRecords);

    if (!allRecords.length) {
      el.innerHTML = '<div class="hist-msg">Aucun plein enregistré.</div>';
      _lastRecord = null;
      _allRecords = [];
      return;
    }

    _allRecords = allRecords;

    // Tri descendant par Horodatage, puis N premiers
    const recent = allRecords
      .slice()
      .sort((a, b) => (b.Horodatage || '').localeCompare(a.Horodatage || ''))
      .slice(0, RECENT_COUNT);

    _lastRecord = recent[0];
    el.innerHTML = _renderItems(recent);
    renderStationsCard();

    // W32 — Rafraîchir l'historique complet s'il est ouvert
    const fullCard = document.getElementById('histoireFullCard');
    if (fullCard && !fullCard.hidden) {
      renderFullHistory(
        document.getElementById('histVehFilter')?.value || '',
        document.getElementById('histTypeFilter')?.value || ''
      );
    }
  } catch (e) {
    // Fallback : afficher le cache local en cas d'erreur réseau
    const cached = _sansSupprimes(_loadCache());
    if (cached.length) {
      _allRecords = cached;
      const recent = cached
        .slice()
        .sort((a, b) => (b.Horodatage || '').localeCompare(a.Horodatage || ''))
        .slice(0, RECENT_COUNT);
      _lastRecord = recent[0];
      el.innerHTML = _renderItems(recent);
      renderStationsCard();
    } else {
      el.innerHTML = '<div class="hist-msg err">Erreur — ' + (e.message || 'réseau') + '</div>';
      _lastRecord = null;
      _allRecords = [];
    }
  }
}

/** Retourne tous les enregistrements GS. */
export function getAllRecords() {
  return _allRecords;
}

/** W92 — Retrouve un enregistrement par sa clé stable (_recordKey), ou null. */
export function getRecordByKey(key) {
  if (!key) return null;
  return _allRecords.find(r => _recordKey(r) === key) || null;
}

/** W92 — Applique une modification à un enregistrement du cache (édition d'un
 *  plein) : fusionne `patch`, persiste le cache, invalide la conso mémoïsée et
 *  réaffiche les listes. Utilisé après un updatePlein serveur réussi ET pour les
 *  pleins purement locaux (sans sync_id). */
export function updateLocalRecord(record, patch) {
  if (!record || !patch) return false;
  Object.assign(record, patch);
  _persister();
  _consoSrc = null;   // force le recalcul de la conso plein-à-plein
  _renderLists();
  return true;
}

/** U5 — Résumé du plein le plus récent pour la tuile « reprendre » de l'accueil.
 *  Lit la mémoire vive si disponible, sinon le cache localStorage (fonctionne
 *  donc avant même le 1er chargement réseau). Retourne null si aucun plein. */
export function getLastRecordSummary() {
  let r = _lastRecord;
  if (!r) {
    const cached = _sansSupprimes(_loadCache());
    if (!cached.length) return null;
    r = cached.slice().sort((a, b) => (b.Horodatage || '').localeCompare(a.Horodatage || ''))[0];
  }
  if (!r) return null;
  const litres = Number(r['Nb. Litres'] || 0);
  const prix   = Number(r['Prix €/L']   || 0);
  return {
    date:    fmtDate(r.Date || r.Horodatage),
    station: String(r['Station essence'] || '—').slice(0, 40),
    type:    String(r.Type || ''),
    litres,
    prix,
    total:   litres * prix,
  };
}

/** Retourne le km maximum enregistré pour un véhicule donné. */
export function getMaxKmForVehicule(vehiculeNom) {
  if (!_allRecords.length) return null;
  const filtered = vehiculeNom
    ? _allRecords.filter(r => (r['Véhicule'] || r['Vehicule'] || '') === vehiculeNom)
    : _allRecords;
  if (!filtered.length) return null;
  const kms = filtered
    .map(r => Number(r['Km compteur'] || 0))
    .filter(n => isFinite(n) && n > 0);
  return kms.length ? Math.max(...kms) : null;
}

/** Pré-remplit le formulaire avec le dernier plein. */
export function dupliquerDernier() {
  if (!_lastRecord) {
    showFeedback('error', 'Rien à dupliquer', 'Chargez l\'historique d\'abord (bouton ↻).');
    return;
  }

  const r = _lastRecord;

  ['fKm', 'fLitres', 'fPrix'].forEach(id => {
    const el = document.getElementById(id);
    if (el) { el.value = ''; el.classList.remove('autofilled'); }
  });
  const partiel = document.getElementById('fPartiel');
  if (partiel) partiel.checked = false;

  const veh = r['Véhicule'] || r['Vehicule'] || '';
  if (veh) setSelectValue('vehiculeSel', veh);

  const label = r.Type;
  const typeKey = Object.keys(FUEL_CONFIG).find(k => FUEL_CONFIG[k].label === label);
  if (typeKey && typeof window.setType === 'function') window.setType(typeKey);

  const station = r['Station essence'];
  if (station) {
    const sel = document.getElementById('stationSel');
    if (sel) {
      const matches = Array.from(sel.options).some(o => o.value === station);
      if (matches) {
        sel.value = station;
      } else {
        sel.value = '__autre';
        const fa = document.getElementById('fAutre');
        if (fa) fa.value = station;
      }
      sel.dispatchEvent(new Event('change'));
    }
  }

  showFeedback('success', 'Plein pré-rempli ✓',
    'Vérifiez le véhicule, le type et la station — puis saisissez km / litres / prix.');
}

// ═══════════════════════════════════════
//  W32 — Historique complet + filtres
// ═══════════════════════════════════════

/** Affiche ou masque la carte historique complet. */
export function voirTout() {
  const card = document.getElementById('histoireFullCard');
  if (!card) return;

  if (!card.hidden) {
    card.hidden = true;
    return;
  }

  // Peupler le filtre véhicules
  const vehSel = document.getElementById('histVehFilter');
  if (vehSel) {
    const vehs = [...new Set(_allRecords
      .map(r => r['Véhicule'] || r['Vehicule'] || '')
      .filter(Boolean)
    )].sort();
    vehSel.innerHTML = '<option value="">Tous les véhicules</option>'
      + vehs.map(v => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join('');
    if (state.currentVehiculeNom) vehSel.value = state.currentVehiculeNom;
  }

  // Peupler le filtre type carburant
  const typeSel = document.getElementById('histTypeFilter');
  if (typeSel) {
    const types = [...new Set(_allRecords.map(r => r.Type || '').filter(Boolean))].sort();
    typeSel.innerHTML = '<option value="">Tous les carburants</option>'
      + types.map(t => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('');
  }

  renderFullHistory(vehSel?.value || '', typeSel?.value || '');

  card.hidden = false;
  card.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** Applique les filtres véhicule/carburant et trie du plus récent au plus ancien. */
function _filteredRecords(vehFilter, typeFilter) {
  let filtered = _allRecords
    .slice()
    .sort((a, b) => (b.Horodatage || '').localeCompare(a.Horodatage || ''));
  if (vehFilter)
    filtered = filtered.filter(r => (r['Véhicule'] || r['Vehicule'] || '') === vehFilter);
  if (typeFilter)
    filtered = filtered.filter(r => (r.Type || '') === typeFilter);
  return filtered;
}

/** Génère la liste filtrée dans #histoireFullList. */
export function renderFullHistory(vehFilter, typeFilter) {
  const listEl  = document.getElementById('histoireFullList');
  const countEl = document.getElementById('histFullCount');
  if (!listEl) return;

  if (!_allRecords.length) {
    listEl.innerHTML = '<div class="hist-msg">Aucun plein enregistré.</div>';
    if (countEl) countEl.textContent = '';
    return;
  }

  const filtered = _filteredRecords(vehFilter, typeFilter);

  if (!filtered.length) {
    listEl.innerHTML = '<div class="hist-msg">Aucun plein correspondant au filtre.</div>';
    if (countEl) countEl.textContent = '';
    return;
  }

  if (countEl) countEl.textContent = filtered.length + ' plein' + (filtered.length > 1 ? 's' : '');
  listEl.innerHTML = _renderItems(filtered);
}

/**
 * W32 — Câble les filtres et le bouton fermer de l'historique complet.
 * Appelée une seule fois depuis main.js.
 */
export function initHistoireFilters() {
  document.getElementById('histVehFilter')?.addEventListener('change', () => {
    renderFullHistory(
      document.getElementById('histVehFilter').value,
      document.getElementById('histTypeFilter')?.value || ''
    );
  });
  document.getElementById('histTypeFilter')?.addEventListener('change', () => {
    renderFullHistory(
      document.getElementById('histVehFilter')?.value || '',
      document.getElementById('histTypeFilter').value
    );
  });
  document.getElementById('histFullCloseBtn')?.addEventListener('click', () => {
    const card = document.getElementById('histoireFullCard');
    if (card) card.hidden = true;
  });
}

/* ═══════════════════════════════════════
   W25 / W54 — Export CSV de l'historique
   (vue filtrée OU tout l'historique · séparateur ; ou , au choix)
   ═══════════════════════════════════════ */

const CSV_COLS = [
  ['Date',          r => isoDate(r.Date || r.Horodatage)],
  ['Horodatage',    r => String(r.Horodatage || '')],
  ['Véhicule',      r => r['Véhicule'] || r['Vehicule'] || ''],
  ['Type',          r => r.Type || ''],
  ['Km compteur',   (r, dc) => _num(r['Km compteur'], dc)],
  ['Litres',        (r, dc) => _num(r['Nb. Litres'], dc)],
  ['Prix €/L',      (r, dc) => _num(r['Prix €/L'], dc)],
  ['Total €',       (r, dc) => _num(((Number(r['Nb. Litres']) || 0) * (Number(r['Prix €/L']) || 0)).toFixed(2), dc)],
  ['Station',       r => r['Station essence'] || ''],
];

/**
 * Nombre pour CSV.
 *  decimalComma=true  → virgule décimale (Excel FR, séparateur ';')
 *  decimalComma=false → point décimal (tableurs anglo-saxons, séparateur ',')
 * Retourne '' si vide.
 */
function _num(v, decimalComma) {
  const n = Number(v);
  const raw = (!isFinite(n) || n === 0)
    ? (v == null || v === '' ? '' : String(v))
    : String(n);
  return decimalComma ? raw.replace('.', ',') : raw;
}

/** Échappe une cellule CSV (guillemets si séparateur, guillemet ou saut de ligne). */
function _csvCell(v, sep) {
  const s = String(v == null ? '' : v);
  const re = new RegExp('["\\n\\r' + sep.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ']');
  return re.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/**
 * Construit le contenu CSV (sans BOM) à partir d'une liste d'enregistrements.
 * @param {Array} records
 * @param {string} [sep=';'] séparateur de colonnes (';' Excel FR, ',' anglo)
 * Quand sep=',', les décimales utilisent le point (sinon ambiguïté avec la virgule).
 */
export function buildHistoriqueCSV(records, sep = ';') {
  const decimalComma = sep !== ',';
  const header = CSV_COLS.map(c => _csvCell(c[0], sep)).join(sep);
  const lines = records.map(r => CSV_COLS.map(c => _csvCell(c[1](r, decimalComma), sep)).join(sep));
  return [header, ...lines].join('\r\n');
}

/** Séparateur CSV choisi dans l'UI (#csvSepSel), défaut ';' (Excel FR). */
function _csvSep() {
  const v = document.getElementById('csvSepSel')?.value;
  return v === ',' ? ',' : ';';
}

/** Génère le Blob CSV et déclenche le téléchargement (BOM UTF-8). */
function _downloadCSV(records, suffix) {
  const csv = '﻿' + buildHistoriqueCSV(records, _csvSep());
  const stamp = isoDate(new Date().toISOString());
  const name = `suivi-conso-carburant-historique${suffix ? '-' + suffix : ''}-${stamp}.csv`;
  try {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showFeedback('success', 'Export CSV ✓', `${records.length} plein(s) exporté(s) — ${name}`);
  } catch (e) {
    showFeedback('error', 'Export impossible', e.message || 'erreur navigateur');
  }
}

/**
 * W25 — Exporte la vue filtrée courante de l'historique complet en .csv.
 * Lit les filtres véhicule/carburant actifs + le séparateur choisi (W54).
 */
export function exportHistoriqueCSV() {
  if (!_allRecords.length) {
    showFeedback('error', 'Rien à exporter', 'Chargez l\'historique d\'abord (bouton ↻).');
    return;
  }
  const vehFilter  = document.getElementById('histVehFilter')?.value || '';
  const typeFilter = document.getElementById('histTypeFilter')?.value || '';
  const records = _filteredRecords(vehFilter, typeFilter);
  if (!records.length) {
    showFeedback('error', 'Aucun plein', 'Aucun enregistrement ne correspond aux filtres actifs.');
    return;
  }
  _downloadCSV(records, 'filtre');
}

/**
 * W54 — Exporte TOUT l'historique (sans tenir compte des filtres), trié du
 * plus récent au plus ancien. Séparateur choisi via #csvSepSel.
 */
export function exportHistoriqueAllCSV() {
  if (!_allRecords.length) {
    showFeedback('error', 'Rien à exporter', 'Chargez l\'historique d\'abord (bouton ↻).');
    return;
  }
  const records = _allRecords
    .slice()
    .sort((a, b) => (b.Horodatage || '').localeCompare(a.Horodatage || ''));
  _downloadCSV(records, 'complet');
}

/** W54 — Persiste le choix de séparateur CSV (#csvSepSel) et le restaure. */
export function initCsvSepSetting() {
  const el = document.getElementById('csvSepSel');
  if (!el) return;
  try {
    const saved = localStorage.getItem(CSV_SEP_KEY);
    if (saved === ',' || saved === ';') el.value = saved;
  } catch { /* navigation privée */ }
  el.addEventListener('change', () => {
    try { localStorage.setItem(CSV_SEP_KEY, el.value === ',' ? ',' : ';'); }
    catch { /* quota */ }
  });
}

/* ═══════════════════════════════════════
   W26 — Web Share API
   ═══════════════════════════════════════ */

/**
 * Câble le bouton "Partager" sur les entrées historique (délégation d'événements).
 * Si l'API navigator.share n'est pas disponible, masque tous les boutons via CSS.
 */
export function initHistoireShare() {
  if (!('share' in navigator)) {
    document.body.classList.add('no-share');
    return;
  }

  const handler = async (e) => {
    const btn = e.target.closest('.hist-share');
    if (!btn) return;
    const { shareLitres, sharePrix, shareStation, shareDate, shareType } = btn.dataset;
    try {
      await navigator.share({
        title: 'Plein carburant',
        text:  `${shareType} · ${shareLitres} L à ${sharePrix} €/L — ${shareStation} (${shareDate})`,
      });
    } catch (err) {
      if (err.name !== 'AbortError') console.warn('Share failed:', err);
    }
  };

  document.getElementById('historiqueList')?.addEventListener('click', handler);
  document.getElementById('histoireFullList')?.addEventListener('click', handler);
}

/* ═══════════════════════════════════════
   Suppression d'un plein (UI + GoogleSheet)
   ═══════════════════════════════════════ */

/** Réaffiche les 10 derniers pleins + l'historique complet ouvert. */
function _renderLists() {
  const el = document.getElementById('historiqueList');
  if (el) {
    if (!_allRecords.length) {
      el.innerHTML = '<div class="hist-msg">Aucun plein enregistré.</div>';
      _lastRecord = null;
    } else {
      const recent = _allRecords
        .slice()
        .sort((a, b) => (b.Horodatage || '').localeCompare(a.Horodatage || ''))
        .slice(0, RECENT_COUNT);
      _lastRecord = recent[0];
      el.innerHTML = _renderItems(recent);
    }
  }
  renderStationsCard();

  const fullCard = document.getElementById('histoireFullCard');
  if (fullCard && !fullCard.hidden) {
    renderFullHistory(
      document.getElementById('histVehFilter')?.value || '',
      document.getElementById('histTypeFilter')?.value || ''
    );
  }
}

/** Applique une nouvelle liste (suppression ou restauration), l'enregistre et prévient l'app. */
function _majListe(records) {
  _allRecords = records;
  _persister();
  _renderLists();
  window.dispatchEvent(new window.CustomEvent('pleins-modifies'));
}

/** Remet en place un plein dont la suppression est annulée ou refusée. */
function _restaurer(records) {
  const presents = new Set(_allRecords.map(r => String(r.sync_id || '')).filter(Boolean));
  _majListe([..._allRecords, ...records.filter(r => !presents.has(String(r.sync_id || '')))]);
}

function _annulerSuppression(sid) {
  const entree = retirerSuppression(sid);
  if (entree) { _restaurer(entree.records); return; }
  // Un autre onglet de l'app a envoyé la suppression entre-temps.
  showFeedback('error', 'Annulation impossible', 'Ce plein est déjà supprimé du Google Sheet.');
}

/** Fin du délai : envoie la suppression. En cas d'échec, le plein revient dans la liste. */
async function _validerSuppression(sid) {
  if (!getSuppressions().some(e => e.sync_id === sid)) return;   // annulée ou envoyée par un autre onglet
  try {
    if (authEnabled() && !isAuthed()) throw new Error('session expirée, reconnectez-vous puis recommencez.');
    await envoyerSuppression(sid);
    _envoyees.add(sid);
    retirerSuppression(sid);
    _persister();
    window.dispatchEvent(new window.CustomEvent('pleins-modifies', { detail: { envoye: true } }));
  } catch (err) {
    const entree = retirerSuppression(sid);
    if (entree) _restaurer(entree.records);
    showFeedback('error', 'Suppression échouée', 'Le plein est remis dans la liste : ' + (err.message || 'erreur réseau'));
  }
}

/** Suppressions laissées en attente à la fermeture de l'app : envoyées une fois connecté. */
function _reprendreSuppressions() {
  if (authEnabled() && !isAuthed()) {
    window.addEventListener('auth-changed', _reprendreSuppressions, { once: true });
    return;
  }
  getSuppressions().forEach(e =>
    setTimeout(() => _validerSuppression(e.sync_id), Math.max(0, e.ts + DELAI_ANNULATION_MS - Date.now())));
}

/**
 * Câble le bouton "Supprimer" 🗑️ sur les entrées historique (délégation d'événements).
 * Le plein quitte la liste tout de suite ; l'ordre de suppression (action=deletePlein
 * via sync_id) ne part qu'à la fin du délai d'annulation (W127, js/suppression.js).
 */
export function initHistoireDelete() {
  const handler = (e) => {
    const btn = e.target.closest('.hist-delete');
    if (!btn) return;

    const sid    = String(btn.dataset.syncId || '');
    const rowKey = String(btn.dataset.rowKey || '');

    if (!window.confirm('Supprimer ce plein ?\nVous aurez ' + DELAI_ANNULATION_MS / 1000 + ' secondes pour annuler.')) return;

    // Plein SANS sync_id : ligne purement locale (jamais synchronisée, ou doublon
    // fantôme du cache). Le serveur ne la connaît pas → rien à envoyer.
    const vise    = r => (sid ? String(r.sync_id || '') === sid : _recordKey(r) === rowKey);
    const retires = _allRecords.filter(vise);
    if (!retires.length) return;
    if (sid) {
      try { ajouterSuppression(sid, retires); }
      catch { showFeedback('error', 'Suppression impossible', 'Le stockage de cet appareil est plein.'); return; }
    }
    _majListe(_allRecords.filter(r => !vise(r)));

    proposerAnnulation('Plein du ' + fmtDate(retires[0].Date || retires[0].Horodatage) + ' supprimé', {
      onAnnuler: () => (sid ? _annulerSuppression(sid) : _restaurer(retires)),
      onFin:     () => { if (sid) _validerSuppression(sid); },
    });
  };

  document.getElementById('historiqueList')?.addEventListener('click', handler);
  document.getElementById('histoireFullList')?.addEventListener('click', handler);
  initBandeauAnnulation();
  // persisted : page gardée en mémoire par le navigateur, le délai reprendra au retour.
  window.addEventListener('pagehide', e => { if (!e.persisted) envoyerAvantFermeture(); });
  _reprendreSuppressions();
}

/* ═══════════════════════════════════════
   W92 — Édition d'un plein (déclencheur UI)
   ═══════════════════════════════════════ */

/** Émet la demande d'édition d'un plein (traitée par main.js → beginEditPlein). */
function _requestEdit(item) {
  if (!item) return;
  const rowKey = String(item.dataset.rowKey || '');
  if (!rowKey) return;
  window.dispatchEvent(new window.CustomEvent('plein-edit-request', { detail: { rowKey } }));
}

/**
 * W92 — Câble l'ouverture de l'édition sur les deux listes :
 *  • clic sur le bouton ✏️ « Modifier » (dans le tiroir d'actions) ;
 *  • tap / clic sur le corps de la ligne (sauf juste après un swipe, ou quand
 *    le tiroir est ouvert → le tap le referme, géré par histSwipe).
 */
export function initHistoireEdit() {
  const handler = (e) => {
    const editBtn = e.target.closest('.hist-edit');
    if (editBtn) { _requestEdit(editBtn.closest('.hist-item')); return; }

    const content = e.target.closest('.hist-swipe-content');
    if (!content) return;
    const item = content.closest('.hist-item');
    if (!item) return;
    // Tiroir ouvert : le tap sert à refermer (histSwipe le gère) → pas d'édition.
    if (item.classList.contains('open')) { item.classList.remove('open'); return; }
    // Clic « fantôme » qui suit un swipe-drag → ignoré (drapeau posé par histSwipe).
    if (item.dataset.swiped === '1') { item.dataset.swiped = ''; return; }
    _requestEdit(item);
  };
  // Accès clavier (desktop / lecteurs d'écran) : Entrée ou Espace sur la ligne.
  const keyHandler = (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const content = e.target.closest('.hist-swipe-content');
    if (!content) return;
    e.preventDefault();
    _requestEdit(content.closest('.hist-item'));
  };

  ['historiqueList', 'histoireFullList'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('click', handler);
    el.addEventListener('keydown', keyHandler);
  });
}

/* ─── Helpers ─── */
function setSelectValue(id, value) {
  const sel = document.getElementById(id);
  if (!sel) return;
  const matches = Array.from(sel.options).some(o => o.value === value);
  if (matches) {
    sel.value = value;
    sel.dispatchEvent(new Event('change'));
  }
}

/** Médiane d'un tableau de nombres (0 si vide). */
function _median(vals) {
  if (!vals.length) return 0;
  const s = [...vals].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/* ─── Conso L/100 km par plein : règle commune de js/conso.js (plein à plein) ───
   Seul un plein complet a une conso ; elle couvre les pleins partiels qui le
   précèdent. Chaque mesure reçoit un niveau couleur RELATIF à la médiane des mesures
   du même véhicule et du même carburant BRÛLÉ :
     • 'eco'  (vert)   conso ≤ médiane × 0,95 : plein économe ;
     • 'mid'  (orange) conso dans ±5 % de la médiane : normal ;
     • 'high' (rouge)  conso ≥ médiane × 1,05 : plein gourmand ;
     • null            moins de 3 mesures, ou plusieurs carburants mélangés.
   Renvoie une Map(record → { conso, level, partiels }) keyée par IDENTITÉ d'objet (les
   mêmes références circulent de _allRecords vers renderItem). */
export function computeConsoByFill(records) {
  const map = new Map(), groupes = new Map();
  mesuresConso(records).forEach(m => {
    const cle = m.veh + '|' + m.carburant;
    if (!groupes.has(cle)) groupes.set(cle, []);
    groupes.get(cle).push(m);
  });
  groupes.forEach(groupe => {
    const med = groupe.length >= 3 && groupe[0].carburant !== 'MIXTE'
      ? _median(groupe.map(m => m.conso)) : 0;
    groupe.forEach(({ ref, conso, partiels }) => {
      let level = null;
      if (med > 0) {
        if (conso <= med * 0.95)      level = 'eco';
        else if (conso >= med * 1.05) level = 'high';
        else                          level = 'mid';
      }
      map.set(ref, { conso, level, partiels });
    });
  });
  return map;
}

/** Conso L/100 d'un plein (undefined si non calculable). Recalcule la map une
 *  seule fois par changement de _allRecords (comparaison de référence). */
function _consoFor(r) {
  if (_consoSrc !== _allRecords) { _consoByKey = computeConsoByFill(_allRecords); _consoSrc = _allRecords; }
  return _consoByKey.get(r);
}

/** W93 — Injecte le calcul d'économie par plein (statsParams.computeEcoByFill).
 *  Injection plutôt qu'import : statsParams importe déjà ce module (cycle évité). */
export function setEcoProvider(fn) {
  _ecoProvider = typeof fn === 'function' ? fn : null;
}

/** Rend une liste de pleins ; recalcule d'abord les économies (les réglages de
 *  référence — carburant, surconso, écart — ont pu changer depuis le dernier rendu). */
function _renderItems(list) {
  try { _ecoByRec = _ecoProvider ? _ecoProvider(_allRecords) : new Map(); }
  catch { _ecoByRec = new Map(); }
  return list.map(renderItem).join('');
}

/** W93 — Badge « économie vs carburant de référence » d'un plein E85 ('' sinon). */
function ecoHtml(r) {
  const e = _ecoByRec.get(r);
  if (!e || !isFinite(e.eco)) return '';
  const pos = e.eco >= 0;
  const val = Math.abs(e.eco).toFixed(2).replace('.', ',');
  const ref = escapeHtml(e.ref);
  return `<div class="hist-eco ${pos ? 'pos' : 'neg'}"><span title="${pos ? 'Économie' : 'Surcoût'} de ce plein E85 par rapport au ${ref}, à distance parcourue égale (surconsommation E85 incluse)">💶 ${pos ? '+' : '−'}${val} € vs ${ref}</span>${surcHtml(e)}</div>`;
}

/** Surconso E85 du plein vs la surconso moyenne du véhicule ('' si non mesurable).
 *  Couleur : ±2 points autour de la moyenne = neutre, au-dessus = rouge, en dessous = vert. */
function surcHtml(e) {
  if (!isFinite(e.surc) || !isFinite(e.surcMoy)) return '';
  const pct = s => (s >= 0 ? '+' : '−') + Math.round(Math.abs(s) * 100) + ' %';
  const d = e.surc - e.surcMoy;
  const lvl = d > 0.02 ? 'high' : d < -0.02 ? 'low' : 'mid';
  return `<span class="hist-surc ${lvl}" title="Surconsommation de ce plein E85 vs ${escapeHtml(e.ref)} (conso depuis le plein précédent), comparée à la surconsommation moyenne du véhicule">🔥 ${pct(e.surc)} vs moy. ${pct(e.surcMoy)}</span>`;
}

function renderItem(r) {
  const icon    = iconForType(r.Type);
  const date    = fmtDate(r.Date || r.Horodatage);
  const km      = fmtKm(r['Km compteur']);
  const litres  = Number(r['Nb. Litres'] || 0).toFixed(2);
  const prix    = Number(r['Prix €/L']   || 0).toFixed(3);
  const total   = (Number(litres) * Number(prix)).toFixed(2);
  const station = String(r['Station essence'] || '—').slice(0, 40);
  const brand   = brandInfo(r['Station essence']);   // W65 — icône enseigne (+ log inconnues)
  const type    = escapeHtml(r.Type || '');
  const syncId  = String(r.sync_id || '');
  const rowKey  = _recordKey(r);
  const secteur = sectorDeltaHtml(r);   // W38 — écart vs moins cher du secteur
  const c       = _consoFor(r);         // { conso, level, partiels } du plein complet, ou undefined
  const consoHtml = (c && c.conso != null)
    ? ` · <span class="hist-conso${c.level ? ' ' + c.level : ''}" title="Consommation depuis le plein complet précédent (${c.conso.toFixed(1)} L/100 km${c.partiels ? ', pleins partiels compris' : ''})${c.level === 'eco' ? ' — économe vs vos pleins de ce carburant' : c.level === 'high' ? ' — gourmand vs vos pleins de ce carburant' : c.level === 'mid' ? ' — dans la normale de ce carburant' : ''}">${c.conso.toFixed(1)} L/100</span>`
    : consoEstPartiel(r['Plein partiel'])
      ? ' · <span class="hist-partiel" title="Réservoir non rempli : ces litres sont comptés dans la conso du prochain plein complet">partiel</span>'
      : '';

  // Tiroir d'actions révélé par swipe-gauche (iOS-style) : Modifier / Partager /
  // Supprimer. La poubelle est rendue pour TOUTES les lignes : avec sync_id →
  // suppression serveur ; sans sync_id (plein local / doublon fantôme) → purge
  // locale du cache. Idem pour l'édition (updatePlein serveur ou cache local).
  return `
    <div class="hist-item" data-sync-id="${escapeHtml(syncId)}" data-row-key="${escapeHtml(rowKey)}">
      <div class="hist-drawer">
        <button class="hist-edit" type="button" aria-label="Modifier ce plein">✏️</button>
        <button class="hist-share" type="button"
          data-share-litres="${litres}"
          data-share-prix="${prix}"
          data-share-station="${escapeHtml(station)}"
          data-share-date="${date}"
          data-share-type="${type}"
          aria-label="Partager ce plein">📤</button>
        <button class="hist-delete" type="button"
          data-sync-id="${escapeHtml(syncId)}"
          data-row-key="${escapeHtml(rowKey)}"
          aria-label="Supprimer ce plein">🗑️</button>
      </div>
      <div class="hist-swipe-content" role="button" tabindex="0" aria-label="Modifier ce plein — ${date}">
        <div class="hist-row1">
          <span class="hist-icon">${icon}</span>
          <span class="hist-date">${date}</span>
          <span class="hist-total">${total} €</span>
        </div>
        <div class="hist-row2">
          <span>${litres} L · ${prix} €/L</span>
          <span class="hist-km">${km} km${consoHtml}</span>
        </div>
        <div class="hist-row3">
          <img class="brand-ico" src="${escapeHtml(brand.icon)}" alt="${escapeHtml(brand.label || 'Station')}" width="18" height="18" loading="lazy" decoding="async">
          <span>${escapeHtml(station)}</span>
        </div>
        ${ecoHtml(r)}
        ${secteur}
      </div>
    </div>
  `;
}

/* ─── W38 — date ISO (yyyy-mm-dd) d'un enregistrement ─── */
function isoDate(s) {
  if (!s) return '';
  const d = new Date(String(s).replace(' ', 'T'));
  if (isNaN(d)) return String(s).slice(0, 10);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0')
  ].join('-');
}

/* ─── W38 — ligne « payé X €/L de plus que le moins cher du secteur ce jour-là » ───
   Affichée uniquement pour les pleins E85, quand le snapshot du secteur du jour
   existe (relevé quotidien ~7h) et que le prix payé dépasse le mini du secteur. */
function sectorDeltaHtml(r) {
  const t = String(r.Type || '').toLowerCase();
  const isE85 = t.includes('e85') || t.includes('ethanol');
  if (!isE85) return '';

  const paid = Number(r['Prix €/L'] || 0);
  if (!isFinite(paid) || paid <= 0) return '';

  const min = getSectorMinForDate(isoDate(r.Date || r.Horodatage));
  if (min == null || !isFinite(min) || min <= 0) return '';

  const delta = paid - min;
  if (delta > 0.0005) {
    return `<div class="hist-secteur over">💸 +${delta.toFixed(3)} €/L vs le moins cher du secteur (${min.toFixed(3)} €/L)</div>`;
  }
  // Payé au prix du secteur (ou mieux) → petit encouragement
  return `<div class="hist-secteur best">✅ Au meilleur prix du secteur (${min.toFixed(3)} €/L)</div>`;
}

/** W38 — Re-rend les listes d'historique (sans refetch), p.ex. quand les
 *  prix secteur viennent d'arriver. */
export function rerenderHistorique() {
  if (_allRecords.length) _renderLists();
}

function iconForType(type) {
  if (!type) return '⛽';
  const t = String(type).toLowerCase();
  if (t.includes('e85') || t.includes('ethanol')) return '🌿';
  if (t.includes('98'))                            return '💧';
  if (t.includes('e10'))                           return '🟢';
  if (t.includes('95'))                            return '🔵';
  if (t.includes('gazole') || t.includes('diesel')) return '⚫';
  if (t.includes('gpl'))                            return '🟡';
  return '⛽';
}

function fmtDate(s) {
  if (!s) return '—';
  const d = new Date(String(s).replace(' ', 'T'));
  if (isNaN(d)) return String(s).slice(0, 10);
  return [
    String(d.getDate()).padStart(2, '0'),
    String(d.getMonth() + 1).padStart(2, '0'),
    d.getFullYear()
  ].join('/');
}

function fmtKm(km) {
  const n = Number(km);
  if (!isFinite(n)) return '—';
  return n.toLocaleString('fr-FR');
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
