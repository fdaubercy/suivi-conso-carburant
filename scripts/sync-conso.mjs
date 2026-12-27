#!/usr/bin/env node
/**
 * sync-conso.mjs : génère Conso.gs et Entretien.gs (Apps Script) depuis js/conso.js et
 * js/entretienCalcul.js (npm run sync:conso).
 * Seule différence : les mots-clés `export` sont retirés, Apps Script ne les connaît pas.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const js = f => fileURLToPath(new URL('../js/' + f, import.meta.url));
const gs = f => fileURLToPath(new URL(
  '../Google Drive/Sauvegarde & Geolocalisation - Suivi conso SuperEthanol/Google Apps Script/' + f, import.meta.url));

export const SOURCE = js('conso.js');
export const CIBLE  = gs('Conso.gs');
export const SOURCE_ENTRETIEN = js('entretienCalcul.js');
export const CIBLE_ENTRETIEN  = gs('Entretien.gs');

/** Contenu attendu du fichier .gs pour un contenu donné de sa source. */
export function versGas(source, nom = 'conso.js') {
  return `// FICHIER GÉNÉRÉ depuis js/${nom} par « npm run sync:conso » : ne pas modifier ici.\n`
    + source.replace(/\r\n/g, '\n').replace(/^export /gm, '');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(CIBLE, versGas(readFileSync(SOURCE, 'utf8')));
  writeFileSync(CIBLE_ENTRETIEN, versGas(readFileSync(SOURCE_ENTRETIEN, 'utf8'), 'entretienCalcul.js'));
  console.log('Conso.gs et Entretien.gs à jour.');
}
