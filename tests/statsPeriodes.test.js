// @vitest-environment jsdom
/** Tests — W126 : carte Stats après une longue pause, périodes affichées, projection dépassée. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const H = vi.hoisted(() => ({ records: [] }));
vi.mock('../js/historique.js', () => ({
  getAllRecords: () => H.records, forceRefreshHistorique: () => Promise.resolve(),
}));
vi.mock('../js/comparatif.js', () => ({ renderComparatif: () => {} }));
vi.mock('../js/statsApi.js', () => ({ getCachedServerStats: () => null, getServerStats: () => Promise.resolve(null) }));
vi.mock('../js/secteur.js', () => ({ getSectorSeries: () => [], loadSectorPricesFor: () => Promise.resolve() }));

import { renderStats } from '../js/stats.js';
import { buildRentaBar } from '../js/statsCharts.js';
import { state } from '../js/state.js';

const plein = (Date, km, prix) => ({
  Date, 'Km compteur': km, 'Nb. Litres': 40, 'Prix €/L': prix, Type: 'SuperEthanol E85',
  'Véhicule': 'Test', 'SP98 station (€/L)': 1.9,
});
const box = () => document.getElementById('statsBox').textContent.replace(/\s+/g, ' ');

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-15T12:00:00'));
  localStorage.clear();
  localStorage.setItem('suivi_e85_kit_prix', '900');
  document.body.innerHTML = '<div id="statsBox"></div>';
  state.currentVehiculeNom = 'Test'; state.currentType = 'E85';
  H.records = [plein('2026-01-10', 10000, 0.8), plein('2026-02-10', 10500, 0.8), plein('2026-03-10', 11000, 0.7)];
});
afterEach(() => vi.useRealTimers());

describe('Carte Stats (W126)', () => {
  it('reste affichée après 6 mois sans plein, rentabilité comprise', () => {
    renderStats();
    expect(box()).toContain('Aucun plein depuis 6 mois (dernier le 10/03/2026)');
    expect(box()).toContain('Atteinte de rentabilité');
    expect(box()).toContain('Économie nette');
    expect(box()).toContain('8.0L / 100 km'.replace('8.0L', '8.0 L'));
    expect(box()).toContain('5.6 €');                 // 8 L × dernier prix payé (0,70 €)
    expect(box()).toContain('au dernier prix payé');
    expect(document.querySelector('.prediction-box')).toBeNull();
  });

  it('chaque chiffre porte sa propre période', () => {
    H.records.push(plein('2026-12-01', 11500, 0.9));
    renderStats();
    const cells = [...document.querySelectorAll('.stat')].map(c => c.querySelector('.stat-periode').textContent);
    expect(cells).toEqual(['tous les pleins', 'prix moyen sur 6 mois', '6 derniers mois', 'depuis le début']);
    expect(document.querySelector('.stats-sub').textContent).toBe('1 plein sur les 6 derniers mois · Test');
  });

  it('sans aucun plein : message habituel', () => {
    H.records = [];
    renderStats();
    expect(box()).toContain('Pas assez de données');
  });

  it('date de rentabilité déjà passée : seul le kilométrage est annoncé', () => {
    const s = { coutTotalConversion: 900, econBrute: 500, econNette: -400, e85SpanMonths: 5 };
    const p = { atteint: false, margeJours: 0, kmCible: 15000, n: 6 };
    const passee = buildRentaBar({ ...s, projection: { ...p, date: new Date('2026-06-01') } });
    expect(passee).toMatch(/15.000 km<\/strong> au compteur/);
    expect(passee).not.toContain('juin 2026');
    expect(buildRentaBar({ ...s, projection: { ...p, date: new Date('2027-06-01') } })).toContain('juin 2027');
  });
});
