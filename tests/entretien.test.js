// @vitest-environment jsdom
/* W123 : rappels d'entretien au kilométrage. */
import { describe, it, expect, beforeEach } from 'vitest';
import { correspond, kmALaDate, relevesKm, rythmeKmJour, getOperations, ajouterOperation, supprimerOperation,
         modifierOperation, corrigerDerniere, computeEntretiens, entretiensAFaire } from '../js/entretien.js';
import { texteReste } from '../js/entretienUI.js';
import { addDepense, setConvField, getConvField } from '../js/depenses.js';
import { getFiche, setFicheField } from '../js/fiche.js';

const V = 'Moto test';
const plein = (Date, km, veh = V) => ({ Date, 'Km compteur': km, 'Véhicule': veh });
const recs = [plein('2026-01-01', 1000), plein('2026-01-11', 2000), plein('2026-07-01', 9000), plein('2026-07-01', 50000, 'Berline')];
const dep = (intitule, date, extra = {}) => addDepense({ vehicule: V, date, intitule, montant: 50, categorie: 'Entretien', ...extra });
const op = (nom, auj = '2026-07-02', r = recs) => computeEntretiens(V, r, auj).find(o => o.nom === nom);
beforeEach(() => localStorage.clear());

describe('rapprochement des dépenses', () => {
  it('ignore accents, casse et pluriel, exige tous les mots', () => {
    expect(correspond('REVISION des 12 000 km', 'Révision')).toBe(true);
    expect(correspond('Pneu avant', 'Pneus')).toBe(true);
    expect(correspond('Pneu avant', 'Pneu arrière')).toBe(false);
    expect(correspond('Révision + vidange', 'Vidange')).toBe(true);
    expect(correspond('Assurance', 'Vidange')).toBe(false);
  });
});

describe('kilométrage', () => {
  const rel = relevesKm(recs, V);
  it('relevé du jour, proportion entre deux pleins, bornes', () => {
    expect(kmALaDate(rel, '2026-01-11')).toEqual({ km: 2000, estime: false });
    expect(kmALaDate(rel, '2026-01-06')).toEqual({ km: 1500, estime: true });
    expect(kmALaDate(rel, '2025-12-31')).toBeNull();
    expect(kmALaDate(rel, '2026-08-01')).toEqual({ km: 9000, estime: true });
  });
  it('rythme sur un an, nul sans recul', () => {
    expect(rythmeKmJour(rel)).toBeCloseTo(8000 / 181, 5);
    expect(rythmeKmJour(rel.slice(0, 2))).toBeNull();
    expect(rythmeKmJour([])).toBeNull();
  });
});

describe('échéances', () => {
  it('aucun intervalle par défaut : rien n’est signalé', () => {
    dep('Vidange', '2026-01-06');
    const o = op('Vidange');
    expect(o).toMatchObject({ km: null, mois: null, etat: 'a-regler', kmDepuis: 7500 });
    expect(entretiensAFaire([V], recs, '2026-07-02')).toEqual([]);
  });
  it('à jour, bientôt, dépassé selon les km', () => {
    dep('Vidange', '2026-01-06');
    modifierOperation(V, 'Vidange', { km: 10000 });
    expect(op('Vidange')).toMatchObject({ cibleKm: 11500, resteKm: 2500, etat: 'ok', prevue: { estimee: true } });
    modifierOperation(V, 'Vidange', { km: 8000 });
    expect(op('Vidange')).toMatchObject({ resteKm: 500, etat: 'bientot' });
    modifierOperation(V, 'Vidange', { km: 7000 });
    expect(op('Vidange')).toMatchObject({ resteKm: -500, etat: 'depasse', prevue: null });
    expect(texteReste(op('Vidange'))).toMatch(/^en retard de 500 km$/);
  });
  it('la première limite atteinte l’emporte, fin de mois respectée', () => {
    dep('Vidange', '2026-01-31');
    modifierOperation(V, 'Vidange', { km: 50000, mois: 1 });
    expect(op('Vidange', '2026-02-10')).toMatchObject({ cibleDate: '2026-02-28', etat: 'ok', prevue: { date: '2026-02-28', estimee: false } });
    expect(op('Vidange', '2026-02-25').etat).toBe('bientot');
    expect(op('Vidange', '2026-03-02')).toMatchObject({ resteJours: -2, etat: 'depasse' });
  });
  it('dernière fois ou kilométrage manquant : à compléter, mois calculés quand même', () => {
    modifierOperation(V, 'Pneus', { km: 10000 });
    expect(op('Pneus').etat).toBe('inconnu');
    dep('Pneus', '2025-06-01');
    expect(op('Pneus').etat).toBe('inconnu');
    modifierOperation(V, 'Pneus', { mois: 24 });
    expect(op('Pneus')).toMatchObject({ etat: 'ok', resteKm: null, cibleDate: '2027-06-01' });
  });
  it('écart entre les deux dernières fois', () => {
    dep('Vidange', '2026-01-06'); dep('Vidange', '2026-07-01');
    expect(op('Vidange').ecartObserve).toBe(7500);
  });
  it('ni kit E85 ni dépense supprimée d’un autre véhicule', () => {
    dep('Vidange', '2026-01-06', { categorie: 'Kit' });
    dep('Vidange', '2026-01-06', { vehicule: 'Berline' });
    expect(op('Vidange').derniere).toBeNull();
  });
});

