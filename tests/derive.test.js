// @vitest-environment jsdom
/** Tests — W120 : alerte de consommation anormale. Données fictives. */
import { describe, it, expect, beforeEach } from 'vitest';
import { computeDerive, derivesEnCours, buildDerives, masquerDerive, reafficherDerive } from '../js/derive.js';
import { mesuresConso } from '../js/refmodel.js';

const JOUR = 86400000;
const E85 = 'SuperEthanol E85', SP98 = 'Super 98';

/** Pleins successifs, 500 km chacun ; `consos` = L/100 mesurés à partir du 2e plein. */
function pleins(consos, { debut = '2026-04-01', pas = 5, type = E85, veh = 'Test', km0 = 10000 } = {}) {
  const t0 = new Date(debut + 'T12:00:00').getTime();
  return [8, ...consos].map((c, i) => ({
    Date: new Date(t0 + i * pas * JOUR), Type: type, 'Véhicule': veh,
    'Km compteur': km0 + i * 500, 'Nb. Litres': c * 5, 'Prix €/L': 0.8,
  }));
}
const rep = (v, n) => Array(n).fill(v);
const derive = (consos, o) => computeDerive(mesuresConso(pleins(consos, o)));

describe('computeDerive (W120)', () => {
  it('signale une hausse nette et durable', () => {
    const d = derive([...rep(8, 10), ...rep(9.6, 5)]);
    expect(d.carburant).toBe('E85');
    expect(d.habitude).toBeCloseTo(8);
    expect(d.conso).toBeCloseTo(9.6);
    expect(d.hausse).toBeCloseTo(0.2);
  });

  it('se tait pour une hausse faible, un seul plein gourmand ou une baisse', () => {
    expect(derive([...rep(8, 10), ...rep(8.8, 5)])).toBeNull();
    expect(derive([...rep(8, 14), 16])).toBeNull();
    expect(derive([...rep(8, 10), 8, 8, 8, 16, 16])).toBeNull();
    expect(derive([...rep(8, 10), ...rep(6, 5)])).toBeNull();
  });

  it('se tait tant qu\'il manque des pleins de comparaison', () => {
    expect(derive([...rep(8, 5), ...rep(12, 5)])).toBeNull();
    expect(derive([...rep(8, 6), ...rep(12, 5)])).not.toBeNull();
    expect(computeDerive([])).toBeNull();
  });

  it('le passage du SP98 à l\'E85 n\'est pas une dérive', () => {
    const sp = pleins(rep(6.5, 10), { type: SP98 });
    const e85 = pleins(rep(8.2, 5), { debut: '2026-05-26', km0: 15500 });
    expect(computeDerive(mesuresConso([...sp, ...e85]))).toBeNull();
  });

  it('un plein partiel coché ne fausse pas le calcul', () => {
    const p = pleins(rep(8, 16));
    p[14]['Nb. Litres'] = 10; p[14]['Plein partiel'] = 'Oui';
    p[15]['Nb. Litres'] = 70;                                   // 10 + 70 L pour 1000 km
    expect(computeDerive(mesuresConso(p))).toBeNull();
  });

  it('tolère davantage l\'hiver quand la référence est estivale', () => {
    const consos = [...rep(8, 10), ...rep(9.4, 5)];             // +17,5 %
    expect(derive(consos, { debut: '2026-05-01' })).not.toBeNull();
    expect(derive(consos, { debut: '2026-10-01' })).toBeNull(); // fin en décembre
    expect(derive([...rep(8, 10), ...rep(9.9, 5)], { debut: '2026-10-01' })).not.toBeNull();
  });

  it('compare à la même saison de l\'an dernier dès qu\'elle est connue', () => {
    // 6 % de plus l'hiver, un an et demi de pleins tous les 10 jours
    const t0 = new Date('2025-01-05T12:00:00').getTime();
    const hiver = i => [10, 11, 0, 1, 2].includes(new Date(t0 + i * 10 * JOUR).getMonth());
    const base = Array.from({ length: 70 }, (_, i) => (hiver(i + 1) ? 9.4 : 8));
    const o = { debut: '2025-01-05', pas: 10 };
    expect(derive(base.slice(0, 38), o)).toBeNull();            // janvier 2026 : hiver normal
    const panne = base.slice(0, 38).map((c, i) => (i >= 33 ? c * 1.2 : c));
    const d = derive(panne, o);
    expect(d.memeSaison).toBe(true);
    expect(d.habitude).toBeCloseTo(9.4);
  });
});

describe('derivesEnCours et affichage (W120)', () => {
  beforeEach(() => localStorage.clear());
  const casse = pleins([...rep(8, 10), ...rep(9.6, 5)], { veh: 'Moto <b>' });
  const sain  = pleins(rep(8, 15), { veh: 'Auto' });

  it('ne garde que le véhicule affiché, ou tous', () => {
    expect(derivesEnCours([...casse, ...sain], 'Auto')).toHaveLength(0);
    expect(derivesEnCours([...casse, ...sain], '').map(d => d.veh)).toEqual(['Moto <b>']);
  });

  it('affiche l\'écart, échappe le nom et cite le boîtier d\'un véhicule converti', () => {
    const html = buildDerives(derivesEnCours(casse));
    expect(html).toContain('9,6 L/100 km');
    expect(html).toContain('+20 %');
    expect(html).toContain('boîtier E85');
    expect(html).toContain('Moto &lt;b&gt;');
    expect(buildDerives([])).toBe('');
  });

  it('un diesel n\'a ni bougies ni boîtier dans la liste', () => {
    const d = pleins([...rep(5, 10), ...rep(6, 5)], { veh: 'Diesel', type: 'Gazole' });
    const html = buildDerives(derivesEnCours(d));
    expect(html).toContain('pression des pneus');
    expect(html).not.toContain('bougies');
    expect(html).not.toContain('boîtier');
  });

  it('masquée jusqu\'à 5 nouveaux pleins, puis de retour si la hausse persiste', () => {
    const tout = pleins([...rep(8, 10), ...rep(9.6, 10)], { veh: 'M' });
    const a = derivesEnCours(tout.slice(0, 16))[0];
    masquerDerive(a.cle, a.dernierT);
    expect(derivesEnCours(tout.slice(0, 16))[0].masquee).toBe(true);
    expect(derivesEnCours(tout.slice(0, 18))[0].restants).toBe(3);
    expect(derivesEnCours(tout)[0].masquee).toBe(false);
    masquerDerive(a.cle, a.dernierT);
    reafficherDerive(a.cle);
    expect(derivesEnCours(tout.slice(0, 16))[0].masquee).toBe(false);
  });
});
