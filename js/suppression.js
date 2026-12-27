/* ═══════════════════════════════════════════════════════════════════════
   suppression.js : W127 · Suppressions de pleins en attente d'envoi

   Le serveur ne sait pas retirer la marque « Supprimé » d'une ligne. L'ordre de
   suppression ne part donc qu'à la fin du délai d'annulation : annuler ne touche
   ni au Google Sheet ni à Excel, et le plein garde son sync_id.

   La liste d'attente est enregistrée sur l'appareil : si l'app est fermée avant
   la fin du délai, la suppression est envoyée à la fermeture, puis confirmée à
   l'ouverture suivante (deletePlein est sans effet sur un plein déjà supprimé).
   ═══════════════════════════════════════════════════════════════════════ */
import { GAS_URL, APP_TOKEN, SUPPR_ATTENTE_KEY } from './config.js';
import { getIdToken } from './auth.js';

export const DELAI_ANNULATION_MS = 10000;

/* ─── Liste d'attente : [{ sync_id, ts, records }] ─── */
export function getSuppressions() {
  try {
    const l = JSON.parse(localStorage.getItem(SUPPR_ATTENTE_KEY) || '[]');
    return Array.isArray(l) ? l.filter(e => e && e.sync_id && Array.isArray(e.records)) : [];
  } catch { return []; }
}

/** Lève si le stockage est plein : l'appelant ne doit alors rien masquer. */
export function ajouterSuppression(syncId, records) {
  const reste = getSuppressions().filter(e => e.sync_id !== syncId);
  localStorage.setItem(SUPPR_ATTENTE_KEY,
    JSON.stringify([...reste, { sync_id: syncId, ts: Date.now(), records }]));
}

/** Retire une suppression de l'attente et la renvoie (null si elle n'y est plus). */
export function retirerSuppression(syncId) {
  const liste = getSuppressions();
  const entree = liste.find(e => e.sync_id === syncId) || null;
  if (entree) localStorage.setItem(SUPPR_ATTENTE_KEY, JSON.stringify(liste.filter(e => e !== entree)));
  return entree;
}

/* ─── Envoi ─── */
function _requete(syncId, options) {
  return fetch(GAS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action: 'deletePlein', sync_id: syncId, token: APP_TOKEN, idToken: getIdToken() }),
    redirect: 'follow',
    ...options,
  });
}

/** Supprime le plein côté serveur ; lève si le serveur refuse ou ne répond pas. */
export async function envoyerSuppression(syncId) {
  const resp = await _requete(syncId);
  if (!resp.ok) throw new Error('HTTP ' + resp.status);
  const result = await resp.json().catch(() => ({}));
  if (result && result.success === false) throw new Error(result.error || 'suppression refusée');
}

/** Page fermée pendant le délai : envoi sans attendre la réponse. */
export function envoyerAvantFermeture() {
  getSuppressions().forEach(e => { _requete(e.sync_id, { keepalive: true }).catch(() => {}); });
}

/* ─── Bandeau « Plein supprimé · Annuler » ─── */
let _timer = null;
let _enCours = null;   // { onAnnuler, onFin } du bandeau affiché

function _fermer() {
  clearTimeout(_timer);
  const b = _enCours;
  _enCours = null;
  const box = document.getElementById('pleinUndo');
  if (box) box.hidden = true;
  return b;
}

/** Affiche le bandeau ; une suppression encore affichée est validée tout de suite. */
export function proposerAnnulation(texte, { onAnnuler, onFin }) {
  _fermer()?.onFin();
  _enCours = { onAnnuler, onFin };
  const box = document.getElementById('pleinUndo');
  const msg = document.getElementById('pleinUndoMsg');
  if (msg) msg.textContent = texte;
  if (box) box.hidden = false;
  document.getElementById('pleinUndoBtn')?.focus({ preventScroll: true });
  _timer = setTimeout(() => _fermer()?.onFin(), DELAI_ANNULATION_MS);
}

export function initBandeauAnnulation() {
  document.getElementById('pleinUndoBtn')?.addEventListener('click', () => _fermer()?.onAnnuler());
}
