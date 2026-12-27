// @vitest-environment node
/* W128 : rappels d'entretien en notification (script Google et Service Worker). */
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { SOURCE_ENTRETIEN, CIBLE_ENTRETIEN, versGas } from '../scripts/sync-conso.mjs';

const GAS = new URL('../Google Drive/Sauvegarde & Geolocalisation - Suivi conso SuperEthanol/Google Apps Script/', import.meta.url);
const lire = u => readFileSync(u, 'utf8');
const MOI = 'fdaubercy@gmail.com';
const AUTRE = 'autre@example.com';
const TEL = 'https://web.push.apple.com/tel';

function feuille() {
  const sh = {
    data: [],
    getLastRow: () => sh.data.length,
    getLastColumn: () => Math.max(0, ...sh.data.map(r => r.length)),
    appendRow: r => { sh.data.push([...r]); },
    deleteRow: n => { sh.data.splice(n - 1, 1); },
    setFrozenRows: () => {},
    getDataRange: () => ({ getValues: () => { const n = sh.getLastColumn(); return sh.data.map(r => Array.from({ length: n }, (_, i) => r[i] ?? '')); } }),
    getRange: (r, c) => {
      const rg = {
        setValues: v => { v.forEach((l, i) => l.forEach((x, j) => { (sh.data[r - 1 + i] ||= [])[c - 1 + j] = x; })); return rg; },
        setValue: v => rg.setValues([[v]]),
        getValue: () => sh.data[r - 1]?.[c - 1] ?? '',
      };
      ['setFontWeight', 'setBackground', 'setFontColor', 'setNumberFormat'].forEach(m => { rg[m] = () => rg; });
      return rg;
    },
  };
  return sh;
}

function script() {
  const onglets = {}, envois = [], codes = {};
  const ss = { getSheetByName: n => onglets[n] || null, insertSheet: n => (onglets[n] = feuille()), getSpreadsheetTimeZone: () => 'Europe/Paris' };
  const cache = {};
  const ctx = vm.createContext({
    console, Logger: { log: () => {} },
    SpreadsheetApp: { openById: () => ss, flush: () => {} },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] ?? null, put: (k, v) => { cache[k] = v; } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) },
    Session: { getScriptTimeZone: () => 'Europe/Paris' },
    Utilities: { formatDate: d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(d) },
    ContentService: { MimeType: {}, createTextOutput: s => ({ setMimeType: () => ({ body: s }) }) },
  });
  // Tous les .gs ensemble : Apps Script partage un seul espace de noms, une collision échoue ici.
  const src = readdirSync(GAS).filter(f => f.endsWith('.gs')).map(f => lire(new URL(f, GAS))).join('\n;\n');
  vm.runInContext(src, ctx);
  ctx._pushEmetteur_ = () => endpoint => {
    envois.push({ endpoint, messages: lus(endpoint) });
    return codes[endpoint] ?? 201;
  };
  const lus = endpoint => JSON.parse(ctx.handlePushMessages(endpoint).body).messages;
  return { ctx, ss, onglets, envois, codes, lus, headers: vm.runInContext('HEADERS', ctx) };
}

const jours = n => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

