#!/usr/bin/env node
/**
 * sync-conso.mjs : génère Conso.gs (Apps Script) depuis js/conso.js (npm run sync:conso).
 * Seule différence : les mots-clés `export` sont retirés, Apps Script ne les connaît pas.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const SOURCE = fileURLToPath(new URL('../js/conso.js', import.meta.url));
export const CIBLE  = fileURLToPath(new URL(
  '../Google Drive/Sauvegarde & Geolocalisation - Suivi conso SuperEthanol/Google Apps Script/Conso.gs', import.meta.url));

/** Contenu attendu de Conso.gs pour un contenu donné de js/conso.js. */
export function versGas(source) {
  return '// FICHIER GÉNÉRÉ depuis js/conso.js par « npm run sync:conso » : ne pas modifier ici.\n'
    + source.replace(/\r\n/g, '\n').replace(/^export /gm, '');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(CIBLE, versGas(readFileSync(SOURCE, 'utf8')));
  console.log('Conso.gs à jour.');
}
