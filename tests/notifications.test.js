// @vitest-environment jsdom
/**
 * Tests — js/notifications.js (T6)
 * Alertes prix par carburant : seuils, activation, déclenchement foreground.
 * Notification est mockée ; localStorage est fourni par jsdom.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

// ─── Mock de l'API Notification (jsdom ne la fournit pas) ────────────────
class MockNotification {
  constructor(title, opts) { MockNotification.calls.push({ title, opts }); }
}
MockNotification.calls = [];
MockNotification.permission = 'granted';
MockNotification.requestPermission = vi.fn(async () => 'granted');

beforeEach(() => {
  localStorage.clear();
  MockNotification.calls = [];
  MockNotification.permission = 'granted';
  window.Notification = MockNotification;
  global.Notification = MockNotification;
});

// Import après installation du mock (le module lit `Notification` à l'exécution).
import {
  ALERT_FUELS, getSeuil, setSeuil, isEnabled, isAnyEnabled,
  isSupported, checkPrixAlert, checkPrixE85Alert,
  toggleEntretien, isEntretienEnabled,
} from '../js/notifications.js';
import { AUTH_PROFILE_KEY, AUTH_TOKEN_KEY } from '../js/config.js';

const KEY_EN = f => `notif_${f}_enabled`;

describe('ALERT_FUELS', () => {
  it('expose E85, Gazole et SP98 avec un seuil par défaut', () => {
    const keys = ALERT_FUELS.map(f => f.key);
    expect(keys).toEqual(['E85', 'GAZOLE', 'SP98']);
    ALERT_FUELS.forEach(f => expect(f.def).toBeGreaterThan(0));
  });
});

describe('getSeuil / setSeuil', () => {
  it('retourne le seuil par défaut quand rien n\'est stocké', () => {
    expect(getSeuil('E85')).toBe(0.850);
    expect(getSeuil('GAZOLE')).toBe(1.600);
  });

  it('stocke et relit une valeur valide (3 décimales)', () => {
    setSeuil('E85', '0.799');
    expect(getSeuil('E85')).toBeCloseTo(0.799, 3);
    expect(localStorage.getItem('notif_E85_seuil')).toBe('0.799');
  });

  it('rejette une valeur hors bornes (≤ 0 ou ≥ 3.5)', () => {
    setSeuil('E85', '0');
    expect(localStorage.getItem('notif_E85_seuil')).toBeNull();
    setSeuil('E85', '4');
    expect(localStorage.getItem('notif_E85_seuil')).toBeNull();
    setSeuil('E85', 'abc');
    expect(localStorage.getItem('notif_E85_seuil')).toBeNull();
  });
});

describe('isEnabled / isAnyEnabled', () => {
  it('est faux par défaut', () => {
    expect(isEnabled('E85')).toBe(false);
    expect(isAnyEnabled()).toBe(false);
  });

  it('reflète le flag localStorage', () => {
    localStorage.setItem(KEY_EN('GAZOLE'), '1');
    expect(isEnabled('GAZOLE')).toBe(true);
    expect(isEnabled('E85')).toBe(false);
    expect(isAnyEnabled()).toBe(true);
  });

  it('isSupported est vrai quand Notification existe et hors iOS browser', () => {
    expect(isSupported()).toBe(true);
  });
});

describe('checkPrixAlert (foreground)', () => {
  beforeEach(() => { localStorage.setItem(KEY_EN('E85'), '1'); });   // E85 activé

  it('déclenche une notification quand le prix est sous le seuil', () => {
    checkPrixAlert('E85', 0.799, 'Carrefour - Douai');
    expect(MockNotification.calls.length).toBe(1);
    expect(MockNotification.calls[0].title).toContain('E85');
    expect(MockNotification.calls[0].opts.tag).toBe('price-alert-E85');
  });

  it('ne déclenche rien quand le prix est au-dessus du seuil', () => {
    checkPrixAlert('E85', 0.999, 'Station');
    expect(MockNotification.calls.length).toBe(0);
  });

  it('ne déclenche rien pour un carburant désactivé', () => {
    checkPrixAlert('GAZOLE', 1.0, 'Station');   // Gazole non activé
    expect(MockNotification.calls.length).toBe(0);
  });

  it('ne déclenche rien si la permission n\'est pas accordée', () => {
    MockNotification.permission = 'denied';
    checkPrixAlert('E85', 0.5, 'Station');
    expect(MockNotification.calls.length).toBe(0);
  });

  it('ignore un prix invalide ou nul', () => {
    checkPrixAlert('E85', 0, 'Station');
    checkPrixAlert('E85', NaN, 'Station');
    expect(MockNotification.calls.length).toBe(0);
  });

  it('checkPrixE85Alert délègue sur le carburant E85', () => {
    checkPrixE85Alert(0.799, 'Station');
    expect(MockNotification.calls.length).toBe(1);
    expect(MockNotification.calls[0].opts.tag).toBe('price-alert-E85');
  });
});

// ─── W128 — rappels d'entretien ──────────────────────────────────────────
describe('toggleEntretien', () => {
  let envoyes, reponse, desabonne;
  beforeEach(() => {
    envoyes = []; desabonne = 0;
    reponse = { success: true, essai: 201 };
    const sub = { toJSON: () => ({ endpoint: 'https://push.example/1' }), unsubscribe: async () => { desabonne++; } };
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true,
      value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => sub } }) } });
    window.PushManager = function () {};
    global.fetch = vi.fn(async (_, o) => {
      envoyes.push(JSON.parse(o.body));
      if (reponse instanceof Error) throw reponse;
      return { json: async () => reponse };
    });
    // Compte connecté (profil et jeton non expirés).
    const exp = Math.floor(Date.now() / 1000) + 3600;
    localStorage.setItem(AUTH_PROFILE_KEY, JSON.stringify({ email: 'a@example.com', exp }));
    localStorage.setItem(AUTH_TOKEN_KEY, 'jeton');
  });
  const push = () => envoyes.filter(b => b.action === 'savePushSub');

  it('active, demande un essai, puis se désabonne si plus rien n’est activé', async () => {
    expect(await toggleEntretien(true)).toBe('ok');
    expect(isEntretienEnabled()).toBe(true);
    expect(isAnyEnabled()).toBe(false);          // ne compte pas comme une alerte de prix
    expect(push()[0]).toMatchObject({ entretien: 1, essai: 1 });
    expect(await toggleEntretien(false)).toBe('coupe');
    expect(desabonne).toBe(1);
  });
  it('garde l’abonnement si une alerte de prix reste active', async () => {
    localStorage.setItem('notif_E85_enabled', '1');
    await toggleEntretien(true);
    await toggleEntretien(false);
    expect(desabonne).toBe(0);
    expect(push()[1]).toMatchObject({ entretien: 0 });
  });
  it('dit ce qui manque, sans rester activé quand rien n’est enregistré', async () => {
    reponse = { success: true };
    expect(await toggleEntretien(true)).toBe('script');
    reponse = { success: true, essai: 403 };
    expect(await toggleEntretien(true)).toBe('essai');
    reponse = new Error('réseau');
    expect(await toggleEntretien(true)).toBe('reseau');
    expect(isEntretienEnabled()).toBe(false);
    localStorage.removeItem(AUTH_PROFILE_KEY);
    expect(await toggleEntretien(true)).toBe('compte');
    MockNotification.permission = 'denied';
    expect(await toggleEntretien(true)).toBe('refus');
  });
});
