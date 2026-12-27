// @vitest-environment jsdom
/* W122 : autonomie prudente et mélange estimé dans le réservoir. */
import { describe, it, expect, beforeEach, vi } from 'vitest';

let pleins = [];
vi.mock('../js/historique.js', () => ({ getAllRecords: () => pleins }));

const { consosReservoir, etatReservoir, RESERVE_PART } = await import('../js/reservoir.js');
const { texteMelange, texteCompteur, renderReservoir } = await import('../js/reservoirUI.js');
const { setFicheField } = await import('../js/fiche.js');
const { state } = await import('../js/state.js');

const V = 'Moto test';
const p = (Date, km, litres, Type = 'SuperEthanol E85', partiel = '') =>
  ({ Date, 'Km compteur': km, 'Nb. Litres': litres, Type, 'Véhicule': V, 'Plein partiel': partiel });
const etat = (recs, cap = 20) => etatReservoir(recs, V, cap, 0.25);
// Conso constante de 8 L/100 à l'E85.
const base = [p('2026-01-01', 1000, 16), p('2026-01-10', 1200, 16), p('2026-01-20', 1400, 16)];

describe('mélange', () => {
  it('un plein de SP98 sur un reste d\'E85', () => {
    const e = etat([...base, p('2026-01-30', 1550, 12, 'SP98')]);
    expect(e.e85Min).toBeCloseTo((8 / 20) * (1 - 0.2 ** 3), 5);   // 8 L d'E85 sous 12 L de SP98
    expect(e.e85Max).toBeCloseTo(8 / 20, 5);
    expect(texteMelange(e)).toBe('environ 40 % d\'E85');
  });
  it('contenu de départ inconnu : fourchette, qui se resserre', () => {
    expect(texteMelange(etat([p('2026-01-01', 1000, 10)]))).toBe('entre 50 et 100 % d\'E85');
    expect(texteMelange(etat(base))).toBe('presque uniquement de l\'E85');
  });
  it('plein partiel : le reste se déduit des km', () => {
    const e = etat([...base, p('2026-01-25', 1500, 6, 'SP98', 'Oui')]);
    expect(e.niveau).toBeCloseTo(20 - 8 + 6, 0);
    expect(e.e85Max).toBeCloseTo(12 / 18, 1);
  });
  it('pas de mélange pour un véhicule sans E85', () => {
    const e = etat([p('2026-01-01', 1000, 16, 'Gazole'), p('2026-01-10', 1200, 16, 'Gazole')]);
    expect(texteMelange(e)).toBe('');
    expect(e.autonomie).toBeGreaterThan(0);
  });
  it('des litres supérieurs à la contenance ne cassent rien', () => {
    const e = etat([...base, p('2026-01-30', 1700, 22, 'SP98')]);
    expect(e.niveau).toBe(20);
    expect(e.e85Max).toBe(0);
  });
});

describe('autonomie', () => {
  it('reste sous l\'autonomie réelle, réserve et majoration comprises', () => {
    const e = etat(base);
    expect(e.conso).toBeCloseTo(8 * 1.2, 5);          // deux mesures : +20 %
    expect(e.autonomie).toBe(Math.floor(20 * (1 - RESERVE_PART) / 9.6 * 10) * 10);
    expect(e.autonomie).toBeLessThan(20 / 8 * 100);
    expect(e.limiteKm).toBe(1400 + e.autonomie);
  });
  it('déduit la conso d\'un carburant jamais mesuré', () => {
    const c = consosReservoir([{ t: 1, carburant: 'E85', litres: 8, km: 100, conso: 8 }], 0.25);
    expect(c.autre).toBeCloseTo(6.4, 5);
  });
  it('un plein aberrant sur dix ne fait pas exploser la majoration', () => {
    const m = Array.from({ length: 10 }, (_, i) => ({ t: i, carburant: 'E85', litres: i === 4 ? 16 : 8, km: 100, conso: i === 4 ? 16 : 8 }));
    expect(consosReservoir(m, 0.25).marge).toBe(1.1);
  });
  it('plein partiel : autonomie plus courte qu\'après un plein complet', () => {
    const e = etat([...base, p('2026-01-25', 1550, 3, undefined, 'Oui')]);
    expect(e.complet).toBe(false);
    expect(e.autonomie).toBeLessThan(etat(base).autonomie);
  });
  it('rien d\'affirmé sans kilométrage, sans mesure ou sans contenance', () => {
    expect(etat([...base, p('2026-01-25', '', 3, undefined, 'Oui')]).autonomie).toBeNull();
    const sansKm = etat([...base, p('2026-01-25', '', 10)]);
    expect(sansKm.autonomie).toBeGreaterThan(0);
    expect(sansKm.limiteKm).toBeNull();
    expect(etat([...base, p('2026-01-25', 140, 10)]).limiteKm).toBeNull();   // compteur qui recule
    expect(etat(base.slice(0, 1)).autonomie).toBeNull();
    expect(etat(base, '')).toBeNull();
    expect(etat([])).toBeNull();
  });
});

describe('compteur saisi', () => {
  const e = { km: 1400, limiteKm: 1580 };
  it('reste, limite atteinte, compteur trop bas', () => {
    expect(texteCompteur(e, '1500')).toEqual({ texte: 'Encore environ 80 km avant de refaire le plein.', etat: 'ok' });
    expect(texteCompteur(e, '1580').texte).toMatch(/^Limite prudente atteinte/);
    expect(texteCompteur(e, '900').etat).toBe('warn');
    expect(texteCompteur(e, '').texte).toBe('');
  });
});

describe('tuile de l\'accueil', () => {
  const box = () => document.getElementById('homeReservoir');
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<div id="homeReservoir" hidden></div>';
    state.currentVehiculeNom = '';
    pleins = base;
  });
  it('demande la contenance, puis affiche la limite', () => {
    renderReservoir();
    expect(box().querySelector('[data-reservoir-veh]').dataset.reservoirVeh).toBe(V);
    setFicheField('reservoir', V, 20);
    renderReservoir();
    expect(box().querySelector('.hr-main').textContent).toMatch(/Refaire le plein avant 1.580 km au compteur/);
    expect(box().textContent).toContain('le voyant de réserve passent avant');
  });
  it('garde le compteur saisi au rafraîchissement', () => {
    setFicheField('reservoir', V, 20);
    renderReservoir();
    box().querySelector('details').open = true;
    document.getElementById('reservoirKm').value = '1500';
    renderReservoir();
    expect(box().querySelector('details').open).toBe(true);
    expect(document.getElementById('reservoirReste').textContent).toContain('80');
  });
  it('masquée sans plein, nom de véhicule échappé', () => {
    pleins = [];
    renderReservoir();
    expect(box().hidden).toBe(true);
    pleins = base.map(r => ({ ...r, 'Véhicule': '<img src=x>' }));
    renderReservoir();
    expect(box().querySelector('img')).toBeNull();
  });
});
