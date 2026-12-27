// @vitest-environment jsdom
/** Tests — js/rentabilite.js (W117) : prix d'équilibre de l'E85 à l'écran Saisie. */
import { describe, it, expect, beforeEach, vi } from 'vitest';

let records = [];
let secteur = {};
vi.mock('../js/historique.js', () => ({ getAllRecords: () => records }));
vi.mock('../js/secteur.js', () => ({
  resolveHistPrice: (_s, _d, fuel) => secteur[fuel] || null,
  loadSectorPrices: vi.fn(() => Promise.resolve(null)),
}));

import { computeEquilibre, updateRentabilite, initRentabilite } from '../js/rentabilite.js';
import { computeEcoByFill } from '../js/statsParams.js';
import { setFicheField } from '../js/fiche.js';
import { state } from '../js/state.js';

const E85 = 'SuperEthanol E85', SP98 = 'Super 98';
const iso = (j = 0) => {
  const d = new Date(Date.now() - j * 86400000);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
};
const plein = (Date, Type, km, litres, extra = {}) =>
  ({ Date, Type, 'Véhicule': 'Moto', 'Km compteur': km, 'Nb. Litres': litres, 'Prix €/L': 1, ...extra });
// SP98 : 5 L/100 ; E85 : 6,25 L/100, soit +25 %
const mesures = () => [
  plein('2026-01-01', SP98, 1000, 10), plein('2026-01-10', SP98, 1200, 10),
  plein('2026-01-20', E85, 1400, 10), plein('2026-01-30', E85, 1600, 12.5),
];
const el = () => document.getElementById('rentabilite');
const texte = () => el().textContent.replace(/\s/g, ' ');

beforeEach(() => {
  localStorage.clear();
  records = mesures();
  secteur = {};
  state.currentVehiculeNom = 'Moto';
  state.currentType = 'E85';
  state._edition = false;
  state._stationPrices = { E85: '0.849', SP98: '1.800' };
  document.body.innerHTML = `<div id="rentabilite"></div><input id="fPrix"><input id="fDate" value="${iso()}">
    <div id="typeToggle"><button data-fuel-key="SP98"></button></div>`;
});

describe('computeEquilibre', () => {
  it('prix de référence × ratio de conso, avec la marge', () => {
    const c = computeEquilibre({ ratioConso: 0.8, prixRef: 1.8, prixE85: 0.84 });
    expect(c.equilibre).toBeCloseTo(1.44, 6);
    expect(c.marge).toBeCloseTo(0.6, 6);
    expect(c.etat).toBe('ok');
  });
  it('équivalent autour de l\'équilibre, perdant au-delà', () => {
    expect(computeEquilibre({ ratioConso: 0.8, prixRef: 1.8, prixE85: 1.42 }).etat).toBe('warn');
    expect(computeEquilibre({ ratioConso: 0.8, prixRef: 1.8, prixE85: 1.46 }).etat).toBe('warn');
    expect(computeEquilibre({ ratioConso: 0.8, prixRef: 1.8, prixE85: 1.5 }).etat).toBe('err');
  });
  it('sans prix E85 : équilibre seul ; sans référence ni conso : null', () => {
    expect(computeEquilibre({ ratioConso: 0.8, prixRef: 1.8 })).toMatchObject({ marge: null, etat: 'info' });
    expect(computeEquilibre({ ratioConso: 0.8, prixRef: 0 })).toBeNull();
    expect(computeEquilibre({ ratioConso: 0, prixRef: 1.8 })).toBeNull();
  });
  it('même modèle que l\'historique : un plein payé au prix d\'équilibre rapporte 0 €', () => {
    const r = plein('2026-02-10', E85, 1800, 12.5, { 'Prix €/L': 1.44, 'SP98 station (€/L)': 1.8 });
    records.push(r);
    expect(computeEcoByFill(records).get(r).eco).toBeCloseTo(0, 6);
  });
});

describe('bandeau de l\'écran Saisie', () => {
  it('prix d\'équilibre, marge et surconso mesurée', () => {
    updateRentabilite();
    expect(el().className).toContain('ok');
    expect(texte()).toContain('rentable jusqu\'à 1,44 €/L');
    expect(texte()).toContain('À 0,849 €/L, il reste 0,59 €/L de marge');
    expect(texte()).toContain('surconso +25 % mesurée');
  });
  it('surconso signalée comme estimée sans plein SP98 mesuré', () => {
    records = records.filter(r => r.Type === E85);
    updateRentabilite();
    expect(texte()).toContain('+20 % estimée');
    expect(texte()).toContain('1,50 €/L');
  });
  it('le prix tapé l\'emporte, mais seulement si le carburant saisi est l\'E85', () => {
    initRentabilite();
    const p = document.getElementById('fPrix');
    p.value = '1.6';
    p.dispatchEvent(new Event('input', { bubbles: true }));
    expect(el().className).toContain('err');
    state.currentType = 'SP98';
    document.querySelector('[data-fuel-key]').click();
    expect(el().className).toContain('ok');
  });
  it('station sans SP98 : relevé du secteur, ignoré s\'il a plus de 7 jours', () => {
    state._stationPrices = { E85: '0.849' };
    secteur = { SP98: { prix: 1.7, date: iso(1) } };
    updateRentabilite();
    expect(texte()).toContain('1,36 €/L');
    expect(texte()).toContain('le moins cher du secteur');
    secteur = { SP98: { prix: 1.7, date: iso(12) } };
    updateRentabilite();
    expect(texte()).toBe('');
  });
  it('écart de prix des réglages déduit du SP98', () => {
    localStorage.setItem('suivi_e85_ecart_ref', '0.05');
    updateRentabilite();
    expect(texte()).toContain('1,40 €/L');
    expect(texte()).toContain('déduit');
  });
  it('masqué : plein passé, modification, véhicule non converti', () => {
    document.getElementById('fDate').value = iso(3);
    updateRentabilite();
    expect(texte()).toBe('');
    document.getElementById('fDate').value = iso();
    state._edition = true;
    updateRentabilite();
    expect(texte()).toBe('');
    state._edition = false;
    records = [plein('2026-01-01', 'Gazole', 1000, 40)];
    setFicheField('conversion', 'Moto', 'non');
    updateRentabilite();
    expect(texte()).toBe('');
  });
});
