// @vitest-environment jsdom
/* W113 — fiche véhicule ; W114 — dépenses E85 ou courantes. */
import { describe, it, expect, beforeEach } from 'vitest';
import { getFiche, setFicheField, estConverti, carburantUsuel, alerteReservoir } from '../js/fiche.js';
import { setConvField, getConvField, addDepense, getDepensesTotal, setDepenseCategorie } from '../js/depenses.js';
import { getCoutTotalConversion } from '../js/statsParams.js';
import { computeProjectionRenta } from '../js/projectionRenta.js';

const plein = (veh, type) => ({ 'Véhicule': veh, Type: type, 'Nb. Litres': 10, 'Prix €/L': 1 });
const E85 = 'SuperEthanol E85';
const recs = [plein('Moto', E85), plein('Berline', 'Gazole'), plein('Berline', 'Gazole')];
beforeEach(() => localStorage.clear());

describe('fiche', () => {
  it('ignore les valeurs invalides et cohabite avec les coûts de conversion', () => {
    setConvField('kit_prix', 'Moto', 600);
    setFicheField('carburant', 'Moto', 'SP98');
    setFicheField('reservoir', 'Moto', '15.4');
    setFicheField('date_conversion', 'Moto', 'hier');
    setFicheField('conversion', 'Moto', 'peut-être');
    expect(getFiche('Moto')).toEqual({ carburant: 'SP98', reservoir: 15.4, conversion: '', date_conversion: '' });
    setConvField('kit_prix', 'Moto', '');
    expect(getFiche('Moto').reservoir).toBe(15.4);
    expect(getConvField('kit_prix', 'Moto')).toBeCloseTo(514.54, 2);
    setFicheField('reservoir', 'Moto', '');
    expect(getFiche('Moto').reservoir).toBe('');
  });

  it('réservoir : alerte au-delà de la marge seulement', () => {
    setFicheField('reservoir', 'Moto', 15);
    expect(alerteReservoir(16, 'Moto')).toBe('');
    expect(alerteReservoir(17, 'Moto')).toContain('17 L pour un réservoir de 15 L');
    expect(alerteReservoir(80, 'Berline')).toBe('');
  });
});

describe('véhicule converti ou non', () => {
  it('se déduit des pleins, la fiche a le dernier mot', () => {
    expect(estConverti('Moto', recs)).toBe(true);
    expect(estConverti('Berline', recs)).toBe(false);
    setFicheField('conversion', 'Berline', 'oui');
    expect(estConverti('Berline', recs)).toBe(true);
    setFicheField('conversion', 'Moto', 'non');
    expect(estConverti('Moto', recs)).toBe(false);
  });
  it('un diesel non converti n’hérite plus du coût du kit (-515 €)', () => {
    expect(getCoutTotalConversion('Berline', recs)).toBe(0);
    expect(getCoutTotalConversion('Moto', recs)).toBeCloseTo(514.54, 2);
  });
  it('« tous les véhicules » : somme des véhicules convertis', () => {
    setConvField('kit_prix', 'Moto', 600);
    addDepense({ vehicule: 'Moto', categorie: 'Kit', intitule: 'Sonde', montant: 50 });
    expect(getCoutTotalConversion('', recs)).toBe(650);
  });
  it('carburant proposé : E85 si converti, sinon celui de la fiche, sinon rien', () => {
    expect(carburantUsuel('Berline', recs)).toBeNull();
    setFicheField('carburant', 'Berline', 'GAZOLE');
    setFicheField('carburant', 'Moto', 'SP98');
    expect(carburantUsuel('Berline', recs)).toBe('GAZOLE');
    expect(carburantUsuel('Moto', recs)).toBe('E85');
  });
});

describe('dépenses E85 ou courantes', () => {
  it('seules les dépenses E85 entrent dans le coût de conversion', () => {
    setConvField('kit_prix', 'Moto', 500);
    const vidange = addDepense({ vehicule: 'Moto', categorie: 'Entretien', intitule: 'Vidange', montant: 80 });
    addDepense({ vehicule: 'Moto', categorie: 'Entretien E85', intitule: 'Bougies', montant: 30 });
    expect(getDepensesTotal('Moto')).toBe(110);
    expect(getDepensesTotal('Moto', 'e85')).toBe(30);
    expect(getDepensesTotal('Moto', 'courant')).toBe(80);
    expect(getCoutTotalConversion('Moto', recs)).toBe(530);

    const maj = setDepenseCategorie(vidange.id, 'Entretien E85');
    expect(maj.modifie_le).toBeGreaterThan(vidange.modifie_le);
    expect(getCoutTotalConversion('Moto', recs)).toBe(610);
    expect(setDepenseCategorie(vidange.id, 'Inconnue')).toBeNull();
  });
});

it('projection : les km comptent depuis le dernier plein avant la date de conversion', () => {
  const p = (d, km, t) => ({ Date: d, 'Km compteur': km, Type: t });
  const r = [p('2026-01-01', 1000, 'Super 98'), p('2026-01-11', 1200, 'Super 98'),
             p('2026-01-21', 1400, E85), p('2026-01-31', 1600, E85)];
  const o = { econBrute: 40, cout: 100, n: 6, ecoOf: () => 20 };
  expect(computeProjectionRenta(r, o).tauxMoyen).toBeCloseTo(40 / 400);
  expect(computeProjectionRenta(r, { ...o, dateConversion: '2026-01-05' }).tauxMoyen).toBeCloseTo(40 / 600);
  expect(computeProjectionRenta(r, { ...o, dateConversion: '2025-01-01' }).tauxMoyen).toBeCloseTo(40 / 400);
});
