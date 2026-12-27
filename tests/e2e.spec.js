/**
 * Tests E2E Playwright : saisie d'un plein, de l'accueil à l'historique (T1, W112).
 *
 * Aucun appel réel : le script Google, l'API des prix et la connexion Google sont
 * simulés, toute autre adresse extérieure est coupée. Le script simulé garde les
 * pleins reçus en mémoire et les renvoie à l'export, comme le vrai. Les tests
 * vérifient donc ce que l'app ENVOIE, et pas seulement ce qu'elle affiche.
 */

import { test, expect } from '@playwright/test';

test.use({
  locale: 'fr-FR',
  timezoneId: 'Europe/Paris',
  serviceWorkers: 'block',   // un service worker répondrait à la place des simulations
});

const VEHICULE = 'Clio';
const STATION  = 'Leclerc - Douai';
const COORDS   = { lat: 50.371, lon: 3.08, src: 'test' };

const PRIX_STATION = { e85_prix: '0.798', sp98_prix: '2.091', gazole_prix: '1.745' };

/** Plein déjà présent dans l'historique au démarrage. */
const PLEIN_EXISTANT = {
  sync_id:           'plein-existant',
  Horodatage:        '2026-05-20T12:00:00',
  Date:              '2026-05-20',
  Type:              'SuperEthanol E85',
  'Km compteur':     11000,
  'Nb. Litres':      40,
  'Prix €/L':        0.81,
  'Coût €':          32.4,
  'Station essence': STATION,
  'Véhicule':        VEHICULE,
};

/** Date du jour à Paris, au format du champ date. */
const aujourdhui = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());

/** Ligne de l'export pour un plein envoyé par l'app. */
const enLigneExport = p => ({
  sync_id:           p.sync_id,
  Horodatage:        new Date().toISOString(),
  Date:              p.date,
  Type:              p.type,
  'Km compteur':     Number(p.km),
  'Nb. Litres':      Number(p.litres),
  'Prix €/L':        Number(p.prix),
  'Coût €':          p.cout,
  'Station essence': p.station,
  'Véhicule':        p.vehicule,
  'Plein partiel':   p.partiel ? 'Oui' : '',
});

/**
 * Monte les simulations réseau.
 * @returns état du script simulé : `pleins` (feuille), `envois` (POST de pleins reçus),
 *   `stationsAjoutees`, `refus` (message d'erreur à renvoyer), `coupe` (réseau absent),
 *   `reponsePerdue` (le prochain plein est enregistré mais la réponse n'arrive pas).
 */
async function simulerReseau(page) {
  const gas = {
    pleins: [{ ...PLEIN_EXISTANT }],
    envois: [], stationsAjoutees: [],
    refus: null, coupe: false, reponsePerdue: false,
  };
  const json = (route, body) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

  await page.route(url => url.hostname !== 'localhost', route => route.abort());

  await page.route('https://data.economie.gouv.fr/**', route =>
    gas.coupe ? route.abort() : json(route, { results: [PRIX_STATION] }));

  await page.route('https://script.google.com/**', route => {
    if (gas.coupe) return route.abort('internetdisconnected');

    const requete = route.request();
    if (requete.method() === 'GET') {
      switch (new URL(requete.url()).searchParams.get('action')) {
        case 'export':   return json(route, { records: gas.pleins, ids: gas.pleins.map(p => p.sync_id) });
        case 'stations': return json(route, { stations: [STATION, 'Total Waziers'] });
        default:         return json(route, {});
      }
    }

    const corps = requete.postDataJSON();
    if (corps.action === 'addStation') {
      gas.stationsAjoutees.push(corps.station);
      return json(route, { success: true });
    }
    // Un nouveau plein part sans « action » ; une modification porte updatePlein.
    if (corps.action && corps.action !== 'updatePlein') return json(route, { success: true });

    gas.envois.push(corps);
    if (gas.refus) return json(route, { success: false, error: gas.refus });
    const i = gas.pleins.findIndex(p => p.sync_id === corps.sync_id);
    if (i >= 0) gas.pleins[i] = enLigneExport(corps);
    else gas.pleins.push(enLigneExport(corps));
    if (gas.reponsePerdue) {
      gas.reponsePerdue = false;
      return route.abort('connectionreset');
    }
    return json(route, { success: true });
  });
  return gas;
}

/** Prépare l'appareil : session Google (`active`, `expiree` ou `aucune`) et position connue de la station. */
async function preparerAppareil(page, session) {
  await page.addInitScript(({ session, station, coords }) => {
    localStorage.setItem('suivi_e85_station_coords', JSON.stringify({ [station]: coords }));
    if (session === 'aucune') return;
    const exp = Math.floor(Date.now() / 1000) + (session === 'expiree' ? -60 : 3600);
    localStorage.setItem('suivi_e85_auth_profile',
      JSON.stringify({ email: 'e2e@test.local', name: 'E2E Test', given_name: 'E2E', exp, sub: 'e2e' }));
    localStorage.setItem('suivi_e85_auth_token', 'jeton-e2e');
  }, { session, station: STATION, coords: COORDS });
}