describe('envoi du matin', () => {
  let g;
  const plein = (date, km, email = MOI, extra = {}) => {
    const l = g.headers.map(() => '');
    l[1] = date; l[3] = km; l[7] = 'Moto'; l[17] = extra.supprime || ''; l[18] = email;
    g.onglets._ImportGS.data.push(l);
  };
  const regler = (entretiens, email = MOI) => {
    const d = g.onglets.Parametres.data;
    const i = d.findIndex(l => l[0] === 'conversion_veh' && l[3] === email);
    if (i > 0) d.splice(i, 1);
    d.push(['conversion_veh', JSON.stringify({ Moto: { entretiens } }), 1, email]);
  };
  const abonner = (o = {}, email = MOI) => JSON.parse(g.ctx.handleSavePushSub(g.ss,
    { subscription: { endpoint: TEL }, entretien: 1, ...o }, email).body);
  const matin = (prix = {}) => { g.envois.length = 0; g.ctx.envoyerPushPrixBasMulti(prix); return g.envois; };

  beforeEach(() => {
    g = script();
    g.ss.insertSheet('_ImportGS').data.push([...g.headers]);
    g.ss.insertSheet('Parametres').data.push(['cle', 'valeur', 'modifie_le', 'email']);
    g.ss.insertSheet('Depenses').data.push(['id', 'vehicule', 'date', 'categorie', 'intitule', 'montant', 'modifie_le', 'supprime', 'email']);
    g.onglets.Depenses.data.push(['d1', 'Moto', jours(100), 'Entretien', 'Vidange + filtre', 50, 1, 0, MOI]);
    plein(jours(100), 10000);
    plein(jours(2), 15500);
    regler([{ nom: 'Vidange', km: 6000 }]);   // reste 500 km, préavis 900
  });

  it('annonce une fois « bientôt », puis une fois « à faire »', () => {
    abonner();
    expect(matin()).toEqual([{ endpoint: TEL, messages: [
      { t: '🔧 Vidange : bientôt', b: 'Moto : dans 500 km', tag: 'entretien-Moto|vidange', url: './#/accueil' }] }]);
    expect(matin()).toEqual([]);
    plein(jours(0), 16200);
    expect(matin()[0].messages).toMatchObject([{ t: '🔧 Vidange : à faire', b: 'Moto : en retard de 200 km' }]);
    expect(matin()).toEqual([]);
  });

  it('opération faite puis de nouveau proche : annoncée à nouveau', () => {
    abonner(); matin();
    g.onglets.Depenses.data.push(['d2', 'Moto', jours(2), 'Entretien', 'Vidange', 50, 1, 0, MOI]);
    expect(matin()).toEqual([]);
    plein(jours(0), 21000);
    expect(matin()).toHaveLength(1);
  });

  it('envoi refusé : le rappel repart le lendemain ; appareil expiré : retiré', () => {
    abonner();
    g.codes[TEL] = 500;
    expect(matin()).toHaveLength(1);
    g.codes[TEL] = 201;
    expect(matin()).toHaveLength(1);
    g.codes[TEL] = 410;
    matin({ E85: { station: 'X', prix: 0.7 } });
    abonner({ seuils: { E85: 0.8 } });
    matin({ E85: { station: 'X', prix: 0.7 } });
    expect(g.onglets._PushSubs.data).toHaveLength(1);
  });

  it('prix bas et entretien le même matin : un seul envoi, deux messages', () => {
    abonner({ seuils: { E85: 0.85 } });
    const e = matin({ E85: { station: 'Secteur - Douai', prix: 0.79 }, SP98: { station: 'X', prix: 1.5 } });
    expect(e).toHaveLength(1);
    expect(e[0].messages.map(m => m.t)).toEqual(['🌿 E85 avantageux !', '🔧 Vidange : bientôt']);
    expect(e[0].messages[0].b).toBe('🌿 E85 à 0.790 €/L\n📍 Douai');
  });

  it('rien sans activation, sans compte, ni pour un véhicule retiré ou un plein supprimé', () => {
    abonner({ entretien: 0 });
    expect(matin()).toEqual([]);
    abonner({}, null);
    g.onglets._PushSubs.data[1][8] = '';
    expect(matin()).toEqual([]);
    abonner();
    g.onglets.Parametres.data.push(['vehicules', '{"actifs":["Clio"]}', 1, MOI]);
    expect(matin()).toEqual([]);
    g.onglets.Parametres.data.pop();
    g.onglets._ImportGS.data.splice(2, 1);
    plein(jours(2), 15500, MOI, { supprime: '2026-01-01' });
    expect(matin()).toEqual([]);
  });

  it('chaque compte ne reçoit que ses rappels', () => {
    abonner({}, AUTRE);
    expect(matin()).toEqual([]);
  });

  it('session Google expirée : le compte et les rappels déjà annoncés sont gardés', () => {
    abonner(); matin();
    abonner({}, null);
    expect(g.onglets._PushSubs.data[1][8]).toBe(MOI);
    expect(matin()).toEqual([]);
    abonner({}, AUTRE);                                      // autre compte : textes effacés
    expect(g.onglets._PushSubs.data[1].slice(8)).toEqual([AUTRE, 1, '', '']);
  });

  it('réglage illisible : les alertes de prix partent quand même', () => {
    abonner({ seuils: { E85: 0.85 } });
    g.ctx.rappelsEntretienCompte_ = () => { throw new Error('panne'); };
    expect(matin({ E85: { station: 'X', prix: 0.7 } })).toHaveLength(1);
  });

  it('ancien onglet à 9 colonnes et lignes en double : complété, un seul envoi', () => {
    const l = [TEL, '', '', 0.85, '', 0.85, '', '', ''];
    g.ss.insertSheet('_PushSubs').data.push(['Endpoint', 'p256dh', 'auth', 'Seuil', 'Date', 'SeuilE85', 'SeuilGazole', 'SeuilSP98', 'Email'], [...l], [...l]);
    expect(matin({ E85: { station: 'X', prix: 0.7 } })).toHaveLength(1);
    abonner();
    expect(g.onglets._PushSubs.data[0].slice(8)).toEqual(['Email', 'Entretien', 'EntretienVus', 'Attente']);
    g.codes[TEL] = 410;
    matin();
    expect(g.onglets._PushSubs.data).toHaveLength(1);        // les deux copies retirées
  });

  it('essai : compte vérifié exigé, texte lisible par ce seul appareil', () => {
    expect(abonner({ essai: 1 })).toMatchObject({ success: true, essai: 201 });
    expect(g.lus(TEL)[0].t).toBe('🔔 Notification d’essai');
    expect(g.lus('https://web.push.apple.com/autre')).toEqual([]);
    expect(g.lus(undefined)).toEqual([]);
    g.envois.length = 0;
    expect(abonner({ essai: 1 }, null).essai).toBe(0);
    expect(g.envois).toEqual([]);
  });
});

