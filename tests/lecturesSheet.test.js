// @vitest-environment node
/**
 * Garde W105 : aucune lecture directe du Google Sheet (CSV gviz, export ou
 * publication par lien) dans l'app ni dans le VBA. Tout passe par le script
 * Google, ce qui permet de garder le Sheet privé.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const RACINE = fileURLToPath(new URL('../', import.meta.url));
const LECTURE_RE = /\/gviz\/tq|\/export\?format=|\/pub\?|spreadsheets\/d\/e\//;

const fichiers = (dir, ext) => readdirSync(join(RACINE, dir), { recursive: true })
  .map(f => String(f).replace(/\\/g, '/'))
  .filter(f => ext.test(f) && !f.startsWith('backup/'))
  .map(f => join(dir, f));

describe('Lectures directes du Google Sheet', () => {
  it.each([['js', /\.js$/], ['vba', /\.(bas|cls|frm)$/]])('aucune dans %s/', (dir, ext) => {
    const liste = fichiers(dir, ext);
    expect(liste.length).toBeGreaterThan(10);
    expect(liste.filter(f => LECTURE_RE.test(readFileSync(join(RACINE, f), 'latin1')))).toEqual([]);
  });

  it('docs.google.com absent des connexions autorisées (CSP)', () => {
    ['index.html', '_headers'].forEach(f => {
      const connect = readFileSync(join(RACINE, f), 'utf-8').match(/connect-src[^;]*/);
      expect(connect).not.toBeNull();
      expect(connect[0]).not.toContain('docs.google.com');
    });
  });
});
