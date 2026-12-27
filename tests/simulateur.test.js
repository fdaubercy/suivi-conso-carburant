// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { kmParAn, partE85, dateAmortissement, simuler, buildResultat, preparerSimulation,
         buildSimulateur, initSimulateur } from '../js/simulateur.js';
import { computeCouverture } from '../js/couverture.js';

const maintenant = new Date('2026-12-26T12:00:00');
// 6 L/100 à l'E85, réf. 2 €/L × 0,8 = 1,60 : à 0,80 €/L, 4,8 c gagnés par km.
const base = { econ: 600, conversion: 500, frais: 1080, courantAn: 240, conso: 6, ratioConso: 0.8,
               prixRef: 2, part: 1, maintenant, courantConnu: true, refShort: 'SP98',
               amortieLe: new Date('2026-09-10T12:00:00'), defaut: { prix: 0.8, km: 10000 } };
const ans = d => (d - maintenant) / 86400000 / 365.25;

describe('simuler (W124)', () => {
  it('déduit les dépenses courantes de l\'économie annuelle', () => {
    const s = simuler(base, base.defaut);
    expect(s.ecoAn).toBeCloseTo(480, 6);
    expect(s.soldeAn).toBeCloseTo(240, 6);
    expect(ans(s.dateFrais)).toBeCloseTo(2, 3);      // reste 480 ÷ 240
    expect(s.dateConversion).toBeNull();             // déjà amortie
  });

  it('conversion : ne compte pas les dépenses courantes', () => {
    const s = simuler({ ...base, econ: 260 }, base.defaut);
    expect(ans(s.dateConversion)).toBeCloseTo(0.5, 3);
  });

  it('les seuils km et prix annulent exactement le solde annuel', () => {
    const s = simuler(base, { prix: 0.8, km: 4000 });
    expect(s.dateFrais).toBeNull();
    expect(s.kmMin).toBeCloseTo(5000, 6);
    expect(simuler(base, { prix: 0.8, km: s.kmMin }).soldeAn).toBeCloseTo(0, 6);
    expect(simuler(base, { prix: s.prixMax, km: 4000 }).soldeAn).toBeCloseTo(0, 6);
  });

  it('frais déjà couverts : date d\'épuisement de l\'avance si les dépenses l\'emportent', () => {
    const couvert = { ...base, econ: 1200 };          // 120 € d'avance
    expect(simuler(couvert, base.defaut).dateFrais).toBeNull();
    expect(ans(simuler(couvert, { prix: 0.8, km: 2500 }).dateFrais)).toBeCloseTo(1, 3);
  });

  it('au-delà de 30 ans : pas de date', () => {
    expect(simuler(base, { prix: 0.8, km: 5100 }).dateFrais).toBeNull();
  });

  it('la part des km à l\'E85 réduit l\'économie', () => {
    expect(simuler({ ...base, part: 0.5 }, base.defaut).ecoAn).toBeCloseTo(240, 6);
  });
});

