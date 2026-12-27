// @vitest-environment jsdom
/** Tests — W119 : indice de confiance et fourchette de l'économie E85. */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const H = vi.hoisted(() => ({ records: [] }));
vi.mock('../js/historique.js', () => ({
  getAllRecords: () => H.records, forceRefreshHistorique: () => Promise.resolve(),
}));
vi.mock('../js/comparatif.js', () => ({ renderComparatif: () => {} }));
vi.mock('../js/statsApi.js', () => ({ getCachedServerStats: () => null, getServerStats: () => Promise.resolve(null) }));
vi.mock('../js/secteur.js', () => ({ getSectorSeries: () => [], loadSectorPricesFor: () => Promise.resolve() }));

import { computeFiabilite, buildFiabilite } from '../js/fiabilite.js';
import { renderStats } from '../js/stats.js';
import { state } from '../js/state.js';

const mesure = (carburant, conso, km = 500) => ({ carburant, conso, km, litres: km * conso / 100, cout: 0 });
/** n mesures autour de `conso`, alternant ± `ecart` (relatif). */
const serie = (carburant, conso, n, ecart = 0.05) =>
  Array.from({ length: n }, (_, i) => mesure(carburant, conso * (1 + (n % 2 && i === n - 1 ? 0 : i % 2 ? -ecart : ecart))));

function evaluer({ mesures, surconso = 0.25, sansPrix = 0, ...reste }) {
  const pleins = Array.from({ length: 20 }, (_, i) => ({ litres: 40, prixRef: i < sansPrix ? 0 : 1.7 + (i % 3) * 0.1 }));
  return computeFiabilite({ mesures, surconso, isDiesel: false, pleins, coutE85: 600,
                            coutRef: 800 * 1.8 / (1 + surconso), conversion: 400, ...reste });
}
const e85 = serie('E85', 8.75, 20);
const largeur = f => f.brute.max - f.brute.min;

