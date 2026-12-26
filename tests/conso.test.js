// @vitest-environment node
/**
 * Tests : js/conso.js (W111), calcul de consommation partagé app / Apps Script / Excel.
 * Les cas de tests/fixtures/conso-cas.json sont aussi ceux de vba/modTests.bas.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import * as app from '../js/conso.js';
import { SOURCE, CIBLE, versGas } from '../scripts/sync-conso.mjs';

const CAS = JSON.parse(readFileSync(new URL('./fixtures/conso-cas.json', import.meta.url), 'utf8'));
const versPleins = (lignes, veh = 'Z900') => lignes.map(([date, type, km, litres, partiel], i) =>
  ({ ref: i, veh, date, type, km, litres, partiel, cout: litres }));

/* Apps Script : tous les .gs partagent un même espace global, comme en production. */
const DIR = dirname(CIBLE);
const gas = vm.createContext({ console, Logger: { log() {} } });
readdirSync(DIR).filter(f => f.endsWith('.gs')).sort()
  .forEach(f => vm.runInContext(readFileSync(join(DIR, f), 'utf8'), gas, { filename: f }));

describe.each([['app', app], ['Apps Script', gas]])('règle de calcul : %s', (_n, c) => {
  it.each(CAS.map(x => [x.nom, x]))('%s', (_nom, x) => {
    const m = c.consoMesures(versPleins(x.pleins));
    expect(m.map(s => [s.carburant, s.litres, s.km, Number(s.conso.toFixed(6))]))
      .toEqual(x.mesures);
    expect(c.consoTotaux(m, 'E85').conso).toBeCloseTo(x.e85, 6);
    expect(c.consoTotaux(m, 'SP98').conso).toBeCloseTo(x.sp98, 6);
  });
});

describe('Conso.gs', () => {
  it('est la copie exacte de js/conso.js (sinon : npm run sync:conso)', () => {
    expect(readFileSync(CIBLE, 'utf8').replace(/\r\n/g, '\n')).toBe(versGas(readFileSync(SOURCE, 'utf8')));
  });
});

describe('conso : autres garanties', () => {
  it('ne mélange pas les véhicules et accepte un ordre quelconque', () => {
    const a = versPleins(CAS[0].pleins, 'A').reverse(), b = versPleins(CAS[1].pleins, 'B');
    const m = app.consoMesures([...a, ...b]);
    expect(m.filter(s => s.veh === 'A').map(s => Math.round(s.conso))).toEqual([7, 6]);
    expect(m.filter(s => s.veh === 'B').map(s => Math.round(s.conso))).toEqual([7]);
  });

  it('surconso : bornée, et 0 quand elle n’est pas mesurable', () => {
    const m = (carburant, litres) => ({ carburant, litres, km: 100, cout: 0 });
    expect(app.consoSurconso([m('E85', 7.5), m('SP98', 6)])).toBeCloseTo(0.25, 6);
    expect(app.consoSurconso([m('E85', 12), m('SP98', 6)])).toBe(0.40);
    expect(app.consoSurconso([m('E85', 7)])).toBe(0);
    expect(app.consoSurconso([m('E85', 5), m('SP98', 6)])).toBe(0);
  });

  it('km d’une période : comptés depuis le dernier relevé d’avant', () => {
    const p = versPleins([['2026-01-28', 'E85', 1000, 10, ''], ['2026-02-05', 'E85', 1200, 10, ''], ['2026-02-20', 'E85', 1500, 10, '']]);
    const t = (a, m) => new Date(a, m, 1).getTime();
    expect(app.consoKmPeriode(p, t(2026, 1), t(2026, 2))).toBe(500);
    expect(app.consoKmPeriode(p, t(2026, 0), t(2026, 1))).toBe(0);
    expect(app.consoKmPeriode(p, t(2026, 0), t(2027, 0))).toBe(500);
  });

  it('reconnaît les valeurs de la case « plein partiel »', () => {
    [true, 'Oui', 'oui', ' OUI ', 'true', 'x', 1].forEach(v => expect(app.consoEstPartiel(v)).toBe(true));
    [false, '', null, undefined, 'Non', 0].forEach(v => expect(app.consoEstPartiel(v)).toBe(false));
  });
});

describe('Apps Script : rapport mensuel', () => {
  const E = vm.runInContext('HEADERS', gas);
  const ligne = o => E.map(h => o[h] ?? '');
  const base = { Type: 'SuperEthanol E85', 'Véhicule': 'Z900', 'Prix €/L': 0.8, 'SP98 station (€/L)': 1.8 };
  const data = [E,
    ligne({ ...base, Date: new Date(2026, 5, 28), 'Km compteur': 1000, 'Nb. Litres': 14 }),
    ligne({ ...base, Date: new Date(2026, 6, 5),  'Km compteur': 1200, 'Nb. Litres': 5, 'Plein partiel': 'Oui' }),
    ligne({ ...base, Date: new Date(2026, 6, 20), 'Km compteur': 1400, 'Nb. Litres': 23 }),
    ligne({ ...base, Date: new Date(2026, 6, 21), 'Km compteur': 1410, 'Nb. Litres': 30, 'Supprimé': '2026-07-22' }),
    ligne({ ...base, Date: new Date(2026, 6, 22), 'Km compteur': 1420, 'Nb. Litres': 30, Email: 'autre@exemple.fr' }),
  ];
  it('conso plein à plein, sans pleins supprimés ni pleins d’un autre compte', () => {
    const s = gas.calculerStatsRapport(gas.lignesProprietaire_(data), new Date(2026, 6, 1), new Date(2026, 7, 1), 0.2);
    expect(s.nbPleins).toBe(2);
    expect(s.kmParcourus).toBe(400);
    expect(s.consoMoy).toBeCloseTo(7, 6);
  });
  it('bilan annuel : même conso', () => {
    const s = gas.calculerWrapped(gas.lignesProprietaire_(data), 2026, 0.2);
    expect(s.kmParcourus).toBe(400);
    expect(s.consoMoy).toBeCloseTo(7, 6);
  });
});