/** Attend la fin du démarrage de l'app, restauration du brouillon (800 ms) comprise. */
async function attendreDemarrage(page, { connecte = true } = {}) {
  await expect(page.locator('#typeToggle .type-btn.active')).toBeAttached();
  await expect(page.locator(`#stationSel option[value="${STATION}"]`)).toBeAttached();
  if (connecte) await expect(page.locator(`#vehiculeSel option[value="${VEHICULE}"]`)).toBeAttached();
  await page.clock.runFor(1000);
}

/** Ouvre l'app sur l'accueil puis va au formulaire par la tuile, comme un utilisateur. */
async function ouvrirSaisie(page, { session = 'active' } = {}) {
  const gas = await simulerReseau(page);
  await preparerAppareil(page, session);
  await page.clock.install();
  await page.goto('/');
  await attendreDemarrage(page, { connecte: session === 'active' });
  await expect(page.locator('#view-accueil')).toBeVisible();
  await page.locator('.home-tile[data-view="saisie"]').click();
  await expect(page.locator('#view-saisie')).toBeVisible();
  await expect(page.locator('h1')).toHaveText("Saisie d'un plein");
  if (session === 'active') await page.selectOption('#vehiculeSel', VEHICULE);
  return gas;
}

/** Remplit un plein E85. La station remplit seule le prix, qu'on attend avant de continuer. */
async function remplirE85(page, { km = '11596', litres = '14.90' } = {}) {
  await page.fill('#fKm', km);
  await page.fill('#fLitres', litres);
  await page.selectOption('#stationSel', STATION);
  await expect(page.locator('#fPrix')).toHaveValue('0.798');
}

const enregistrer = page => page.click('#submitBtn');

async function attendreMessage(page, type, texte) {
  const feedback = page.locator('#feedback');
  await expect(feedback).toContainText(texte);
  await expect(feedback).toHaveClass(new RegExp(`\\b${type}\\b`));
}

async function attendreFormulaireVide(page) {
  for (const id of ['#fKm', '#fLitres', '#fPrix', '#fCout', '#stationSel']) {
    await expect(page.locator(id)).toHaveValue('');
  }
  await expect(page.locator('#fDate')).toHaveValue(aujourdhui());
}

/** Répond à la prochaine fenêtre de confirmation et renvoie son texte. */
function repondreConfirmation(page, accepter) {
  return new Promise(resolve => page.once('dialog', async d => {
    const texte = d.message();
    await (accepter ? d.accept() : d.dismiss());
    resolve(texte);
  }));
}

