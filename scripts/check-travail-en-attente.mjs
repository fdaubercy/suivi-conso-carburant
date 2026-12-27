#!/usr/bin/env node
/**
 * X63 : alerte de démarrage de session sur le travail non enregistré dans git.
 *
 * Lancé par le hook SessionStart (.claude/settings.json). LECTURE SEULE : aucune
 * commande git d'écriture, pas de fetch, et --no-optional-locks pour que
 * `git status` ne réécrive pas l'index. Ne bloque jamais l'ouverture d'une session.
 *
 *   Alerte (affichée)    : fichiers non commités, ici ou dans une autre copie de
 *                          travail du dépôt ; commits de la branche absents de GitHub.
 *   Contexte (à Claude)  : classeur figé (assume-unchanged) différent de la version
 *                          commitée, remisages, âge du graphe graphify. Ces états
 *                          durent : seuls, ils n'affichent rien.
 *
 * Usage manuel : node scripts/check-travail-en-attente.mjs --texte
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Variante native : elle uniformise aussi la casse des chemins sous Windows (c:\ et C:\).
const reel = realpathSync.native;

const VERSION_RE = /APP_VERSION\s*=\s*['"]([^'"]+)['"]/;
const PROPRES_A_CLAUDE = /^\.claude\/(settings\.local\.json$|worktrees\/)/;
const SOURCES = ['js', 'css', 'vba', 'scripts', 'index.html', 'Google Drive'];

function git(dir, ...args) { return gitBorne(dir, 10000, args); }

function gitBorne(dir, timeout, args) {
  return execFileSync('git', ['--no-optional-locks', '-C', dir, ...args], {
    encoding: 'utf-8', timeout, maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function essai(fn, defaut) {
  try { return fn(); } catch { return defaut; }
}

/** Chemins modifiés, supprimés ou nouveaux (sortie `status --porcelain -z`). */
export function lireStatus(sortie) {
  const champs = sortie.split('\0');
  const chemins = [];
  for (let i = 0; i < champs.length; i++) {
    if (!champs[i]) continue;
    const code = champs[i].slice(0, 2);
    const chemin = champs[i].slice(3);
    if (/[RC]/.test(code)) i++;   // le champ suivant est l'ancien nom
    if (!PROPRES_A_CLAUDE.test(chemin)) chemins.push(chemin);
  }
  return chemins;
}

function nonCommites(dir, timeout = 10000) {
  return lireStatus(gitBorne(dir, timeout, ['status', '--porcelain', '-z']));
}

function autresCopies(racine) {
  // 15 s pour l'ensemble des copies : le hook doit finir avant son propre délai (60 s).
  const fin = Date.now() + 15000;
  const ici = reel(racine);
  return git(racine, 'worktree', 'list', '--porcelain').split('\n')
    .filter(l => l.startsWith('worktree '))
    .map(l => l.slice('worktree '.length))
    .filter(d => existsSync(d) && reel(d) !== ici)
    .map(d => ({ nom: basename(d), fichiers: essai(() => nonCommites(d, Math.max(1, fin - Date.now())), null) }))
    .filter(c => !c.fichiers || c.fichiers.length > 0);
}

/** Fichiers que `git status` ignore (assume-unchanged ou skip-worktree) et qui ont changé. */
function figesModifies(racine) {
  return git(racine, 'ls-files', '-v', '-z').split('\0')
    .filter(l => /^[a-zS] /.test(l))
    .map(l => l.slice(2))
    .filter(f => existsSync(join(racine, f)))
    .filter(f => essai(
      () => git(racine, 'rev-parse', `HEAD:${f}`).trim() !== git(racine, 'hash-object', '--', f).trim(),
      false));
}

function commitsNonEnvoyes(racine) {
  if (!git(racine, 'remote').trim()) return 0;
  return Number(git(racine, 'rev-list', '--count', 'HEAD', '--not', '--remotes'));
}

function retardGraphe(racine) {
  const dernier = git(racine, 'log', '-1', '--format=%H', '--', 'graphify-out/graph.json').trim();
  return dernier ? Number(git(racine, 'rev-list', '--count', `${dernier}..HEAD`, '--', ...SOURCES)) : 0;
}

