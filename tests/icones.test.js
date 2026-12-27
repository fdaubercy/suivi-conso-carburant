/* W85 — Icônes de l'app installée : chaque PNG déclaré existe à la taille annoncée. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const lire = chemin => readFileSync(resolve(process.cwd(), chemin));
const { icons } = JSON.parse(lire('public/manifest.json').toString('utf-8'));

/** Dimensions lues dans l'en-tête IHDR du PNG. */
function taillePng(chemin) {
  const buf = lire(chemin);
  expect(buf.toString('latin1', 1, 4)).toBe('PNG');
  return `${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}`;
}

describe('Icônes PWA (W85)', () => {
  it.each(['any', 'maskable'])('déclare du 192 et du 512 en PNG pour « %s »', purpose => {
    const tailles = icons
      .filter(i => i.purpose === purpose && i.type === 'image/png')
      .map(i => i.sizes);
    expect(tailles).toEqual(['192x192', '512x512']);
  });

  it.each(icons.map(i => [i.src, i.sizes]))('%s mesure bien %s', (src, sizes) => {
    expect(taillePng(`public/${src}`)).toBe(sizes);
  });

  it("l'icône iOS est un PNG de 180 px", () => {
    const href = lire('index.html').toString('utf-8')
      .match(/<link rel="apple-touch-icon"[^>]*href="([^"]+)"/)[1];
    expect(taillePng(`public/${href}`)).toBe('180x180');
  });

  it('le SVG source ne dépend d’aucune police', () => {
    expect(lire('public/icons/icon.svg').toString('utf-8')).not.toMatch(/<text|font-family/);
  });
});
