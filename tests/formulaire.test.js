// @vitest-environment jsdom
/**
 * Tests — js/formulaire.js (W72) — cœur des saisies.
 * Brouillon (saveDraft/restoreDraft/clearDraft), détection doublon + km,
 * parsing vocal du km, et soumission (gate auth, validation, succès, hors-ligne).
 * Toutes les dépendances (ui, prix, historique, offline, auth…) sont mockées ;
 * config et state restent réels.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const H = vi.hoisted(() => ({ records: [], maxKm: 0 }));
const A = vi.hoisted(() => ({ enabled: false, authed: true, expiree: null }));

vi.mock('../js/ui.js', () => ({
  setAutreStatus: vi.fn(), hideCpSearch: vi.fn(), setSubmitState: vi.fn(),
  showFeedback: vi.fn(), computeTriplet: vi.fn(), clearFieldWarnings: vi.fn(), deverrouillerScan: vi.fn(),
}));
vi.mock('../js/carburant.js', () => ({ _buildTypeToggle: vi.fn(), _updateHeaderBadges: vi.fn(), setType: vi.fn() }));
vi.mock('../js/prix.js', () => ({
  fetchPricesNearUser: vi.fn(), fetchPricesAtCoords: vi.fn(),
  fetchNearestE85Price: vi.fn(() => Promise.resolve(null)),
  fetchStationPricesSilent: vi.fn(() => Promise.resolve({})),
}));
vi.mock('../js/osm.js', () => ({ cancelOsmEnrich: vi.fn() }));
vi.mock('../js/stationsmap.js', () => ({ getStationCoords: vi.fn(() => null) }));
vi.mock('../js/stations.js', () => ({ syncStationSiNouvelle: vi.fn(() => Promise.resolve()) }));
vi.mock('../js/historique.js', () => ({
  getAllRecords: () => H.records, getMaxKmForVehicule: () => H.maxKm, chargerHistorique: vi.fn(),
  updateLocalRecord: vi.fn(),
}));
vi.mock('../js/secteur.js', () => ({
  getStationPricesAt: vi.fn(() => Promise.resolve({})), applyHistPriceToForm: vi.fn(),
}));
vi.mock('../js/rentabilite.js', () => ({ updateRentabilite: vi.fn() }));
vi.mock('../js/offline.js', () => ({ queuePlein: vi.fn(() => ({ sansPhoto: false })), updateOfflineBadge: vi.fn() }));
vi.mock('../js/auth.js', () => ({
  authEnabled: () => A.enabled, isAuthed: () => A.authed,
  getIdToken: () => 'tok', promptLogin: vi.fn(), sessionExpiree: () => A.expiree,
}));

import {
  _alertePhoto,
  saveDraft, restoreDraft, clearDraft, checkDuplicate, onKmInput,
  _parseSpeechToNumber, submitForm, _newSyncId, beginEditPlein, cancelEditPlein, onStationChange,
} from '../js/formulaire.js';
import { state } from '../js/state.js';
import { DRAFT_KEY } from '../js/config.js';
import { showFeedback, setSubmitState, deverrouillerScan } from '../js/ui.js';
import { fetchStationPricesSilent, fetchPricesNearUser, fetchNearestE85Price } from '../js/prix.js';
import { getStationPricesAt } from '../js/secteur.js';
import { updateLocalRecord } from '../js/historique.js';
import { queuePlein, updateOfflineBadge } from '../js/offline.js';
import { syncStationSiNouvelle } from '../js/stations.js';
import { promptLogin } from '../js/auth.js';

function buildForm() {
  document.body.innerHTML = `
    <input id="fDate"><input id="fKm"><input id="fLitres"><input id="fPrix"><input id="fCout"><input id="fAutre">
    <select id="stationSel"><option value=""></option><option value="Total - Lyon">Total</option></select>
    <div id="autreField" class="hidden"></div>
    <div id="nearbyList"></div>
    <div id="kmWarn"></div>
    <div id="dupeWarn" hidden></div>
    <div id="s98Status"></div>
    <div id="ticketPhotoIndicator" hidden></div>`;
}

const fill = (id, v) => { document.getElementById(id).value = v; };
const fillValidPlein = () => {
  fill('fDate', '2026-06-01'); fill('fKm', '12000'); fill('fLitres', '30'); fill('fPrix', '0.799');
  document.getElementById('stationSel').value = 'Total - Lyon';
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  H.records = []; H.maxKm = 0;
  A.enabled = false; A.authed = true; A.expiree = null;
  Object.assign(state, {
    currentType: 'E85', _stationPrices: {}, userLat: null, userLon: null,
    currentVehiculeNom: '', _selectedLat: null, _selectedLon: null, _ticketPhoto: null, _edition: false,
  });
  window.scrollTo = vi.fn();
  global.confirm = vi.fn(() => true);
  buildForm();
});

describe('saveDraft / restoreDraft / clearDraft', () => {
  it('sauvegarde le brouillon dès qu’un champ utile est rempli', () => {
    fill('fKm', '12000'); fill('fLitres', '30');
    saveDraft();
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY));
    expect(d.km).toBe('12000');
    expect(d.litres).toBe('30');
    expect(d.type).toBe('E85');
  });

  it('ne sauvegarde rien si tous les champs clés sont vides', () => {
    saveDraft();
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it('restaure le brouillon dans le formulaire et retourne l’objet', () => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({
      date: '2026-06-01', km: '12000', litres: '30', prix: '0.799', cout: '', autre: '', station: '', type: 'E85',
    }));
    const d = restoreDraft();
    expect(d).not.toBeNull();
    expect(document.getElementById('fKm').value).toBe('12000');
    expect(document.getElementById('fLitres').value).toBe('30');
    expect(document.getElementById('fPrix').value).toBe('0.799');
  });

  it('retourne null sans brouillon ou si le brouillon est vide', () => {
    expect(restoreDraft()).toBeNull();
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ km: '', litres: '', prix: '', autre: '' }));
    expect(restoreDraft()).toBeNull();
  });

  it('clearDraft efface la clé', () => {
    localStorage.setItem(DRAFT_KEY, 'x');
    clearDraft();
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
  });
});

describe('checkDuplicate', () => {
  it('avertit si un plein identique (date + km + litres) existe déjà', () => {
    H.records = [{ Date: '2026-06-01', 'Km compteur': 12000, 'Nb. Litres': 30 }];
    fill('fDate', '2026-06-01'); fill('fKm', '12000'); fill('fLitres', '30');
    checkDuplicate();
    const warn = document.getElementById('dupeWarn');
    expect(warn.hidden).toBe(false);
    expect(warn.textContent).toContain('Doublon');
  });

  it('reste masqué quand aucun doublon ne correspond', () => {
    H.records = [];
    fill('fDate', '2026-06-01'); fill('fKm', '12000'); fill('fLitres', '30');
    checkDuplicate();
    expect(document.getElementById('dupeWarn').hidden).toBe(true);
  });
});

describe('onKmInput — validation kilométrage', () => {
  it('signale un km inférieur au dernier plein (err)', () => {
    H.maxKm = 12000; fill('fKm', '11000');
    onKmInput();
    expect(document.getElementById('kmWarn').className).toBe('km-warn err');
  });
  it('signale un km identique (info)', () => {
    H.maxKm = 12000; fill('fKm', '12000');
    onKmInput();
    expect(document.getElementById('kmWarn').className).toBe('km-warn info');
  });
  it('confirme une progression normale (ok)', () => {
    H.maxKm = 12000; fill('fKm', '12500');
    onKmInput();
    expect(document.getElementById('kmWarn').className).toBe('km-warn ok');
  });
});

describe('_parseSpeechToNumber — dictée du km', () => {
  it('lit les nombres chiffrés (avec espaces/ponctuation)', () => {
    expect(_parseSpeechToNumber('12 430')).toBe(12430);
    expect(_parseSpeechToNumber('12430')).toBe(12430);
  });
  it('lit les nombres en toutes lettres (français)', () => {
    expect(_parseSpeechToNumber('vingt')).toBe(20);
    expect(_parseSpeechToNumber('cent vingt')).toBe(120);
    expect(_parseSpeechToNumber('deux mille trente')).toBe(2030);
  });
  it('retourne NaN pour une chaîne non numérique', () => {
    expect(Number.isNaN(_parseSpeechToNumber('bonjour'))).toBe(true);
  });
});

describe('submitForm', () => {
  it('exige la connexion quand l’auth est active et l’utilisateur déconnecté', async () => {
    A.enabled = true; A.authed = false;
    global.fetch = vi.fn();
    fillValidPlein();
    await submitForm();
    expect(showFeedback).toHaveBeenCalledWith('info', expect.stringContaining('Connexion'), expect.any(String));
    expect(promptLogin).toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('refuse l’envoi si des champs obligatoires manquent', async () => {
    global.fetch = vi.fn();
    await submitForm();   // formulaire vide
    expect(showFeedback).toHaveBeenCalledWith('error', 'Champs manquants', expect.any(String));
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('envoie le plein et confirme en cas de succès serveur', async () => {
    global.fetch = vi.fn(() => Promise.resolve({ json: () => Promise.resolve({ success: true, message: 'ok' }) }));
    fillValidPlein();
    const onAdded = vi.fn();
    window.addEventListener('plein-added', onAdded);
    await submitForm();
    window.removeEventListener('plein-added', onAdded);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(setSubmitState).toHaveBeenCalledWith(true);
    expect(setSubmitState).toHaveBeenCalledWith(false);
    expect(showFeedback).toHaveBeenCalledWith('success', expect.stringContaining('enregistré'), expect.any(String));
    expect(syncStationSiNouvelle).toHaveBeenCalledWith('Total - Lyon');
    // W64 — la MAJ globale est déléguée au hub (main.js) via l'événement 'plein-added'.
    expect(onAdded).toHaveBeenCalled();
  });

  it('met le plein en file d’attente hors-ligne si le réseau échoue (TypeError)', async () => {
    global.fetch = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    fillValidPlein();
    await submitForm();
    expect(queuePlein).toHaveBeenCalledTimes(1);
    expect(showFeedback).toHaveBeenCalledWith('info', expect.stringContaining('hors-ligne'), expect.any(String));
    expect(updateOfflineBadge).toHaveBeenCalled();
  });

  it('recharge les 6 prix station à la soumission si la liste n’était pas chargée (fix import dernière ligne)', async () => {
    // Cause racine du bug E85 : prix station non chargés au moment du submit.
    state._stationPrices = {};
    state._selectedLat = 50.52; state._selectedLon = 2.65;
    fetchStationPricesSilent.mockResolvedValueOnce({ E85: '0.799', SP98: '1.979', GAZOLE: '1.759' });
    let sentBody = null;
    global.fetch = vi.fn((_url, opts) => {
      sentBody = JSON.parse(opts.body);
      return Promise.resolve({ json: () => Promise.resolve({ success: true }) });
    });
    fillValidPlein();
    await submitForm();
    expect(fetchStationPricesSilent).toHaveBeenCalledWith(50.52, 2.65);
    expect(sentBody.stationPrices.E85).toBe('0.799');
    expect(sentBody.stationPrices.SP98).toBe('1.979');
    expect(sentBody.stationPrices.GAZOLE).toBe('1.759');
  });

  it('n’appelle pas le rechargement silencieux quand les prix sont déjà chargés', async () => {
    state._stationPrices = { E85: '0.789', SP98: '1.969' };
    state._selectedLat = 50.52; state._selectedLon = 2.65;
    global.fetch = vi.fn(() => Promise.resolve({ json: () => Promise.resolve({ success: true }) }));
    fillValidPlein();
    await submitForm();
    expect(fetchStationPricesSilent).not.toHaveBeenCalled();
  });
});

describe('Envoi idempotent — sync_id client', () => {
  it('_newSyncId produit un UUID v4 unique (avec ou sans crypto.randomUUID)', () => {
    const re = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const a = _newSyncId(), b = _newSyncId();
    expect(a).toMatch(re);
    expect(a).not.toBe(b);
    const spy = vi.spyOn(crypto, 'randomUUID').mockImplementation(() => { throw new Error('insecure'); });
    try {
      const c = _newSyncId();
      expect(c).toMatch(re);
    } finally { spy.mockRestore(); }
  });

  it('un nouveau plein part avec un sync_id client, identique dans la file hors-ligne', async () => {
    global.fetch = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    fillValidPlein();
    await submitForm();
    const sent = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(sent.sync_id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(queuePlein).toHaveBeenCalledWith(expect.objectContaining({ sync_id: sent.sync_id }));
  });

  it('une réponse duplicate:true du GAS est traitée comme un succès', async () => {
    global.fetch = vi.fn(() => Promise.resolve({ json: () => Promise.resolve({ success: true, duplicate: true, message: 'Plein déjà enregistré' }) }));
    fillValidPlein();
    await submitForm();
    expect(queuePlein).not.toHaveBeenCalled();
    expect(showFeedback).toHaveBeenCalledWith('success', expect.stringContaining('enregistré'), 'Plein déjà enregistré');
  });
});

describe('_alertePhoto (W9 — échec d’enregistrement de la photo du ticket)', () => {
  it('aucune alerte sans erreur photo', () => {
    expect(_alertePhoto({ success: true })).toBeNull();
    expect(_alertePhoto(null)).toBeNull();
  });
  it('alerte explicite quand le GAS renvoie photoError', () => {
    const a = _alertePhoto({ success: true, photoError: 'You do not have permission to call DriveApp' });
    expect(a.titre).toBe('photo non sauvegardée');
    expect(a.msg).toContain('Google Drive');
    expect(a.msg).toContain('DriveApp');
  });
});

describe('W97 — verrou du scanner et mode édition', () => {
  it('ouvrir un plein en édition lève le verrou (prix payé / montant du scan précédent)', () => {
    deverrouillerScan.mockClear();
    try { beginEditPlein({ Type: 'SuperEthanol E85' }); } catch { /* DOM partiel du test */ }
    expect(deverrouillerScan).toHaveBeenCalled();
  });
});

