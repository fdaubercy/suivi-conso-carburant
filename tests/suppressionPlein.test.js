// @vitest-environment jsdom
/** Tests W127 : annuler la suppression d'un plein (js/suppression.js + js/historique.js). */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const DELAI = 10000;
const rec = (sync_id, date, extra = {}) => ({
  sync_id, Date: date + ' 00:00:00', Horodatage: date + ' 12:00:00',
  Type: 'SuperEthanol E85', 'Km compteur': 1000, 'Nb. Litres': 15, 'Prix €/L': 0.85,
  'Station essence': 'Station test', 'Véhicule': 'Test', ...extra,
});
const pleins = () => [rec('a', '2026-09-01'), rec('b', '2026-09-10')];

let H, C, S, appels, reponseDelete, exportServeur, auth;

const suppressionsEnvoyees = () => appels.filter(a => a.body?.action === 'deletePlein');
const ids = () => H.getAllRecords().map(r => r.sync_id).sort();
const idsCache = () => JSON.parse(localStorage.getItem(C.HIST_CACHE_KEY)).map(r => r.sync_id).sort();
const poubelle = sid => document.querySelector(`#historiqueList .hist-delete[data-sync-id="${sid}"]`);
const bandeau = () => document.getElementById('pleinUndo');
const annuler = () => document.getElementById('pleinUndoBtn').click();

/** (Re)démarre l'app : modules neufs, stockage conservé. */
async function demarrer() {
  vi.resetModules();
  document.body.innerHTML = `<div id="feedback"></div><div id="historiqueList"></div>
    <div id="pleinUndo" hidden><span id="pleinUndoMsg"></span><button id="pleinUndoBtn"></button></div>`;
  vi.doMock('../js/auth.js', async (orig) => ({
    ...await orig(), authEnabled: () => true, isAuthed: () => auth, getIdToken: () => (auth ? 'jeton' : null),
  }));
  C = await import('../js/config.js');
  S = await import('../js/suppression.js');
  H = await import('../js/historique.js');
  H.initHistoireDelete();
  await H.chargerHistorique();
}

