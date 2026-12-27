// @vitest-environment jsdom
/**
 * Tests — js/offline.js (W72)
 * File d'attente hors-ligne (localStorage), synchronisation et badge header.
 * ui.showFeedback et auth.* sont mockés.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const A = vi.hoisted(() => ({ enabled: false, authed: true, promptLogin: null, email: null, expiree: null }));
vi.mock('../js/ui.js', () => ({ showFeedback: vi.fn() }));
vi.mock('../js/auth.js', () => ({
  authEnabled: () => A.enabled,
  isAuthed:    () => A.authed,
  getIdToken:  () => 'tok',
  getUser:     () => (A.email ? { email: A.email } : null),
  sessionExpiree: () => A.expiree,
  promptLogin: (...args) => A.promptLogin(...args),
}));
const R = vi.hoisted(() => ({ getStationPricesAt: null }));
vi.mock('../js/secteur.js', () => ({ getStationPricesAt: (...args) => R.getStationPricesAt(...args) }));

import {
  getQueue, getPendingCount, queuePlein, syncQueue, updateOfflineBadge, updateOfflineRow, initOffline,
} from '../js/offline.js';
import { showFeedback } from '../js/ui.js';

const QUEUE_KEY = 'suivi_e85_offline_queue';

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  A.enabled = false; A.authed = true; A.email = null; A.expiree = null;
  A.promptLogin = vi.fn();
  R.getStationPricesAt = vi.fn(() => Promise.resolve({}));
  document.body.innerHTML = '<span id="offlineBadge" hidden></span><div id="offlineRow"></div>';
});
afterEach(() => { delete global.fetch; });

describe("file d'attente (localStorage)", () => {
  it('getQueue retourne [] quand vide et tolère un JSON corrompu', () => {
    expect(getQueue()).toEqual([]);
    localStorage.setItem(QUEUE_KEY, '{pas du json');
    expect(getQueue()).toEqual([]);
  });

  it('queuePlein empile une entrée { id, ts, payload }', () => {
    queuePlein({ litres: '30' });
    const q = getQueue();
    expect(q).toHaveLength(1);
    expect(getPendingCount()).toBe(1);
    expect(q[0].payload).toEqual({ litres: '30' });
    expect(q[0].id).toBeTypeOf('number');
    expect(typeof q[0].ts).toBe('string');
  });
});

describe('updateOfflineBadge', () => {
  it("affiche « 📵 N hors-ligne » quand la file n'est pas vide", () => {
    queuePlein({ a: 1 }); queuePlein({ a: 2 });
    updateOfflineBadge();
    const b = document.getElementById('offlineBadge');
    expect(b.hidden).toBe(false);
    expect(b.textContent).toBe('📵 2 hors-ligne');
  });
  it('masque le badge quand la file est vide', () => {
    updateOfflineBadge();
    expect(document.getElementById('offlineBadge').hidden).toBe(true);
  });
});

describe('updateOfflineRow', () => {
  it("masque l'encart quand on est en ligne, l'affiche sinon", () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    updateOfflineRow();
    expect(document.getElementById('offlineRow').hidden).toBe(true);
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    updateOfflineRow();
    expect(document.getElementById('offlineRow').hidden).toBe(false);
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  });
});

describe('syncQueue', () => {
  it('ne fait rien si la file est vide', async () => {
    global.fetch = vi.fn();
    await syncQueue();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("diffère le flush si l'auth est active mais l'utilisateur déconnecté", async () => {
    A.enabled = true; A.authed = false;
    queuePlein({ a: 1 });
    global.fetch = vi.fn();
    await syncQueue();
    expect(global.fetch).not.toHaveBeenCalled();
    expect(getPendingCount()).toBe(1);   // file intacte
  });

  it('envoie et purge les entrées synchronisées avec succès', async () => {
    queuePlein({ a: 1 });
    global.fetch = vi.fn(() => Promise.resolve({ json: () => Promise.resolve({ success: true }) }));
    await syncQueue();
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(getPendingCount()).toBe(0);
    expect(showFeedback).toHaveBeenCalledWith('success', expect.stringContaining('synchronisé'), expect.any(String));
  });

  it("conserve l'entrée et signale une sync partielle si le serveur refuse", async () => {
    queuePlein({ a: 1 });
    global.fetch = vi.fn(() => Promise.resolve({ json: () => Promise.resolve({ success: false }) }));
    await syncQueue();
    expect(getPendingCount()).toBe(1);
    expect(showFeedback).toHaveBeenCalledWith('error', 'Sync partielle', expect.any(String));
  });

  it("s'arrête sans crash si le réseau coupe (fetch rejette)", async () => {
    queuePlein({ a: 1 });
    global.fetch = vi.fn(() => Promise.reject(new TypeError('offline')));
    await syncQueue();
    expect(getPendingCount()).toBe(1);   // rien purgé
  });

  it('mode manuel : file vide → info « Rien à synchroniser »', async () => {
    global.fetch = vi.fn();
    await syncQueue({ manual: true });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(showFeedback).toHaveBeenCalledWith('info', 'Rien à synchroniser', expect.any(String));
  });

  it('mode manuel : session expirée → info + promptLogin, file intacte', async () => {
    A.enabled = true; A.authed = false;
    queuePlein({ a: 1 });
    global.fetch = vi.fn();
    await syncQueue({ manual: true });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(getPendingCount()).toBe(1);
    expect(A.promptLogin).toHaveBeenCalledTimes(1);
    expect(showFeedback).toHaveBeenCalledWith('info', expect.stringContaining('Reconnexion'), expect.any(String));
  });

  it('mode manuel : toujours hors-ligne (fetch rejette) → error « hors-ligne »', async () => {
    queuePlein({ a: 1 });
    global.fetch = vi.fn(() => Promise.reject(new TypeError('offline')));
    await syncQueue({ manual: true });
    expect(getPendingCount()).toBe(1);
    expect(showFeedback).toHaveBeenCalledWith('error', expect.stringContaining('hors-ligne'), expect.any(String));
  });

  it('mode auto : session expirée reste silencieux (pas de feedback)', async () => {
    A.enabled = true; A.authed = false;
    queuePlein({ a: 1 });
    global.fetch = vi.fn();
    await syncQueue();           // manual = false
    expect(showFeedback).not.toHaveBeenCalled();
    expect(A.promptLogin).not.toHaveBeenCalled();
  });
});

describe('initOffline — badge cliquable & visibilitychange', () => {
  it('rend le badge interactif (role=button, tabindex, aria-label)', () => {
    initOffline();
    const b = document.getElementById('offlineBadge');
    expect(b.getAttribute('role')).toBe('button');
    expect(b.getAttribute('tabindex')).toBe('0');
    expect(b.getAttribute('aria-label')).toBeTruthy();
  });

  it('clic sur le badge déclenche une sync manuelle (file vide → info)', () => {
    initOffline();
    global.fetch = vi.fn();
    document.getElementById('offlineBadge').click();
    expect(showFeedback).toHaveBeenCalledWith('info', 'Rien à synchroniser', expect.any(String));
  });

  it('visibilitychange (visible + online) retente la sync et purge', async () => {
    queuePlein({ a: 1 });
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    global.fetch = vi.fn(() => Promise.resolve({ json: () => Promise.resolve({ success: true }) }));
    initOffline();
    document.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve(); await Promise.resolve();   // laisse la promesse fetch se résoudre
    expect(global.fetch).toHaveBeenCalled();
  });
});

describe('file rattachée au compte et stockage saturé', () => {
  it('n’envoie que les pleins du compte reconnecté', async () => {
    A.enabled = true; A.expiree = 'moi@x.fr';
    queuePlein({ a: 1 });
    A.expiree = null; A.email = 'autre@x.fr';
    global.fetch = vi.fn(() => Promise.resolve({ json: () => Promise.resolve({ success: true }) }));
    await syncQueue({ manual: true });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(showFeedback).toHaveBeenCalledWith('info', 'Pleins d’un autre compte', expect.stringContaining('moi@x.fr'));
    A.email = 'moi@x.fr';
    await syncQueue();
    expect(getPendingCount()).toBe(0);
  });

  it('retire la photo si elle ne tient pas, puis renvoie null si rien ne tient', () => {
    const set = vi.spyOn(window.Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('quota'); });
    expect(queuePlein({ a: 1, ticketPhoto: 'xxx' })).toEqual({ sansPhoto: true });
    expect(getQueue()[0].payload).toEqual({ a: 1 });
    set.mockImplementation(() => { throw new Error('quota'); });
    expect(queuePlein({ a: 2 })).toBeNull();
    set.mockRestore();
  });

  it('retour du réseau, session expirée : propose la reconnexion', () => {
    A.enabled = true; A.authed = false; A.expiree = 'moi@x.fr';
    queuePlein({ a: 1 });
    initOffline();
    window.dispatchEvent(new Event('online'));
    expect(A.promptLogin).toHaveBeenCalled();
  });
});

describe('W110 — prix station complétés à l’envoi', () => {
  const plein = { date: '2026-12-20', station: 'Leclerc - Douai', prix: '0.799', litres: '30' };
  const envoye = () => JSON.parse(global.fetch.mock.calls[0][1].body);
  beforeEach(() => {
    global.fetch = vi.fn(() => Promise.resolve({ json: () => Promise.resolve({ success: true }) }));
  });

  it('ajoute les relevés de la station à la date du plein', async () => {
    R.getStationPricesAt.mockResolvedValue({ E85: 0.789, SP98: 1.95 });
    queuePlein({ ...plein, stationPrices: {} });
    await syncQueue();
    expect(R.getStationPricesAt).toHaveBeenCalledWith('Leclerc - Douai', '2026-12-20');
    expect(envoye()).toMatchObject({ prix: '0.799', stationPrices: { E85: 0.789, SP98: 1.95 } });
    expect(getPendingCount()).toBe(0);
  });

  it('garde les prix déjà connus', async () => {
    R.getStationPricesAt.mockResolvedValue({ E85: 0.789, SP98: 1.95 });
    queuePlein({ ...plein, stationPrices: { E85: '0.801' } });
    await syncQueue();
    expect(envoye().stationPrices).toEqual({ E85: '0.801', SP98: 1.95 });
  });

  it('ne cherche rien si la station a été lue à la saisie, même avec des prix vides', async () => {
    const stationPrices = { E85: '0.801', SP98: '1.9', SP95: '', E10: '1.8', GAZOLE: '1.7', GPLC: '' };
    queuePlein({ ...plein, stationPrices });
    await syncQueue();
    expect(R.getStationPricesAt).not.toHaveBeenCalled();
    expect(envoye().stationPrices).toEqual(stationPrices);
  });

  it('envoie le plein tel quel si les relevés échouent', async () => {
    R.getStationPricesAt.mockRejectedValue(new Error('panne'));
    queuePlein({ ...plein, stationPrices: {} });
    await syncQueue();
    expect(envoye().stationPrices).toEqual({});
    expect(getPendingCount()).toBe(0);
  });

  it('n’attend pas les relevés plus de 15 s', async () => {
    vi.useFakeTimers();
    try {
      R.getStationPricesAt.mockReturnValue(new Promise(() => {}));
      queuePlein({ ...plein, stationPrices: {} });
      const fin = syncQueue();
      await vi.advanceTimersByTimeAsync(15_000);
      await fin;
      expect(getPendingCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