describe('Modification d’un plein — prix d’origine conservés', () => {
  const PLEIN = {
    sync_id: 'abc', Date: '2026-06-01 00:00:00', Type: 'SuperEthanol E85', 'Km compteur': 12000, 'Nb. Litres': 14.5,
    'Prix €/L': 0.799, 'Coût €': 11.6, 'Station essence': 'Total - Lyon',
    'E85 station (€/L)': 0.799, 'SP98 station (€/L)': 1.95, 'Gazole station (€/L)': 1.7,
  };
  const editer = async (modifier = () => {}) => {
    H.records = [PLEIN];
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    document.body.insertAdjacentHTML('beforeend', '<div id="view-saisie"></div>');
    document.getElementById('stationSel').add(new Option('Leclerc - Douai', 'Leclerc - Douai'));
    document.getElementById('stationSel').addEventListener('change', onStationChange);
    global.fetch = vi.fn(() => Promise.resolve({ json: () => Promise.resolve({ success: true }) }));
    state._stationPrices = { E85: '0.899', SP98: '2.099' };   // prix du jour
    state.userLat = 50.5; state.userLon = 2.6;
    beginEditPlein(PLEIN);
    modifier();
    await submitForm();
    return JSON.parse(global.fetch.mock.calls[0][1].body);
  };

  it('garde le prix payé, le coût exact et les prix station', async () => {
    const envoye = await editer(() => fill('fKm', '12010'));
    expect(envoye).toMatchObject({ action: 'updatePlein', sync_id: 'abc', km: '12010', prix: '0.799', cout: 11.6 });
    expect(envoye.stationPrices).toEqual({});   // le serveur ne réécrit rien
    [fetchPricesNearUser, fetchStationPricesSilent, fetchNearestE85Price, getStationPricesAt]
      .forEach(f => expect(f).not.toHaveBeenCalled());
    expect(state._edition).toBe(false);         // fin de l'édition
  });

  it('station corrigée : relevés de ce jour-là, complétés par les prix d’origine', async () => {
    getStationPricesAt.mockResolvedValueOnce({ E85: 0.819, SP98: 1.99 });
    const envoye = await editer(() => { document.getElementById('stationSel').value = 'Leclerc - Douai'; });
    expect(getStationPricesAt).toHaveBeenCalledWith('Leclerc - Douai', '2026-06-01');
    expect(envoye.prix).toBe('0.799');
    expect(envoye.stationPrices).toEqual({ E85: 0.819, SP98: 1.99, SP95: '', E10: '', GAZOLE: 1.7, GPLC: '' });
    expect(updateLocalRecord.mock.calls[0][1]).toMatchObject({ 'SP98 station (€/L)': 1.99, 'Gazole station (€/L)': 1.7 });
  });

  it('date corrigée sans relevé : les prix d’origine restent', async () => {
    expect((await editer(() => fill('fDate', '2026-05-30'))).stationPrices).toEqual({});
  });

  it('une modification n’est pas enregistrée comme brouillon', () => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    beginEditPlein(PLEIN);
    saveDraft();
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
    cancelEditPlein();
  });
});