test.describe("Saisie d'un plein", () => {
  let erreursJs;
  test.beforeEach(({ page }) => {
    erreursJs = [];
    page.on('pageerror', e => erreursJs.push(e.message));
  });
  test.afterEach(() => { expect(erreursJs, 'erreurs JavaScript dans la page').toEqual([]); });

  test("TC-01 · plein E85 : accueil, saisie, envoi, historique", async ({ page }) => {
    const gas = await ouvrirSaisie(page);
    await expect(page.locator('[data-fuel-key="E85"]')).toHaveClass(/active/);
    await expect(page.locator('#fDate')).toHaveValue(aujourdhui());

    await remplirE85(page);
    await expect(page.locator('#kmWarn')).toContainText('+596 km');
    await expect(page.locator('#fCout')).toHaveValue('11.89');   // 14,90 × 0,798

    await enregistrer(page);
    await attendreMessage(page, 'success', 'Plein enregistré');
    await attendreFormulaireVide(page);

    expect(gas.envois).toHaveLength(1);
    expect(gas.envois[0]).toMatchObject({
      date: aujourdhui(), type: 'SuperEthanol E85', km: '11596', litres: '14.90', prix: '0.798',
      cout: 11.89, station: STATION, vehicule: VEHICULE, partiel: false, idToken: 'jeton-e2e',
      stationPrices: { E85: '0.798', SP98: '2.091', GAZOLE: '1.745' },
    });
    expect(gas.envois[0].sync_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(gas.stationsAjoutees).toEqual([]);   // station déjà connue

    await page.locator('.nav-tab[data-view="historique"]').click();
    const lignes = page.locator('#historiqueList .hist-item');
    await expect(lignes).toHaveCount(2);
    await expect(lignes.first()).toContainText('14.90 L · 0.798 €/L');
    await expect(lignes.first()).toContainText(STATION);
  });

  test('TC-02 · plein SP98 : le prix suit le carburant choisi', async ({ page }) => {
    const gas = await ouvrirSaisie(page);
    await remplirE85(page, { km: '12000', litres: '30' });
    await page.locator('[data-fuel-key="SP98"]').click();

    await expect(page.locator('[data-fuel-key="SP98"]')).toHaveClass(/active/);
    await expect(page.locator('#prixLabel')).toContainText('SP98');
    await expect(page.locator('#fPrix')).toHaveValue('2.091');
    await expect(page.locator('#fCout')).toHaveValue('62.73');

    await enregistrer(page);
    await attendreMessage(page, 'success', 'Plein enregistré');
    expect(gas.envois).toHaveLength(1);
    expect(gas.envois[0]).toMatchObject({ type: 'Super 98', prix: '2.091', cout: 62.73 });
  });

  test('TC-03 · champs obligatoires manquants : rien ne part', async ({ page }) => {
    const gas = await ouvrirSaisie(page);
    await page.fill('#fKm', '11596');
    await enregistrer(page);

    await attendreMessage(page, 'error', 'Champs manquants');
    await expect(page.locator('#fKm')).toHaveValue('11596');
    expect(gas.envois).toEqual([]);
  });

  test('TC-04 · station non choisie : rien ne part', async ({ page }) => {
    const gas = await ouvrirSaisie(page);
    await page.fill('#fKm', '11596');
    await page.fill('#fLitres', '14.90');
    await page.fill('#fPrix', '0.798');
    await enregistrer(page);

    await attendreMessage(page, 'error', 'Station manquante');
    expect(gas.envois).toEqual([]);
  });

  test('TC-05 · refus du script Google : message et champs conservés', async ({ page }) => {
    const gas = await ouvrirSaisie(page);
    gas.refus = 'Quota dépassé';
    await remplirE85(page);
    await enregistrer(page);

    await attendreMessage(page, 'error', 'Erreur serveur');
    await expect(page.locator('#feedback')).toContainText('Quota dépassé');
    await expect(page.locator('#fKm')).toHaveValue('11596');
    await expect(page.locator('#fLitres')).toHaveValue('14.90');
    await expect(page.locator('#submitBtn')).toBeEnabled();
  });

  test('TC-06 · hors ligne : le plein attend, puis part au retour du réseau', async ({ page, context }) => {
    const gas = await ouvrirSaisie(page);
    await remplirE85(page);
    gas.coupe = true;
    await context.setOffline(true);
    await enregistrer(page);

    await attendreMessage(page, 'info', 'Enregistré hors-ligne');
    await expect(page.locator('#offlineBadge')).toContainText('1 hors-ligne');
    await attendreFormulaireVide(page);
    expect(gas.envois).toEqual([]);

    gas.coupe = false;
    await context.setOffline(false);
    await attendreMessage(page, 'success', '1 plein synchronisé');
    await expect(page.locator('#offlineBadge')).toBeHidden();
    expect(gas.envois).toHaveLength(1);
    expect(gas.envois[0]).toMatchObject({ km: '11596', litres: '14.90', station: STATION, idToken: 'jeton-e2e' });
    await page.locator('.nav-tab[data-view="historique"]').click();
    await expect(page.locator('#historiqueList .hist-item')).toHaveCount(2);
  });

  test('TC-07 · réponse perdue : le renvoi porte le même identifiant, sans doublon', async ({ page }) => {
    const gas = await ouvrirSaisie(page);
    await remplirE85(page);
    gas.reponsePerdue = true;
    await enregistrer(page);
    await attendreMessage(page, 'info', 'Enregistré hors-ligne');

    await page.locator('#offlineBadge').click();
    await attendreMessage(page, 'success', '1 plein synchronisé');
    expect(gas.envois).toHaveLength(2);
    expect(gas.envois[1].sync_id).toBe(gas.envois[0].sync_id);
    await page.locator('.nav-tab[data-view="historique"]').click();
    await expect(page.locator('#historiqueList .hist-item')).toHaveCount(2);
  });

  test('TC-08 · kilométrage inférieur au dernier plein : confirmation demandée', async ({ page }) => {
    const gas = await ouvrirSaisie(page);
    await remplirE85(page, { km: '10500' });
    await expect(page.locator('#kmWarn')).toContainText('Inférieur au dernier plein');

    let question = repondreConfirmation(page, false);
    await enregistrer(page);
    expect(await question).toContain('Kilométrage rétrograde');
    await expect(page.locator('#fKm')).toHaveValue('10500');
    expect(gas.envois).toEqual([]);

    question = repondreConfirmation(page, true);
    await enregistrer(page);
    await question;
    await attendreMessage(page, 'success', 'Plein enregistré');
    expect(gas.envois).toHaveLength(1);
  });

  test('TC-09 · doublon : avertissement, puis rien ne part si on refuse', async ({ page }) => {
    const gas = await ouvrirSaisie(page);
    await remplirE85(page, { km: '11000', litres: '40' });
    await page.fill('#fDate', PLEIN_EXISTANT.Date);
    await page.fill('#fPrix', '0.81');
    await expect(page.locator('#dupeWarn')).toContainText('Doublon probable');

    const question = repondreConfirmation(page, false);
    await enregistrer(page);
    expect(await question).toContain('Doublon détecté');
    expect(gas.envois).toEqual([]);
  });

  test('TC-10 · plein partiel dans une nouvelle station', async ({ page }) => {
    const gas = await ouvrirSaisie(page);
    await page.fill('#fKm', '11596');
    await page.fill('#fLitres', '10');
    await page.check('#fPartiel');
    await page.selectOption('#stationSel', '__autre');
    await page.fill('#fAutre', 'Station du Port');
    await page.fill('#fPrix', '0.85');
    await enregistrer(page);

    await attendreMessage(page, 'success', 'Plein enregistré');
    await expect(page.locator('#fPartiel')).not.toBeChecked();
    expect(gas.envois[0]).toMatchObject({ station: 'Station du Port', partiel: true, prix: '0.85', cout: 8.5 });
    expect(gas.stationsAjoutees).toEqual(['Station du Port']);
    await expect(page.locator('#stationSel option[value="Station du Port"]')).toBeAttached();
  });

  test("TC-11 · modification d'un plein depuis l'historique", async ({ page }) => {
    const gas = await ouvrirSaisie(page);
    await page.locator('.nav-tab[data-view="historique"]').click();
    await page.locator('#historiqueList .hist-swipe-content').click();

    await expect(page.locator('#editBanner')).toBeVisible();
    await expect(page.locator('#submitText')).toHaveText('Mettre à jour le plein');
    await expect(page.locator('#fDate')).toHaveValue(PLEIN_EXISTANT.Date);
    await expect(page.locator('#fKm')).toHaveValue('11000');
    await expect(page.locator('#fPrix')).toHaveValue('0.81');   // prix payé, pas celui du jour
    await page.fill('#fLitres', '41.5');

    gas.refus = 'Quota dépassé';
    await enregistrer(page);
    await attendreMessage(page, 'error', 'Modification refusée');
    await expect(page.locator('#editBanner')).toBeVisible();
    await expect(page.locator('#submitText')).toHaveText('Mettre à jour le plein');

    gas.refus = null;
    await enregistrer(page);
    await attendreMessage(page, 'success', 'Plein mis à jour');
    await expect(page.locator('#editBanner')).toBeHidden();
    expect(gas.envois).toHaveLength(2);
    expect(gas.envois[1]).toMatchObject({
      action: 'updatePlein', sync_id: 'plein-existant', litres: '41.5', prix: '0.810', km: '11000',
    });
    await page.locator('.nav-tab[data-view="historique"]').click();
    await expect(page.locator('#historiqueList .hist-item')).toHaveCount(1);
    await expect(page.locator('#historiqueList .hist-item')).toContainText('41.50 L');
  });

  test('TC-12 · brouillon retrouvé après rechargement', async ({ page }) => {
    await ouvrirSaisie(page);
    await remplirE85(page);
    await page.fill('#fPrix', '0.789');   // prix corrigé à la main
    await page.reload();
    await attendreDemarrage(page);

    await attendreMessage(page, 'info', 'Brouillon restauré');
    await expect(page.locator('#fKm')).toHaveValue('11596');
    await expect(page.locator('#fLitres')).toHaveValue('14.90');
    await expect(page.locator('#stationSel')).toHaveValue(STATION);
    await expect(page.locator('#fPrix')).toHaveValue('0.789');
  });

  test('TC-13 · session Google expirée : le plein est gardé sur l’appareil', async ({ page }) => {
    const gas = await ouvrirSaisie(page, { session: 'expiree' });
    await remplirE85(page);
    await enregistrer(page);

    await attendreMessage(page, 'info', 'Enregistré sur cet appareil');
    await expect(page.locator('#offlineBadge')).toContainText('1 hors-ligne');
    expect(gas.envois).toEqual([]);
  });

  test('TC-14 · jamais connecté : connexion demandée, saisie conservée', async ({ page }) => {
    const gas = await ouvrirSaisie(page, { session: 'aucune' });
    await remplirE85(page);
    await enregistrer(page);

    await attendreMessage(page, 'info', 'Connexion requise');
    await expect(page.locator('#fKm')).toHaveValue('11596');
    await expect(page.locator('#offlineBadge')).toBeHidden();
    expect(gas.envois).toEqual([]);
  });
});