export function analyser(dir) {
  const racine = git(dir, 'rev-parse', '--show-toplevel').trim();
  const version = src => (src.match(VERSION_RE) || [])[1] || '';
  return {
    fichiers: nonCommites(racine),
    versionLocale: essai(() => version(readFileSync(join(racine, 'js/config.js'), 'utf-8')), ''),
    versionCommitee: essai(() => version(git(racine, 'show', 'HEAD:js/config.js')), ''),
    copies: essai(() => autresCopies(racine), []),
    nonEnvoyes: essai(() => commitsNonEnvoyes(racine), 0),
    branche: essai(() => git(racine, 'branch', '--show-current').trim(), '') || 'sans branche',
    figes: essai(() => figesModifies(racine), []),
    remisages: essai(() => git(racine, 'stash', 'list').split('\n').filter(Boolean).length, 0),
    retardGraphe: essai(() => retardGraphe(racine), 0),
  };
}

const pluriel = (n, un, plusieurs) => `${n} ${n > 1 ? plusieurs : un}`;

function extrait(fichiers, max = 5) {
  const reste = fichiers.length - max;
  return fichiers.slice(0, max).join(', ') + (reste > 0 ? ` et ${pluriel(reste, 'autre', 'autres')}` : '');
}

/** Lignes d'alerte (affichées) et de contexte (transmises à Claude seulement). */
export function rediger(e) {
  const alertes = [];
  const contexte = [];

  if (e.fichiers.length) {
    alertes.push(`${pluriel(e.fichiers.length, 'fichier non commité', 'fichiers non commités')} : ${extrait(e.fichiers)}.`);
    if (e.versionLocale && e.versionCommitee && e.versionLocale !== e.versionCommitee) {
      alertes.push(`Version passée de ${e.versionCommitee} à ${e.versionLocale} sans commit : une livraison a sans doute été interrompue.`);
    }
  }
  e.copies.filter(c => c.fichiers).forEach(c => alertes.push(
    `Copie de travail « ${c.nom} » : ${pluriel(c.fichiers.length, 'fichier non commité', 'fichiers non commités')} (${extrait(c.fichiers, 3)}). Une autre session y travaille peut-être.`));
  if (e.nonEnvoyes) {
    alertes.push(`${pluriel(e.nonEnvoyes, 'commit', 'commits')} de « ${e.branche} » ${e.nonEnvoyes > 1 ? 'absents' : 'absent'} de GitHub, d'après la dernière synchronisation.`);
  }

  const illisibles = e.copies.filter(c => !c.fichiers).map(c => c.nom);
  if (illisibles.length) contexte.push(`Copies de travail non vérifiées (git n'a pas répondu) : ${illisibles.join(', ')}.`);
  if (e.figes.length) {
    contexte.push(`Fichiers modifiés que git status ne montre pas (assume-unchanged) : ${e.figes.join(', ')}. Jamais de stash, reset --hard, checkout ni pull qui les réécrirait.`);
  }
  if (e.remisages) contexte.push(`${pluriel(e.remisages, 'remisage', 'remisages')} dans git stash : ne pas appliquer ni supprimer sans accord.`);
  if (e.retardGraphe) {
    contexte.push(`Graphe graphify en retard de ${pluriel(e.retardGraphe, 'commit', 'commits')} de code : vérifier dans les sources ce qu'il indique.`);
  }
  return { alertes, contexte };
}

/** Réponse JSON du hook SessionStart, ou null s'il n'y a rien à dire. */
export function reponseHook({ alertes, contexte }) {
  if (!alertes.length && !contexte.length) return null;
  const pourClaude = [
    ...(alertes.length ? [
      'Travail non enregistré dans git au démarrage :', ...alertes,
      "Le dire à l'utilisateur avant toute autre tâche et lui demander quoi en faire. Ne rien commiter, envoyer ni annuler avant sa réponse.",
    ] : []),
    ...contexte,
  ];
  return {
    ...(alertes.length ? { systemMessage: ['Travail non enregistré dans git', ...alertes].join('\n') } : {}),
    hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: pourClaude.join('\n') },
  };
}

function main() {
  let reponse;
  let texte;
  try {
    const messages = rediger(analyser(process.env.CLAUDE_PROJECT_DIR || process.cwd()));
    reponse = reponseHook(messages);
    texte = [...messages.alertes, ...messages.contexte].join('\n') || 'Tout est enregistré dans git.';
  } catch (err) {
    texte = `Vérification du travail non enregistré impossible : ${String(err.message).split('\n')[0]}`;
    reponse = { systemMessage: texte };
  }
  if (process.argv.includes('--texte')) console.log(texte);
  else if (reponse) console.log(JSON.stringify(reponse));
}

if (process.argv[1] && reel(resolve(process.argv[1])) === reel(fileURLToPath(import.meta.url))) main();