describe('Kilométrage estimé (W126)', () => {
  const plein = (Date, km) => ({ Date, 'Km compteur': km });
  beforeEach(() => {
    state.currentVehiculeNom = '';
    H.records = [plein('2026-01-01', 10000), plein('2026-01-15', 10500), plein('2026-02-01', 11000)];
    H.maxKm = 11000;
  });

  it('suggéré en texte grisé, jamais inscrit dans le champ', () => {
    onKmInput();
    const km = document.getElementById('fKm');
    expect(km.value).toBe('');
    expect(km.placeholder).toMatch(/^≈ 11.500$/);
    expect(document.getElementById('kmWarn').textContent).toMatch(/Dernier plein : 11.000 km · estimé : 11.500 km/);
  });

  it('enregistrer sans taper le km est refusé', async () => {
    onKmInput();
    fill('fDate', '2026-06-01'); fill('fLitres', '30'); fill('fPrix', '0.799');
    document.getElementById('stationSel').value = 'Total - Lyon';
    await submitForm();
    expect(showFeedback).toHaveBeenLastCalledWith('error', 'Champs manquants', expect.any(String));
  });

  it('trop peu de pleins : seul le minimum est indiqué', () => {
    H.records = H.records.slice(-1);
    onKmInput();
    expect(document.getElementById('fKm').placeholder).toMatch(/^≥ 11.000$/);
  });
});

