// @vitest-environment jsdom
/* W96 — données de l'appareil séparées par compte (js/comptes.js). */
import { describe, it, expect, beforeEach } from 'vitest';
import { activerCompte, rangerCompte, oublierCompte, compteActif, CLES_COMPTE, CLES_CACHE } from '../js/comptes.js';
import { LOCAL_TO_CLE } from '../js/parametres.js';
import { VEHICULES_KEY, DEPENSES_KEY, HIST_CACHE_KEY, DRAFT_KEY, COMPTE_PREFIX, KIT_PRIX_KEY } from '../js/config.js';

const FILE = 'suivi_e85_offline_queue';
const get = k => localStorage.getItem(k);
beforeEach(() => localStorage.clear());

describe('périmètre', () => {
  it('contient toutes les clés synchronisées par compte', () => {
    expect(Object.keys(LOCAL_TO_CLE).filter(k => !CLES_COMPTE.includes(k))).toEqual([]);
  });
  it('un cache n’est jamais rangé', () => {
    expect(CLES_CACHE.some(k => CLES_COMPTE.includes(k))).toBe(false);
  });
});

describe('changement de compte', () => {
  it('première identification : les données présentes sont adoptées sans rechargement', () => {
    localStorage.setItem(VEHICULES_KEY, '["Clio"]');
    localStorage.setItem(HIST_CACHE_KEY, '[1]');
    expect(activerCompte('A@x.fr')).toBe(false);
    expect(compteActif()).toBe('a@x.fr');
    expect(get(VEHICULES_KEY)).toBe('["Clio"]');
    expect(get(HIST_CACHE_KEY)).toBe('[1]');
  });

  it('même compte (reconnexion après expiration) : rien ne bouge', () => {
    activerCompte('a@x.fr');
    localStorage.setItem(VEHICULES_KEY, '["Clio"]');
    expect(activerCompte('a@x.fr')).toBe(false);
    expect(get(VEHICULES_KEY)).toBe('["Clio"]');
  });

  it('A puis B puis A : B ne voit rien de A, A retrouve tout, même non synchronisé', () => {
    activerCompte('a@x.fr');
    localStorage.setItem(VEHICULES_KEY, '["Clio"]');
    localStorage.setItem(DEPENSES_KEY, '[{"id":"d1"}]');
    localStorage.setItem(HIST_CACHE_KEY, '[1]');
    expect(activerCompte('b@x.fr')).toBe(true);
    [VEHICULES_KEY, DEPENSES_KEY, HIST_CACHE_KEY].forEach(k => expect(get(k)).toBeNull());
    localStorage.setItem(VEHICULES_KEY, '["Kangoo"]');
    expect(activerCompte('a@x.fr')).toBe(true);
    expect(get(VEHICULES_KEY)).toBe('["Clio"]');
    expect(get(DEPENSES_KEY)).toBe('[{"id":"d1"}]');
    expect(activerCompte('b@x.fr')).toBe(true);
    expect(get(VEHICULES_KEY)).toBe('["Kangoo"]');
  });

  it('déconnexion : l’appareil est vidé, le compte suivant part de zéro', () => {
    activerCompte('a@x.fr');
    localStorage.setItem(KIT_PRIX_KEY, '940');
    expect(rangerCompte()).toBe(true);
    expect(get(KIT_PRIX_KEY)).toBeNull();
    localStorage.setItem(HIST_CACHE_KEY, '["réponse tardive de A"]');
    activerCompte('b@x.fr');
    expect(get(KIT_PRIX_KEY)).toBeNull();
    expect(get(HIST_CACHE_KEY)).toBeNull();
    activerCompte('a@x.fr');
    expect(get(KIT_PRIX_KEY)).toBe('940');
  });

  it('un brouillon commencé déconnecté survit à la connexion', () => {
    activerCompte('a@x.fr');
    localStorage.setItem(DRAFT_KEY, 'ancien');
    rangerCompte();
    localStorage.setItem(DRAFT_KEY, 'nouveau');
    activerCompte('a@x.fr');
    expect(get(DRAFT_KEY)).toBe('nouveau');
  });

  it('stockage plein au rangement : exception, et rien n’est effacé', () => {
    activerCompte('a@x.fr');
    localStorage.setItem(VEHICULES_KEY, '["Clio"]');
    const proto = Object.getPrototypeOf(localStorage);
    const set = proto.setItem;
    proto.setItem = () => { throw new Error('quota'); };
    try { expect(() => activerCompte('b@x.fr')).toThrow(); } finally { proto.setItem = set; }
    expect(get(VEHICULES_KEY)).toBe('["Clio"]');
    expect(compteActif()).toBe('a@x.fr');
  });
});

it('suppression du compte : les autres comptes de l’appareil gardent leurs données', () => {
  activerCompte('b@x.fr');
  localStorage.setItem(VEHICULES_KEY, '["Kangoo"]');
  activerCompte('a@x.fr');
  localStorage.setItem(VEHICULES_KEY, '["Clio"]');
  localStorage.setItem(FILE, JSON.stringify([{ id: 1, email: 'a@x.fr' }, { id: 2, email: 'b@x.fr' }]));
  oublierCompte('a@x.fr', FILE);
  expect(get(VEHICULES_KEY)).toBeNull();
  expect(get(COMPTE_PREFIX + 'a@x.fr')).toBeNull();
  expect(JSON.parse(get(FILE)).map(p => p.id)).toEqual([2]);
  activerCompte('b@x.fr');
  expect(get(VEHICULES_KEY)).toBe('["Kangoo"]');
});
