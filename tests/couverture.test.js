import { describe, it, expect } from 'vitest';
import { computeCouverture, buildCouverture } from '../js/couverture.js';

const maintenant = new Date('2026-12-26T12:00:00');
const debutE85   = new Date('2026-02-24T12:00:00');   // ≈ 10 mois
const base = { econBrute: 400, conversion: 500, debutE85, maintenant };

describe('computeCouverture (W115)', () => {
  it('additionne conversion et dépenses courantes', () => {
    const c = computeCouverture({ ...base, courantes: [{ date: '2026-05-01', montant: 200 }, { date: '2026-06-01', montant: 100 }] });
    expect(c.frais).toBe(800);
    expect(c.pct).toBe(50);
    expect(c.solde).toBe(-400);
    expect(c.couvert).toBe(false);
  });

  it('couvert dès que l\'économie égale les frais', () => {
    expect(computeCouverture({ ...base, econBrute: 500, courantes: [] }).couvert).toBe(true);
  });

  it('économie négative : 0 %, reste supérieur aux frais', () => {
    const c = computeCouverture({ ...base, econBrute: -50, courantes: [] });
    expect(c.pct).toBe(0);
    expect(c.solde).toBe(-550);
  });

  it('rien à couvrir : null', () => {
    expect(computeCouverture({ ...base, conversion: 0 })).toBeNull();
    expect(buildCouverture(null)).toBe('');
  });

  it('le rythme ignore les dépenses antérieures au 1er plein E85, pas le total', () => {
    const c = computeCouverture({ ...base, courantes: [{ date: '2025-06-01', montant: 300 }, { date: '2026-02-24', montant: 100 }] });
    expect(c.courant).toBe(400);
    expect(c.rythme.econ).toBeCloseTo(40, 0);
    expect(c.rythme.courant).toBeCloseTo(10, 0);
  });

  it('pas de rythme avec moins de 2 mois de recul ou sans plein E85', () => {
    expect(computeCouverture({ ...base, debutE85: new Date('2026-12-01') }).rythme).toBeNull();
    expect(computeCouverture({ ...base, debutE85: null }).rythme).toBeNull();
  });
});

describe('buildCouverture (W115)', () => {
  const html = p => buildCouverture(computeCouverture({ ...base, ...p }));

  it('écart qui se réduit ou non selon les deux rythmes', () => {
    expect(html({ courantes: [{ date: '2026-05-01', montant: 100 }] })).toContain('se réduit');
    expect(html({ courantes: [{ date: '2026-05-01', montant: 900 }] })).toContain('ne rattrape pas');
  });

  it('n\'affiche pas 100 % avant la couverture complète', () => {
    const h = html({ econBrute: 499, courantes: [] });
    expect(h).toContain('· 99 %');
    expect(h).toContain('reste 1 €');
  });

  it('invite à saisir les dépenses quand il n\'y en a aucune', () => {
    expect(html({ courantes: [] })).toContain('Aucune dépense courante');
  });
});