describe('Session Google expirée', () => {
  beforeEach(() => { A.enabled = true; A.authed = false; A.expiree = 'a@b.fr'; global.fetch = vi.fn(); });
  const reseau = v => Object.defineProperty(navigator, 'onLine', { value: v, configurable: true });

  it('hors ligne : le nouveau plein est mis en file, sans invite Google', async () => {
    reseau(false);
    fillValidPlein();
    await submitForm();
    reseau(true);
    expect(queuePlein).toHaveBeenCalledWith(expect.objectContaining({ km: '12000', sync_id: expect.any(String) }));
    expect(global.fetch).not.toHaveBeenCalled();
    expect(promptLogin).not.toHaveBeenCalled();
    expect(document.getElementById('fKm').value).toBe('');
  });

  it('en ligne : mis en file, puis invite à se reconnecter', async () => {
    reseau(true);
    fillValidPlein();
    await submitForm();
    expect(queuePlein).toHaveBeenCalledTimes(1);
    expect(promptLogin).toHaveBeenCalled();
  });

  it('stockage plein : erreur affichée et saisie conservée', async () => {
    queuePlein.mockReturnValueOnce(null);
    fillValidPlein();
    await submitForm();
    expect(showFeedback).toHaveBeenLastCalledWith('error', 'Plein non enregistré', expect.any(String));
    expect(document.getElementById('fKm').value).toBe('12000');
  });

  it('la modification d’un plein exige toujours la connexion', async () => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    beginEditPlein({ sync_id: 'x', Type: 'SuperEthanol E85' });
    await submitForm();
    expect(queuePlein).not.toHaveBeenCalled();
    expect(promptLogin).toHaveBeenCalled();
  });
});