describe('correction à la main', () => {
  it('prime sur les dépenses connues, puis cède à une dépense plus récente', () => {
    dep('Pneus', '2026-01-06');
    dep('Pneu crevé', '2026-05-01');
    corrigerDerniere(V, 'Pneus', '2026-01-06', '1480');
    expect(op('Pneus').derniere).toMatchObject({ date: '2026-01-06', km: 1480, estime: false, source: 'saisie' });
    dep('Pneus neufs', '2026-04-01');
    expect(op('Pneus').derniere).toMatchObject({ date: '2026-04-01', source: 'depense' });
    corrigerDerniere(V, 'Pneus', '');
    expect(op('Pneus').derniere.date).toBe('2026-05-01');
  });
  it('0 km accepté (véhicule neuf), km vide estimé', () => {
    corrigerDerniere(V, 'Vidange', '2025-06-01', '0');
    expect(op('Vidange').derniere.km).toBe(0);
    corrigerDerniere(V, 'Vidange', '2026-01-06', '');
    expect(op('Vidange').derniere).toMatchObject({ km: 1500, estime: true });
  });
});

describe('stockage', () => {
  it('cohabite avec la fiche et les coûts, survit aux valeurs abîmées', () => {
    setConvField('kit_prix', V, 600);
    setFicheField('reservoir', V, 15);
    modifierOperation(V, 'Vidange', { km: '6000' });
    setFicheField('reservoir', V, 17);
    expect(getOperations(V)[0].km).toBe(6000);
    expect(getFiche(V).reservoir).toBe(17);
    expect(getConvField('kit_prix', V)).toBe(600);
    modifierOperation(V, 'Vidange', { km: '-3' });
    expect(getOperations(V)[0].km).toBeNull();
    localStorage.setItem('suivi_e85_conversion_veh', JSON.stringify({ [V]: { entretiens: [null, {}, { nom: 'Chaîne', km: 'x', ignorees: 3 }] } }));
    expect(getOperations(V).map(o => o.nom)).toEqual(['Vidange', 'Révision', 'Pneus', 'Chaîne']);
  });
  it('ajout sans doublon et suppression', () => {
    expect(ajouterOperation(V, 'vidanges')).toBe(false);
    expect(ajouterOperation(V, '  ')).toBe(false);
    expect(ajouterOperation(V, 'Chaîne')).toBe(true);
    supprimerOperation(V, 'Chaîne');
    expect(getOperations(V)).toHaveLength(3);
  });
  it('rappels de tous les véhicules, dépassés d’abord', () => {
    corrigerDerniere(V, 'Vidange', '2026-01-01', '1000');
    modifierOperation(V, 'Vidange', { km: 8500 });
    corrigerDerniere('Berline', 'Pneus', '2026-01-01', '1000');
    modifierOperation('Berline', 'Pneus', { km: 40000 });
    expect(entretiensAFaire([V, 'Berline'], recs, '2026-07-02').map(e => [e.vehicule, e.etat]))
      .toEqual([['Berline', 'depasse'], [V, 'bientot']]);
  });
});
