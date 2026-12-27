// @vitest-environment jsdom
/** Tests — js/detour.js (W118) : gain d'une station moins chère, trajet déduit. */
import { describe, it, expect, beforeEach, vi } from 'vitest';

let records = [];
vi.mock('../js/historique.js', () => ({ getAllRecords: () => records }));

import { computeDetour, litresHabituels, consoPour, analyserDetours, buildDetour, etiquetteDetour }
  from '../js/detour.js';
import { state } from '../js/state.js';

const E85 = 'SuperEthanol E85';
const plein = (Date, km, litres, extra = {}) =>
  ({ Date, Type: E85, 'Véhicule': 'Auto', 'Km compteur': km, 'Nb. Litres': litres, 'Prix €/L': 0.8, ...extra });
const st = (name, dist, E85) => ({ name, dist, prices: { E85 } });
const texte = html => { const d = document.createElement('div'); d.innerHTML = html; return d.textContent.replace(/\s/g, ' '); };

beforeEach(() => {
  localStorage.clear();
  state.currentVehiculeNom = 'Auto';
  // 8 L/100 km, pleins de 40 L
  records = [plein('2026-01-01', 1000, 40), plein('2026-01-10', 1500, 40), plein('2026-01-20', 2000, 40)];
});

describe('computeDetour', () => {
  const base = { prixRef: 0.9, distRef: 1000, litres: 40, conso: 8 };
  it('gain sur le plein moins le carburant de l\'aller-retour', () => {
    const d = computeDetour({ ...base, prix: 0.8, dist: 6000 });
    expect(d.gain).toBeCloseTo(4, 6);
    expect(d.km).toBeCloseTo(13, 6);                 // 2 × 1,3 × 5 km
    expect(d.trajet).toBeCloseTo(13 * 0.08 * 0.8, 6);
    expect(d.net).toBeCloseTo(3.168, 6);
    expect(d.etat).toBe('ok');
  });
  it('moins chère mais trop loin : perte ; petit écart : neutre', () => {
    expect(computeDetour({ ...base, prix: 0.88, dist: 15000 }).etat).toBe('err');
    expect(computeDetour({ ...base, prix: 0.89, dist: 2000 }).etat).toBe('warn');
  });
});

describe('volume et conso du véhicule', () => {
  it('médiane des pleins complets, partiels écartés', () => {
    records.push(plein('2026-01-25', 2100, 5, { 'Plein partiel': 'oui' }));
    expect(litresHabituels(records, 'E85')).toBe(40);
    expect(litresHabituels([], 'E85')).toBe(0);
  });
  it('conso mesurée, sinon déduite de l\'autre carburant', () => {
    expect(consoPour(records, 'E85')).toEqual({ conso: 8, mesuree: true });
    const sp = consoPour(records, 'SP98');
    expect(sp.mesuree).toBe(false);
    expect(sp.conso).toBeGreaterThan(0);
    expect(sp.conso).toBeLessThan(8);
    expect(consoPour(records, 'GAZOLE').conso).toBe(0);
  });
});

describe('analyserDetours', () => {
  it('retient le meilleur gain net, pas le prix le plus bas', () => {
    const l = [st('Loin', 18000, 0.78), st('Moyen', 4000, 0.80), st('Près', 1000, 0.90)];
    const a = analyserDetours(l, 'E85');
    expect(a.ref.name).toBe('Près');
    expect(a.best.name).toBe('Moyen');
    expect(texte(buildDetour(a, 'E85'))).toContain('Détour rentable : Moyen');
    expect(texte(etiquetteDetour(a, l[2]))).toBe('la plus proche');
    expect(texte(etiquetteDetour(a, l[1]))).toMatch(/^\+3,50 € net$/);
  });
  it('aucun détour rentable quand la plus proche est la moins chère', () => {
    const a = analyserDetours([st('Près', 1000, 0.8), st('Loin', 9000, 0.85)], 'E85');
    expect(a.best).toBeNull();
    expect(texte(buildDetour(a, 'E85'))).toContain('Aucun détour rentable');
  });
  it('à distance égale, la moins chère est la référence', () => {
    expect(analyserDetours([st('A', 1000, 0.9), st('B', 1000, 0.8)], 'E85').ref.name).toBe('B');
  });
  it('dit ce qui manque, sans inventer de chiffre', () => {
    const l = [st('Près', 1000, 0.9), st('Loin', 4000, 0.8)];
    records = [plein('2026-01-01', 1000, 40)];
    expect(analyserDetours(l, 'E85').etat).toBe('pleins');
    records = [];
    expect(analyserDetours(l, 'E85').etat).toBe('rien');   // historique en cours de chargement
    state.currentVehiculeNom = '';
    expect(analyserDetours(l, 'E85').etat).toBe('vehicule');
    expect(etiquetteDetour({ etat: 'vehicule' }, l[0])).toBe('');
    expect(buildDetour(analyserDetours([l[0]], 'E85'), 'E85')).toBe('');
  });
  it('se tait pour un carburant que le véhicule ne prend pas', () => {
    const l = [1, 2].map(i => ({ name: 'S' + i, dist: i * 1000, prices: { GAZOLE: 1.7 } }));
    expect(analyserDetours(l, 'GAZOLE').etat).toBe('rien');
  });
  it('échappe le nom des stations', () => {
    const a = analyserDetours([st('<b>P', 1000, 0.9), st('<i>L', 2000, 0.8)], 'E85');
    expect(buildDetour(a, 'E85')).not.toMatch(/<b>|<i>/);
  });
});