describe('computeFiabilite (W119)', () => {
  it('3 mesures SP98 : moyenne, et la fourchette contient l\'économie affichée', () => {
    const f = evaluer({ mesures: [...serie('SP98', 7, 3), ...e85] });
    expect(f.niveau).toBe('moyenne');
    expect(f.nbRef).toBe(3);
    const econ = 800 * 1.8 / 1.25 - 600;
    expect(f.brute.min).toBeLessThan(econ);
    expect(f.brute.max).toBeGreaterThan(econ);
    expect(f.nette.min).toBeCloseTo(f.brute.min - 400, 6);
  });

  it('plus de mesures SP98 : fourchette plus étroite et fiabilité élevée', () => {
    const peu = evaluer({ mesures: [...serie('SP98', 7, 3), ...e85] });
    const bcp = evaluer({ mesures: [...serie('SP98', 7, 20), ...e85] });
    expect(largeur(bcp)).toBeLessThan(largeur(peu));
    expect(bcp.niveau).toBe('elevee');
  });

  it('deux mesures identiques ne suffisent pas à annoncer une fourchette étroite', () => {
    const f = evaluer({ mesures: [...serie('SP98', 7, 2, 0), ...serie('E85', 8.75, 2, 0)] });
    expect(f.niveau).toBe('faible');
    expect(f.surconso.max - f.surconso.min).toBeGreaterThan(0.1);
  });

  it('la fourchette de surconso reste entre 15 et 40 %', () => {
    const f = evaluer({ mesures: [...serie('SP98', 7, 3, 0.2), ...e85] });
    expect(f.surconso.min).toBeGreaterThanOrEqual(0.15);
    expect(f.surconso.max).toBeLessThanOrEqual(0.40);
  });

  it('mesure hors limites : la fourchette montre la mesure et la valeur retenue', () => {
    const f = evaluer({ mesures: [...serie('SP98', 7, 10, 0.02), ...serie('E85', 11.2, 20, 0.02)], surconso: 0.40 });
    expect(f.surconso.etat).toBe('horsLimites');
    expect(f.niveau).toBe('faible');
    expect(f.surconso.min).toBeCloseTo(0.40, 6);
    expect(f.surconso.max).toBeGreaterThan(0.60);
    expect(buildFiabilite(f, 'SP98')).toContain('Les pleins donnent 60 %');
  });

  it('sans mesure SP98 : toute la plage plausible, fiabilité faible', () => {
    const f = evaluer({ mesures: e85, surconso: 0.20 });
    expect(f.surconso).toMatchObject({ etat: 'estimee', min: 0.15, max: 0.40 });
    expect(f.niveau).toBe('faible');
    expect(buildFiabilite(f, 'SP98')).toContain('estimée faute de mesure SP98');
  });

  it('conso E85 inférieure au SP98 : estimée et signalée', () => {
    const f = evaluer({ mesures: [...serie('SP98', 9, 5), ...e85], surconso: 0.20 });
    expect(f.surconso.etat).toBe('incoherente');
    expect(buildFiabilite(f, 'SP98')).toContain('plein partiel non coché');
  });

  it('des prix manquants élargissent la fourchette et sont comptés', () => {
    const mesures = [...serie('SP98', 7, 20), ...e85];
    const f = evaluer({ mesures, sansPrix: 10 });
    expect(largeur(f)).toBeGreaterThan(largeur(evaluer({ mesures })));
    expect(buildFiabilite(f, 'SP98')).toContain('manquant sur 10 pleins E85 sur 20');
  });

  it('aucun prix de référence, ou plusieurs véhicules : pas de fourchette', () => {
    expect(evaluer({ mesures: e85, sansPrix: 20 })).toMatchObject({ raison: 'prix', brute: null, niveau: 'faible' });
    const f = evaluer({ mesures: e85, nbVehicules: 2 });
    expect(f).toMatchObject({ raison: 'vehicules', brute: null });
    expect(buildFiabilite(f, 'SP98')).toContain('choisissez un véhicule');
  });

  it('référence diesel : mesurée sur l\'autre véhicule, sinon faible', () => {
    const commun = { mesures: e85, isDiesel: true, surconso: 0.6 };
    expect(evaluer({ ...commun, mesuresDiesel: serie('GAZOLE', 5.5, 12) }).surconso.etat).toBe('mesuree');
    expect(evaluer(commun)).toMatchObject({ niveau: 'faible', surconso: { etat: 'estimee' } });
    expect(evaluer({ ...commun, mesures: [] }).raison).toBe('conso');
  });

  it('aucun plein E85 : rien', () => {
    expect(computeFiabilite({ mesures: [], pleins: [] })).toBeNull();
    expect(buildFiabilite(null)).toBe('');
  });
});

describe('Carte Stats (W119)', () => {
  const plein = (Date, km, litres, Type) => ({ Date, 'Km compteur': km, 'Nb. Litres': litres, Type,
    'Prix €/L': Type.includes('98') ? 1.8 : 0.8, 'Véhicule': 'Test', 'SP98 station (€/L)': 1.8 });
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('suivi_e85_kit_prix', '100');
    document.body.innerHTML = '<div id="statsBox"></div>';
    state.currentVehiculeNom = 'Test'; state.currentType = 'E85';
    H.records = [
      plein('2026-01-01', 10000, 35, 'Super 98'), plein('2026-01-10', 10500, 35, 'Super 98'),
      plein('2026-01-20', 11000, 36, 'Super 98'), plein('2026-01-30', 11500, 34, 'SuperEthanol E85'),
      plein('2026-02-10', 12000, 43, 'SuperEthanol E85'), plein('2026-02-20', 12500, 44, 'SuperEthanol E85'),
    ];
  });

  it('affiche la fourchette sous l\'économie nette, le détail déplié le reste', () => {
    renderStats();
    const d = document.querySelector('#statsBox .econ-net + details.fiab');
    expect(d.textContent).toContain('sur 3 mesures SP98 et 2 E85');
    d.open = true;
    renderStats();
    expect(document.querySelector('details.fiab').open).toBe(true);
  });

  it('absent pour un véhicule sans E85', () => {
    localStorage.clear();
    H.records = H.records.slice(0, 3);
    renderStats();
    expect(document.querySelector('.fiab')).toBeNull();
  });
});