describe('buildResultat (W124)', () => {
  it('conversion amortie : date réelle ; frais : mois estimé', () => {
    const h = buildResultat(base, base.defaut);
    expect(h).toContain('10/09/2026');
    expect(h).toContain('décembre 2028');
    expect(h).not.toContain('valeurs actuelles');
  });
  it('donne l\'écart avec les valeurs actuelles', () => {
    expect(buildResultat(base, { prix: 0.8, km: 15000 })).toContain('12 mois plus tôt');
  });
  it('jamais couverts : indique les deux seuils', () => {
    const h = buildResultat(base, { prix: 0.8, km: 4000 });
    expect(h).toContain('jamais couverts');
    expect(h).toMatch(/plus de 5\s000 km par an ou payer l'E85 moins de 0,60 €\/L/);
  });
  it('E85 trop cher : aucun seuil de km proposé', () => {
    const h = buildResultat({ ...base, econ: 100 }, { prix: 1.65, km: 10000 });
    expect(h).toContain('ne fait rien gagner');
    expect(h).toContain('jamais amortie');
    expect(h).not.toContain('il faudrait');
  });
});

const E85 = 'SuperEthanol E85';
const plein = (Date_, km, Type = E85, l = 30) => ({ Date: Date_, 'Km compteur': km, Type, 'Nb. Litres': l, 'Prix €/L': 0.8 });
const estE85 = r => r.Type === E85;

describe('lecture des pleins (W124)', () => {
  it('km par an : les 12 derniers mois seulement', () => {
    const r = [plein('2024-01-01', 1000), plein('2025-06-01', 20000), plein('2026-06-01', 26000)];
    expect(kmParAn(r)).toBeCloseTo(6000 / 365 * 365.25, 3);
  });
  it('km par an : null sous 60 jours de recul', () => {
    expect(kmParAn([plein('2026-05-01', 1000), plein('2026-06-01', 2000)])).toBeNull();
    expect(kmParAn([])).toBeNull();
  });
  it('part E85 : à distance égale, sans les pleins d\'avant la conversion', () => {
    const r = [plein('2026-01-01', 1000, 'Super 98', 500), plein('2026-02-01', 1500, E85, 37.5), plein('2026-03-01', 2000, 'Super 98', 10)];
    expect(partE85(r, estE85, 0.25)).toBeCloseTo(0.75, 6);
  });
  it('date d\'amortissement : premier plein où le cumul atteint le coût, dans l\'ordre des dates', () => {
    const r = [plein('2026-03-01', 3), plein('2026-01-01', 1), plein('2026-02-01', 2)];
    expect(dateAmortissement(r, () => 50, 100).getMonth()).toBe(1);
    expect(dateAmortissement(r, () => 50, 151)).toBeNull();
  });
});

describe('bloc et curseurs (W124)', () => {
  const pleins = [plein('2026-02-01', 1000), plein('2026-06-01', 4000), plein('2026-12-01', 8000)];
  const params = (p = {}) => ({
    couverture: computeCouverture({ econBrute: 100, conversion: 500, courantes: [], debutE85: new Date('2026-02-01'), maintenant }),
    records: pleins, pleinsE85: pleins, estE85, conso: 6, rm: { ratioConso: 0.8, refPriceFromFill: (_, m) => m },
    refMoyen: 2, refShort: 'SP98', surconso: 0.25, ecoOf: () => 33, veh: 'Moto', depuis: new Date('2026-06-26'), maintenant, ...p });

  beforeEach(() => { document.body.innerHTML = '<div id="statsBox"></div>'; initSimulateur(); });
  const box = () => document.getElementById('statsBox');
  const regler = (id, v) => {
    const el = document.getElementById(id);
    el.value = v; el.dispatchEvent(new Event('input', { bubbles: true }));
  };

  it('null sans frais, sans conso ou sans prix de référence', () => {
    expect(preparerSimulation(params({ couverture: null }))).toBeNull();
    expect(preparerSimulation(params({ conso: 0 }))).toBeNull();
    expect(preparerSimulation(params({ refMoyen: 0 }))).toBeNull();
    expect(buildSimulateur(null)).toBe('');
  });

  it('sans plein récent, reprend le prix du dernier', () => {
    const b = preparerSimulation(params({ depuis: new Date('2026-12-20') }));
    expect(b.defaut.prix).toBe(0.8);
  });

  it('un curseur change le résultat, un nouveau rendu garde le choix, le bouton le remet', () => {
    const b = preparerSimulation(params());
    box().innerHTML = buildSimulateur(b);
    const depart = document.getElementById('simuResultat').textContent;
    expect(document.getElementById('simuReset').hidden).toBe(true);

    regler('simuKm', '2000');
    expect(document.getElementById('simuResultat').textContent).not.toBe(depart);
    box().innerHTML = buildSimulateur(b);
    expect(document.getElementById('simuKm').value).toBe('2000');

    document.getElementById('simuReset').click();
    expect(document.getElementById('simuKm').value).toBe(String(b.defaut.km));
    expect(document.getElementById('simuResultat').textContent).toBe(depart);
  });
});