beforeEach(async () => {
  vi.useFakeTimers();
  localStorage.clear();
  window.HTMLElement.prototype.scrollIntoView = () => {};
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  auth = true;
  appels = [];
  exportServeur = pleins();
  reponseDelete = async () => ({ ok: true, json: async () => ({ success: true }) });
  vi.stubGlobal('fetch', vi.fn(async (url, opt) => {
    const body = opt?.body ? JSON.parse(opt.body) : null;
    appels.push({ url: String(url), body, opt });
    if (body?.action === 'deletePlein') return reponseDelete(body);
    return { ok: true, json: async () => ({ deleted: [], ids: exportServeur.map(r => r.sync_id), records: exportServeur }) };
  }));
  await demarrer();
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("suppression d'un plein avec annulation", () => {
  it('masque le plein sans rien envoyer pendant le délai', async () => {
    poubelle('b').click();
    expect(ids()).toEqual(['a']);
    expect(bandeau().hidden).toBe(false);
    expect(document.getElementById('pleinUndoMsg').textContent).toBe('Plein du 10/09/2026 supprimé');
    await vi.advanceTimersByTimeAsync(DELAI - 1);
    expect(suppressionsEnvoyees()).toHaveLength(0);
  });

  it("annuler remet le plein à l'identique et n'envoie jamais rien", async () => {
    const avant = H.getAllRecords().find(r => r.sync_id === 'b');
    poubelle('b').click();
    annuler();
    await vi.advanceTimersByTimeAsync(DELAI * 2);
    expect(H.getAllRecords().find(r => r.sync_id === 'b')).toEqual(avant);
    expect(idsCache()).toEqual(['a', 'b']);
    expect(poubelle('b')).not.toBeNull();
    expect(bandeau().hidden).toBe(true);
    expect(suppressionsEnvoyees()).toHaveLength(0);
    expect(S.getSuppressions()).toEqual([]);
  });

  it('envoie une seule suppression à la fin du délai', async () => {
    poubelle('b').click();
    await vi.advanceTimersByTimeAsync(DELAI);
    expect(suppressionsEnvoyees().map(a => a.body.sync_id)).toEqual(['b']);
    expect(bandeau().hidden).toBe(true);
    expect(idsCache()).toEqual(['a']);
    expect(S.getSuppressions()).toEqual([]);
  });

  it('refus de la confirmation : rien ne change', () => {
    window.confirm.mockReturnValue(false);
    poubelle('b').click();
    expect(ids()).toEqual(['a', 'b']);
    expect(bandeau().hidden).toBe(true);
  });

  it('hors ligne : le plein revient avec un message', async () => {
    reponseDelete = async () => { throw new Error('Failed to fetch'); };
    poubelle('b').click();
    await vi.advanceTimersByTimeAsync(DELAI);
    expect(ids()).toEqual(['a', 'b']);
    expect(idsCache()).toEqual(['a', 'b']);
    expect(document.getElementById('feedback').textContent).toContain('Suppression échouée');
    expect(S.getSuppressions()).toEqual([]);
  });

  it('session expirée pendant le délai : le plein revient, aucun envoi', async () => {
    poubelle('b').click();
    auth = false;
    await vi.advanceTimersByTimeAsync(DELAI);
    expect(ids()).toEqual(['a', 'b']);
    expect(suppressionsEnvoyees()).toHaveLength(0);
  });

  it('un rechargement de la liste pendant le délai ne fait pas réapparaître le plein', async () => {
    poubelle('b').click();
    await H.chargerHistorique();
    expect(ids()).toEqual(['a']);
    expect(idsCache()).toEqual(['a', 'b']);   // conforme au serveur, qui l'a toujours
    annuler();
    expect(ids()).toEqual(['a', 'b']);
    expect(idsCache()).toEqual(['a', 'b']);
  });

  it("une réponse d'export en retard ne fait pas réapparaître un plein envoyé", async () => {
    poubelle('b').click();
    await vi.advanceTimersByTimeAsync(DELAI);
    await H.chargerHistorique();   // exportServeur contient encore « b »
    expect(ids()).toEqual(['a']);
  });

  it('une deuxième suppression valide la première ; Annuler ne vise que la dernière', async () => {
    poubelle('a').click();
    poubelle('b').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(suppressionsEnvoyees().map(a => a.body.sync_id)).toEqual(['a']);
    annuler();
    await vi.advanceTimersByTimeAsync(DELAI);
    expect(ids()).toEqual(['b']);
    expect(suppressionsEnvoyees()).toHaveLength(1);
  });

  it('plein sans sync_id : annulable, jamais envoyé', async () => {
    exportServeur = [...pleins(), rec('', '2026-09-20')];
    localStorage.clear();
    await demarrer();
    poubelle('').click();
    expect(ids()).toEqual(['a', 'b']);
    annuler();
    expect(ids()).toEqual(['', 'a', 'b']);
    await vi.advanceTimersByTimeAsync(DELAI);
    expect(suppressionsEnvoyees()).toHaveLength(0);
  });
});

describe('app fermée pendant le délai', () => {
  it('envoie à la fermeture, sauf si la page est gardée en mémoire', () => {
    poubelle('b').click();
    window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
    expect(suppressionsEnvoyees()).toHaveLength(0);
    window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: false }));
    expect(suppressionsEnvoyees()[0].opt.keepalive).toBe(true);
  });

  it("reprend l'envoi à l'ouverture suivante, plein masqué entre-temps", async () => {
    S.ajouterSuppression('b', [rec('b', '2026-09-10')]);
    await demarrer();
    expect(ids()).toEqual(['a']);
    await vi.advanceTimersByTimeAsync(DELAI);
    expect(suppressionsEnvoyees().map(a => a.body.sync_id)).toEqual(['b']);
    expect(S.getSuppressions()).toEqual([]);
  });

  it('attend la connexion pour reprendre', async () => {
    S.ajouterSuppression('b', [rec('b', '2026-09-10')]);
    auth = false;
    await demarrer();
    await vi.advanceTimersByTimeAsync(DELAI * 3);
    expect(suppressionsEnvoyees()).toHaveLength(0);
    auth = true;
    window.dispatchEvent(new Event('auth-changed'));
    await vi.advanceTimersByTimeAsync(0);
    expect(suppressionsEnvoyees()).toHaveLength(1);
  });

  it('un changement de compte abandonne la suppression en attente', async () => {
    const { CLES_CACHE } = await import('../js/comptes.js');
    expect(CLES_CACHE).toContain(C.SUPPR_ATTENTE_KEY);
  });
});
