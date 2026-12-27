// @vitest-environment jsdom
/** Tests W121 : consommation été / hiver, à carburant égal. Données fictives. */
import { describe, it, expect } from 'vitest';
import { computeSaisons, comparerSaisons, buildSaisons } from '../js/saison.js';

const m = (date, conso, carburant = 'E85', veh = 'Test', km = 500) =>
  ({ veh, carburant, conso, km, litres: km * conso / 100, cout: 0, t: new Date(date + 'T12:00:00').getTime() });
const serie = (dates, consos, ...r) => dates.map((d, i) => m(d, consos[i % consos.length], ...r));
const ETE   = ['2026-04-01', '2026-06-10', '2026-08-10', '2026-10-31'];
const HIVER = ['2026-11-01', '2026-12-10', '2027-02-10', '2027-03-31'];

describe('computeSaisons (W121)', () => {
  it('compare novembre à mars au reste de l\'année', () => {
    const [l] = computeSaisons([...serie(ETE, [8]), ...serie(HIVER, [9.2])]);
    expect([l.ete.nb, l.hiver.nb]).toEqual([4, 4]);
    expect(l.ecart).toBeCloseTo(0.15);
    expect(l.net).toBe(true);
  });

  it('moyenne pondérée par les km', () => {
    const [l] = computeSaisons([...serie(ETE, [8]), m('2026-12-01', 8, 'E85', 'Test', 900),
      m('2026-12-10', 10, 'E85', 'Test', 100), m('2026-12-20', 8)]);
    expect(l.hiver.conso).toBeCloseTo((72 + 10 + 40) / 15);
  });

  it('le passage du SP98 à l\'E85 ne compte pas comme un effet de saison', () => {
    const [l, ...reste] = computeSaisons([...serie(ETE, [6.5], 'SP98'), ...serie(HIVER, [8.2])]);
    expect(reste).toEqual([]);
    expect(l.carburant).toBe('E85');
    expect(l.ecart).toBeNull();
  });

  it('une ligne par carburant comparable, mélanges écartés', () => {
    const l = computeSaisons([...serie(ETE, [8]), ...serie(HIVER, [9]), ...serie(ETE, [6.5], 'SP98'),
      ...serie(HIVER, [6.8], 'SP98'), ...serie(HIVER, [20], 'MIXTE')]);
    expect(l.map(x => x.carburant).sort()).toEqual(['E85', 'SP98']);
    expect(l.find(x => x.carburant === 'E85').ecart).toBeCloseTo(0.125);
  });

  it('un petit écart entre des pleins dispersés n\'est pas net', () => {
    const [l] = computeSaisons([...serie(ETE, [7, 9]), ...serie(HIVER, [7.4, 9.2])]);
    expect(l.ecart).toBeGreaterThan(0);
    expect(l.net).toBe(false);
    expect(buildSaisons([l])).toContain('trop faible pour conclure');
  });
});

describe('affichage (W121)', () => {
  const pleins = (veh, conso) => ['2026-08-01', '2026-08-10', '2026-08-20', '2026-09-01'].map((d, i) => ({
    Date: d, Type: 'SuperEthanol E85', 'Véhicule': veh, 'Km compteur': 1000 + i * 500, 'Nb. Litres': conso * 5, 'Prix €/L': 0.8,
  }));

  it('dit combien de pleins manquent, véhicules séparés et noms échappés', () => {
    const recs = [...pleins('<b>A', 8), ...pleins('B', 12)];
    const lignes = comparerSaisons(recs);
    expect(lignes.map(l => [l.veh, l.ete.nb, l.hiver.nb])).toEqual([['<b>A', 3, 0], ['B', 3, 0]]);
    const html = buildSaisons(lignes);
    expect(html).toContain('Il manque encore 3 pleins d\'hiver pour comparer');
    expect(html).toContain('&lt;b&gt;A');
    expect(comparerSaisons(recs, 'B')).toHaveLength(1);
  });

  it('annonce la hausse, la baisse ou l\'égalité', () => {
    const html = h => buildSaisons(computeSaisons([...serie(ETE, [8]), ...serie(HIVER, [h])]));
    expect(html(9.2)).toContain('15 % de plus l\'hiver</strong>, soit 1,2 L');
    expect(html(6.8)).toContain('15 % de moins l\'hiver');
    expect(html(8)).toContain('Même consommation');
  });

  it('rien sans mesure', () => {
    expect(buildSaisons(comparerSaisons([]))).toBe('');
    expect(buildSaisons(computeSaisons([m('2026-08-01', 8, 'MIXTE')]))).toBe('');
  });
});
