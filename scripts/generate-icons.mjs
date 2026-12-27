/**
 * Génère les icônes PNG de l'app installée depuis public/icons/icon.svg (W85).
 * Usage : npm run icons   (Chromium de Playwright requis : npx playwright install chromium)
 *
 *   icon-192 / icon-512                    coins arrondis transparents (purpose "any")
 *   icon-maskable-192 / icon-maskable-512  plein cadre, motif dans la zone de sécurité Android
 *   apple-touch-icon                       180 px, plein cadre opaque (iOS arrondit lui-même)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const DIR = new URL('../public/icons/', import.meta.url);
const svg = readFileSync(new URL('icon.svg', DIR), 'utf-8');

/* Zone de sécurité maskable = disque central de 80 % : à 0.88, le motif y tient en entier. */
const ECHELLE_MASKABLE = 0.88;

function remplacer(source, avant, apres) {
  if (!source.includes(avant)) throw new Error(`icon.svg : « ${avant} » introuvable`);
  return source.replace(avant, apres);
}

const pleinCadre = remplacer(svg, 'rx="96"', 'rx="0"');
const decalage = 256 * (1 - ECHELLE_MASKABLE);
const maskable = remplacer(pleinCadre, '<g id="motif">',
  `<g id="motif" transform="translate(${decalage} ${decalage}) scale(${ECHELLE_MASKABLE})">`);

const SORTIES = [
  { nom: 'icon-192.png',          taille: 192, source: svg },
  { nom: 'icon-512.png',          taille: 512, source: svg },
  { nom: 'icon-maskable-192.png', taille: 192, source: maskable },
  { nom: 'icon-maskable-512.png', taille: 512, source: maskable },
  { nom: 'apple-touch-icon.png',  taille: 180, source: pleinCadre },
];

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  for (const { nom, taille, source } of SORTIES) {
    const page = await browser.newPage({ viewport: { width: taille, height: taille } });
    await page.setContent(`<style>*{margin:0}svg{display:block;width:100vw;height:100vh}</style>${source}`);
    writeFileSync(new URL(nom, DIR), await page.screenshot({ omitBackground: true }));
    await page.close();
    console.log(`✅ ${nom} (${taille}×${taille})`);
  }
} finally {
  await browser.close();
}