it('Entretien.gs est la copie exacte de js/entretienCalcul.js (sinon : npm run sync:conso)', () => {
  expect(lire(CIBLE_ENTRETIEN).replace(/\r\n/g, '\n')).toBe(versGas(lire(SOURCE_ENTRETIEN), 'entretienCalcul.js'));
});

describe('Service Worker : affichage', () => {
  /** Réveille sw.js. `reponses` : corps JSON par action ; `seuils` : cache local. */
  async function reveiller(reponses, seuils) {
    const vus = [], ecoute = {};
    const self = {
      addEventListener: (t, f) => { ecoute[t] = f; }, location: { hostname: 'x' },
      registration: {
        showNotification: async (t, o) => { vus.push([t, o.body, o.data.url]); },
        pushManager: { getSubscription: async () => ({ endpoint: TEL }) },
      },
    };
    const fetch = async url => {
      const u = new URL(url), corps = reponses[u.searchParams.get('action')];
      if (u.searchParams.get('action') === 'pushMessages') expect(u.searchParams.get('endpoint')).toBe(TEL);
      return { ok: true, json: async () => { if (corps === undefined) throw new SyntaxError('HTML'); return corps; } };
    };
    const caches = { open: async () => ({ match: async () => seuils && { json: async () => seuils } }) };
    vm.runInNewContext(lire(fileURLToPath(new URL('../public/sw.js', import.meta.url))), { self, fetch, caches, URL, encodeURIComponent });
    let fini;
    ecoute.push({ data: null, waitUntil: p => { fini = p; } });
    await fini;
    return vus;
  }
  const E85 = { enabled: true, seuil: 0.85 };

  it('affiche les textes préparés par le script', async () => {
    expect(await reveiller({ pushMessages: { messages: [{ t: 'A', b: 'a', url: './#/accueil' }, { t: 'B' }] } }))
      .toEqual([['A', 'a', './#/accueil'], ['B', '', './#/accueil']]);
  });
  it('script pas à jour : alerte de prix comme avant', async () => {
    expect(await reveiller({ lowprices: { E85: { prix: 0.7, station: 'Douai' } } }, { E85 }))
      .toEqual([['🌿 E85 avantageux !', '🌿 E85 à 0.700 €/L\n📍 Douai', './#/carte']]);
  });
  it('script muet : le message de repli suit ce qui est activé', async () => {
    expect((await reveiller({}, { E85, ENTRETIEN: { enabled: true } }))[0][0]).toBe('⛽ Prix bas détecté');
    expect((await reveiller({}, { ENTRETIEN: { enabled: true } }))[0][0]).toBe('🔧 Rappel d’entretien');
  });
});
