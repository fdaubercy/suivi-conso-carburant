// @vitest-environment node
/** X63 : alerte de démarrage sur le travail non enregistré, sur de vrais dépôts git temporaires. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyser, lireStatus, rediger, reponseHook } from '../scripts/check-travail-en-attente.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/check-travail-en-attente.mjs', import.meta.url));
const CLASSEUR = 'excel/Suivi Conso Carburants.xlsm';
let base, depot;

const git = (...a) => execFileSync('git', ['-C', depot, ...a], { encoding: 'utf-8', stdio: 'pipe' });
const ecrire = (f, contenu) => writeFileSync(join(depot, f), contenu);
const bilan = () => rediger(analyser(depot));
const lancer = (dir, ...a) => execFileSync(process.execPath, [SCRIPT, ...a], {
  encoding: 'utf-8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
});

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'x63-'));
  depot = join(base, 'depot');
  execFileSync('git', ['init', '-q', '--bare', join(base, 'distant.git')]);
  execFileSync('git', ['init', '-q', '-b', 'main', depot]);
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  ['js', 'excel', '.claude'].forEach(d => mkdirSync(join(depot, d)));
  ecrire('js/config.js', "export const APP_VERSION = '1.0.0.0';\n");
  ecrire(CLASSEUR, 'classeur v1');
  ecrire('.claude/settings.json', '{}');
  git('add', '-A');
  git('commit', '-qm', 'init');
  git('remote', 'add', 'origin', join(base, 'distant.git'));
  git('push', '-q', 'origin', 'main');
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe('Travail non enregistré dans git (X63)', () => {
  it('reste muet quand tout est commité et envoyé', () => {
    ecrire('.claude/settings.local.json', '{}');
    expect(bilan()).toEqual({ alertes: [], contexte: [] });
    expect(lancer(depot)).toBe('');
  });

  it('signale les fichiers modifiés et nouveaux, et la version changée sans commit', () => {
    ecrire('js/config.js', "export const APP_VERSION = '1.1.0.0';\n");
    ecrire('js/été.js', '');
    const { alertes } = bilan();
    expect(alertes[0]).toBe('2 fichiers non commités : js/config.js, js/été.js.');
    expect(alertes[1]).toContain('de 1.0.0.0 à 1.1.0.0 sans commit');
  });

  it('signale les commits absents de GitHub', () => {
    git('commit', '-q', '--allow-empty', '-m', 'local');
    expect(bilan().alertes).toEqual(["1 commit de « main » absent de GitHub, d'après la dernière synchronisation."]);
  });

  it('signale une autre copie de travail, sans confondre avec le dossier courant', () => {
    const copie = join(base, 'copie-a');
    git('worktree', 'add', '-q', copie);
    expect(bilan().alertes).toEqual([]);
    writeFileSync(join(copie, 'js/config.js'), 'x');
    const { alertes } = bilan();
    expect(alertes).toHaveLength(1);
    expect(alertes[0]).toContain('« copie-a » : 1 fichier non commité (js/config.js)');
  });

  it('classeur figé modifié : transmis à Claude, sans alerte affichée', () => {
    git('update-index', '--assume-unchanged', CLASSEUR);
    expect(bilan().contexte).toEqual([]);
    ecrire(CLASSEUR, 'classeur v2');
    const { alertes, contexte } = bilan();
    expect(alertes).toEqual([]);
    expect(contexte[0]).toContain(CLASSEUR);
    expect(reponseHook({ alertes, contexte })).not.toHaveProperty('systemMessage');
  });

  it("n'écrit rien : index, références, classeur et drapeau inchangés", () => {
    git('update-index', '--assume-unchanged', CLASSEUR);
    ecrire(CLASSEUR, 'classeur v2');
    const futur = new Date(Date.now() + 60000);
    utimesSync(join(depot, 'js/config.js'), futur, futur);   // un git status ordinaire réécrirait l'index
    const etat = () => [
      readFileSync(join(depot, '.git/index')).toString('hex'), statSync(join(depot, '.git/index')).mtimeMs,
      git('for-each-ref'), git('count-objects'), git('ls-files', '-v'),
      readFileSync(join(depot, CLASSEUR), 'utf-8'),
    ];
    const avant = etat();
    lancer(depot);
    expect(etat()).toEqual(avant);
  });

  it('produit la réponse attendue par le hook SessionStart', () => {
    ecrire('js/a.js', '');
    const r = JSON.parse(lancer(depot));
    expect(r.systemMessage).toContain('js/a.js');
    expect(r.hookSpecificOutput.hookEventName).toBe('SessionStart');
    expect(r.hookSpecificOutput.additionalContext).toContain('Ne rien commiter');
  });

  it('hors dépôt git : le dit, sans code d’erreur', () => {
    expect(JSON.parse(lancer(base)).systemMessage).toContain('impossible');
  });

  it('lit un renommage comme un seul fichier', () => {
    expect(lireStatus('R  neuf.js\0vieux.js\0?? .claude/worktrees/x/\0 M b.js\0')).toEqual(['neuf.js', 'b.js']);
  });

  it('est branché au démarrage et à la reprise dans .claude/settings.json', () => {
    const s = JSON.parse(readFileSync(fileURLToPath(new URL('../.claude/settings.json', import.meta.url)), 'utf-8'));
    const h = s.hooks.SessionStart.find(x => x.matcher === 'startup|resume');
    expect(h.hooks[0].command).toContain('scripts/check-travail-en-attente.mjs');
  });
});
