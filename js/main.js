/* ═══════════════════════════════════════
   Suivi Conso E85 — Point d'entrée v3.11.0.1
   ES Module : chargé en defer automatique
═══════════════════════════════════════ */
import { APP_VERSION, FUEL_CONFIG, DRAFT_KEY } from './config.js';
import { state }       from './state.js';
import { computeTriplet, showFeedback }  from './ui.js';
import { showStationPopup } from './itineraire.js';

import { chargerVehicules, onVehiculeChange, confirmerAjoutVehicule, setCurrentVehicule } from './vehicules.js';
import { showPinLabel, hideMap, initMapInteractions } from './carte.js';
import { initMapFullscreen } from './mapfullscreen.js';
import { initStationsMapInteractions, renderStationsCard } from './stationsmap.js';
import { initAlentour, renderAlentour, refreshAlentourDetours } from './cartealentour.js';
import { _buildTypeToggle, setType, registerPriceCallback, initTypeToggle } from './carburant.js';
import { fetchPricesNearUser, fetchPricesByCP } from './prix.js';
import { geolocate, pickStation, highlightNearbyItem, initNearbyList, refreshComparateur } from './geo.js';
import { onAutreInput, setRadius } from './recherche.js';
import { onStationChange, onKmInput, submitForm, checkDuplicate, saveDraft, restoreDraft, initVoiceKm, beginEditPlein, cancelEditPlein, onLitresInput, proposerCarburant } from './formulaire.js';
import { chargerStations, mergeHistoryStations } from './stations.js';
import { initTheme, toggleTheme } from './theme.js';
import { chargerHistorique, dupliquerDernier, voirTout, exportHistoriqueCSV, exportHistoriqueAllCSV, initCsvSepSetting, initHistoireFilters, initHistoireShare, initHistoireDelete, initHistoireEdit, getRecordByKey, getAllRecords, rerenderHistorique, renderFullHistory, setEcoProvider } from './historique.js';
import { computeEcoByFill } from './statsParams.js';
import { renderStats, initBilanSheet } from './stats.js';
import { initSparkToggles, initKitSetting, initRentabiliteSettings, initBudgetSetting, initCo2ObjectifSetting, initRapport, refreshConversionInputs, initFiche } from './statsSettings.js';
import { syncDepenses, getAllDepenses } from './depenses.js';
import { initDepensesUI, renderDepenses } from './depensesUI.js';
import { initEntretienUI, renderEntretiens, renderRappelsEntretien } from './entretienUI.js';
import { renderReservoir } from './reservoirUI.js';
import { reconcilierVehicules } from './vehiculesSync.js';
import { initComparatifExport } from './comparatif.js';
import { prewarmServerStats, getServerStats } from './statsApi.js';
import { loadSectorPrices, renderSectorBestCard, applyHistPriceToForm } from './secteur.js';
import { initWrapped, renderWrapped } from './wrapped.js';
import { initScanner }       from './scanPhotos.js';
import { initPWA }           from './pwa.js';
import { initOffline, syncQueue } from './offline.js';
import { initNotifications, updateNotifUI, registerPushSubscription, isPushVoulu } from './notifications.js';
import { syncParametres, initCompteUI } from './parametres.js';
import { initIntegriteUI } from './integrite.js';
import { initRouter, navigate } from './router.js';
import { initPullRefresh } from './pullrefresh.js';
import { initSwipe } from './swipe.js';
import { initHistSwipe } from './histSwipe.js';
import { initRentabilite, updateRentabilite } from './rentabilite.js';
import { initBadges, refreshBadges } from './badges.js';
import { initSimulateur } from './simulateur.js';
import { masquerDerive, reafficherDerive } from './derive.js';
import { initPreferences, renderHomeResume } from './preferences.js';
import { initAuth, renderAuthSlot, authEnabled, isAuthed } from './auth.js';

/* ─── Init synchrone ─── */
initTheme();
const t = new Date();
document.getElementById('fDate').value =
  `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,'0')}-${String(t.getDate()).padStart(2,'0')}`;
_buildTypeToggle({});
document.querySelector('.radius-btn[data-m="5000"]')?.classList.add('active');
document.getElementById('appVersion').textContent = 'v' + APP_VERSION;

/* ─── Câblage callback (rompt la dépendance circulaire carburant ↔ prix) ─── */
registerPriceCallback(fetchPricesNearUser);

/* ─── Véhicules communs à tous les appareils : union local ∪ Sheet (clé
   Parametres « vehicules ») ∪ véhicules déduits des pleins et des dépenses.
   Appelée au démarrage, après chaque synchro (paramètres, historique,
   dépenses) et après un ajout / une suppression de véhicule. */
function syncVehicules(serveur) {
  try {
    const r = reconcilierVehicules({ pleins: getAllRecords(), depenses: getAllDepenses(), serveur });
    if (r.changed) _refreshVehBar();
  } catch (e) { console.warn('[Véhicules] réconciliation échouée :', e?.message || e); }
}
window.addEventListener('vehicules-modifies', () => syncVehicules());

/* W123 : rappels d'entretien (dépendent des pleins, des dépenses et des réglages). */
function refreshEntretien() {
  renderEntretiens();
  renderRappelsEntretien();
  refreshBadges();
}
window.addEventListener('depenses-modifiees', refreshEntretien);

/* ─── Chargement asynchrone des données ─── */
chargerStations();
chargerVehicules();
syncVehicules();

/* ─── U7 — Les données PERSONNELLES (stats, historique, paramètres, file
   hors-ligne) ne se chargent au démarrage QUE si l'auth est inactive (legacy)
   ou si l'utilisateur est déjà connecté (session en cache). Sinon on attend
   l'événement 'auth-changed' → évite de placer les données du propriétaire
   dans le cache d'un visiteur non connecté. */
const persoAllowed = () => !authEnabled() || isAuthed();

/* ─── W59/S12 — pré-chauffe le cache des agrégats serveur (démarrage rapide) ─── */
if (persoAllowed()) prewarmServerStats(state.currentVehiculeNom || '');

/* ─── W15 — Restaurer le brouillon après init async des véhicules/stations ─── */
setTimeout(() => {
  const d = restoreDraft();
  if (d) {
    if (d.type && typeof window.setType === 'function') window.setType(d.type);
    showFeedback('info', '📝 Brouillon restauré', 'Vos données précédentes ont été récupérées.');
  }
}, 800);

/* ─── W35 — Suggérer le km dès que l'historique est chargé (données disponibles) ─── */
if (persoAllowed()) chargerHistorique().then(() => {
  // Fusionne les stations vues dans l'historique avec la liste curée (GS)
  mergeHistoryStations(getAllRecords().map(r => r['Station essence']));
  syncVehicules();   // véhicules déduits des pleins (appareil neuf : liste vide)
  refreshConversionInputs();   // W113 — « converti ou non » se déduit aussi des pleins
  if (!localStorage.getItem(DRAFT_KEY)) proposerCarburant();

  // W37 — bilan annuel (les enregistrements sont disponibles)
  initWrapped();

  // W45 — badges onglets (compteur Historique dès l'historique chargé)
  refreshEntretien();

  // U5 — met à jour la tuile « reprendre » avec le dernier plein fraîchement chargé
  renderHomeResume();
  renderReservoir();   // W122
  renderStats();
  updateRentabilite();   // W117 : surconso mesurée disponible
  refreshAlentourDetours(); refreshComparateur();   // W118

  // W38 — prix secteur : charge le snapshot quotidien puis enrichit l'historique
  loadSectorPrices().then(() => {
    renderSectorBestCard();
    rerenderHistorique();   // affiche l'écart « payé X €/L de plus que le secteur »
    renderStats();
    refreshBadges();        // W45 — pastille Carte (meilleur prix secteur du jour)
  });

  onKmInput();   // W126 : kilométrage estimé proposé en texte grisé, jamais saisi d'office
});

/* ─── Scanner ticket de caisse (W17) ─── */
initScanner();

/* ─── PWA : Service Worker + install prompt ─── */
initPWA();

/* ─── Mode hors-ligne : queue + sync ─── */
initOffline();

/* ─── Notifications prix E85 ─── */
initNotifications();

/* ─── P1 — Synchronisation des paramètres métier (app ⇆ Sheet ⇆ Excel) ───
   Pull serveur + réconciliation LWW au démarrage ; sur changement appliqué
   localement, on rafraîchit les stats et l'UI des alertes. */
window.addEventListener('parametres-synced', e => {
  syncVehicules(e.detail?.serveur?.vehicules);   // union, même si rien n'a changé (déduction)
  const changed = e.detail?.changed || [];
  if (!changed.length) return;
  if (changed.some(c => c.startsWith('seuil_'))) {
    updateNotifUI();
    refreshBadges();
    if (isPushVoulu()) registerPushSubscription();   // re-propage les seuils au cache / serveur push
  }
  refreshConversionInputs();      // W91 — les valeurs globales legacy servent de repli
  refreshEntretien();
  renderReservoir();              // W122 : taille du réservoir
  renderStats();                  // kit / budget / objectif CO₂ / surconso
  rerenderHistorique();           // W93 — économie par plein (surconso / écart / référence)
});

/* W91b — Synchro des dépenses d'entretien (LWW par id). Re-rendu à l'application. */
window.addEventListener('depenses-synced', e => {
  syncVehicules();   // véhicules déduits des dépenses
  if (!e.detail?.changed) return;
  renderDepenses();
  refreshEntretien();
  renderStats();
});

if (navigator.onLine && persoAllowed()) { syncParametres(); syncDepenses(); }

/* Sync au démarrage si des pleins sont en attente et qu'on est en ligne */
if (navigator.onLine && persoAllowed()) syncQueue();

/* ─── U7 — Comptes Google (auth) ───────────────────────────────────────
   initAuth() charge GIS et tente une reconnexion silencieuse. À chaque
   (dé)connexion, on rafraîchit le bloc identité du header et on recharge les
   données PERSONNELLES du compte courant (historique, stats, paramètres,
   file hors-ligne) — ou on les vide à la déconnexion (via le mur du routeur). */
initAuth();
window.addEventListener('auth-changed', () => {
  renderAuthSlot();
  initCompteUI();
  if (typeof window.renderStats === 'function') window.renderStats();
  if (!navigator.onLine) return;
  chargerHistorique().then(() => {
    syncVehicules();
    refreshConversionInputs();
    initWrapped();
    refreshEntretien();
    renderHomeResume();
    renderReservoir();   // W122
    renderStats();
    updateRentabilite();
    refreshAlentourDetours(); refreshComparateur();   // W118
  });
  prewarmServerStats(state.currentVehiculeNom || '');
  syncParametres();
  syncDepenses();   // W91b — récupère/pousse les dépenses du compte connecté
  syncQueue();
  if (isAuthed() && isPushVoulu()) registerPushSubscription();   // W128 — rattache l'appareil au compte
});

/* ─── T2 — Handlers statiques (addEventListener) ─── */
function initStaticHandlers() {
  // Header
  document.getElementById('themeToggle')?.addEventListener('click', toggleTheme);
  document.getElementById('pwaInstallBtn')?.addEventListener('click', () => window._pwaInstall?.());
  document.querySelector('#iosBanner .pwa-close')?.addEventListener('click', () => window._pwaDismiss?.('iosBanner'));

  // Bandeau épuré : menu ⋯ (les actions 🏠/🌙/📲 sont des items, câblés par id ci-dessus/ailleurs).
  const hmBtn = document.getElementById('hmenuBtn');
  const hmPop = document.getElementById('hmenuPop');
  if (hmBtn && hmPop) {
    const setMenu = (open) => {
      hmPop.hidden = !open;
      hmBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    };
    hmBtn.addEventListener('click', e => { e.stopPropagation(); setMenu(hmPop.hidden); });
    hmPop.addEventListener('click', () => setMenu(false));        // clic sur un item → action (par id) puis fermeture
    document.addEventListener('click', e => { if (!hmPop.hidden && !e.target.closest('.hmenu')) setMenu(false); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !hmPop.hidden) setMenu(false); });
  }

  // Véhicule
  document.getElementById('vehiculeSel')?.addEventListener('change', onVehiculeChange);
  // U9 — sélecteur véhicule GLOBAL (barre sous l'en-tête) → source unique de vérité
  document.getElementById('vehiculeSelGlobal')?.addEventListener('change', e => setCurrentVehicule(e.target.value));
  document.getElementById('fNouveauVehicule')?.addEventListener('keydown', e => {
    if (e.key === 'Enter') confirmerAjoutVehicule();
  });
  document.getElementById('vehiculeAjouterBtn')?.addEventListener('click', confirmerAjoutVehicule);

  // Formulaire — W15 : saveDraft sur chaque modification
  document.getElementById('fDate')?.addEventListener('change', () => { applyHistPriceToForm(); checkDuplicate(); saveDraft(); });
  document.getElementById('fKm')?.addEventListener('input', () => { onKmInput(); checkDuplicate(); saveDraft(); });
  document.getElementById('fPartiel')?.addEventListener('change', saveDraft);
  document.getElementById('fLitres')?.addEventListener('input', () => { computeTriplet('litres'); checkDuplicate(); saveDraft(); });
  document.getElementById('fPrix')?.addEventListener('input', () => { computeTriplet('prix'); saveDraft(); });
  document.getElementById('fCout')?.addEventListener('input', () => { computeTriplet('cout'); saveDraft(); });
  document.getElementById('fCp')?.addEventListener('keydown', e => { if (e.key === 'Enter') fetchPricesByCP(); });
  document.getElementById('cpSearchBtn')?.addEventListener('click', fetchPricesByCP);

  // Station — W15 : saveDraft sur changement station/saisie manuelle
  document.getElementById('stationSel')?.addEventListener('change', () => { onStationChange(); saveDraft(); });
  document.getElementById('geoBtn')?.addEventListener('click', geolocate);
  document.getElementById('fAutre')?.addEventListener('input', () => { onAutreInput(); saveDraft(); });

  // Radius — délégation sur #autreField (les boutons ont déjà data-m)
  document.getElementById('autreField')?.addEventListener('click', e => {
    const btn = e.target.closest('.radius-btn');
    if (!btn) return;
    const m = btn.dataset.m === 'null' ? null : parseInt(btn.dataset.m, 10);
    setRadius(btn, m);
  });

  // Carte
  document.querySelector('#stationMapWrap .map-close-btn')?.addEventListener('click', hideMap);

  // Historique
  document.querySelector('[data-action="dupliquerDernier"]')?.addEventListener('click', () => {
    cancelEditPlein();   // sinon la copie écraserait le plein en cours de modification
    dupliquerDernier();
    navigate('saisie');   // le formulaire pré-rempli est dans la vue Saisie
  });
  document.querySelector('[data-action="chargerHistorique"]')?.addEventListener('click', chargerHistorique);
  document.querySelector('[data-action="voirTout"]')?.addEventListener('click', voirTout);
  document.querySelector('[data-action="exportHistoriqueCSV"]')?.addEventListener('click', exportHistoriqueCSV);
  document.querySelector('[data-action="exportHistoriqueAllCSV"]')?.addEventListener('click', exportHistoriqueAllCSV);

  // Submit
  document.getElementById('submitBtn')?.addEventListener('click', submitForm);

  // W92 — Édition d'un plein : ouverture du formulaire pré-rempli sur demande
  // (émise par historique.js / histSwipe.js), puis bouton « Annuler la modification ».
  window.addEventListener('plein-edit-request', e => {
    const rec = getRecordByKey(e.detail?.rowKey || '');
    if (!rec) return;
    navigate('saisie');
    beginEditPlein(rec);
  });
  document.getElementById('editCancelBtn')?.addEventListener('click', cancelEditPlein);

  // W43 — accueil à tuiles : bouton 🏠 + tuiles + raccourcis
  document.getElementById('homeBtn')?.addEventListener('click', () => navigate('accueil'));
  document.getElementById('view-accueil')?.addEventListener('click', e => {
    const rappel = e.target.closest('[data-entretien-veh]');   // W123
    if (rappel) {
      setCurrentVehicule(rappel.dataset.entretienVeh);
      navigate('params');
      focusSettingsField('entretienCard');
      return;
    }
    const reservoir = e.target.closest('[data-reservoir-veh]');   // W122
    if (reservoir) {
      setCurrentVehicule(reservoir.dataset.reservoirVeh);
      navigate('params');
      focusSettingsField('ficheReservoir');
      return;
    }
    // La vue porte elle-même data-view : sans ce retour, le volet serait redessiné donc refermé.
    if (e.target.closest('#homeReservoir')) return;
    const tile = e.target.closest('[data-view]');
    if (tile) {
      navigate(tile.dataset.view);
      if (tile.dataset.focus) focusSettingsField(tile.dataset.focus);   // tuile « Dépenses »
      return;
    }
    const sc = e.target.closest('[data-shortcut]');
    if (!sc) return;
    if (sc.dataset.shortcut === 'dernier') { cancelEditPlein(); dupliquerDernier(); }
    navigate('saisie');
  });

  // W45 — réévalue la pastille ⚙️ après (dés)activation d'une alerte
  document.getElementById('notifFuelRows')?.addEventListener('change', () => setTimeout(refreshBadges, 300));

  // W39 — lien « définir un budget » (état vide de la carte Stats) : navigue vers
  // Réglages, déplie le bloc repliable si besoin, scrolle et focalise le champ.
  document.getElementById('statsBox')?.addEventListener('click', e => {
    const link = e.target.closest('[data-focus]');
    if (!link) return;
    focusSettingsField(link.dataset.focus);
  });
}

/** Déplie le bloc repliable de Réglages contenant `id`, y défile et met le focus. */
function focusSettingsField(id) {
  setTimeout(() => {
    const inp = document.getElementById(id);
    if (!inp) return;
    const card = inp.closest('.card.collapsible');
    if (card?.classList.contains('collapsed')) card.querySelector('.section-title')?.click();
    inp.scrollIntoView({ behavior: 'smooth', block: inp.offsetHeight > 300 ? 'start' : 'center' });
    inp.focus({ preventScroll: true });
  }, 80);
}

initStaticHandlers();
initTypeToggle();      // carburant.js — délégation sur #typeToggle
initNearbyList();      // geo.js — délégation sur #nearbyList
initMapInteractions(); // carte.js — délégation sur #stationMap
initMapFullscreen();   // mapfullscreen.js — W63 bouton ⛶ plein écran des cartes
initStationsMapInteractions(); // stationsmap.js — clic marqueur favori → popup itinéraire (S11)
initAlentour();        // cartealentour.js — D3 sélecteur de rayon (stations alentour)
setEcoProvider(computeEcoByFill); // W93 — économie par plein E85 vs carburant de référence
initHistoireFilters(); // historique.js — filtres historique complet (W32)
initCsvSepSetting();   // historique.js — W54 choix du séparateur CSV (persisté)
initHistoireShare();   // historique.js — W26 Web Share API
initHistoireDelete();  // historique.js — suppression d'un plein (UI + GoogleSheet)
initHistoireEdit();    // historique.js — W92 déclencheur d'édition (bouton ✏️ + tap/clavier)
initHistSwipe();       // histSwipe.js — W92 swipe-gauche → tiroir d'actions (tactile)
initComparatifExport(); // comparatif.js — W52 export CSV du comparatif véhicules
initSparkToggles();    // stats.js — W34 filtres sparkline multi-carburant
initKitSetting();      // stats.js — prix du boitier (kit) pour l'economie nette
initRentabiliteSettings(); // stats.js — X67/X68/X69 postes de cout + reference + projection
initFiche();           // statsSettings.js — W113 fiche du véhicule
initDepensesUI();      // depenses.js — W91 dépenses d'entretien par véhicule (liste + total)
initEntretienUI(refreshEntretien); // W123 : rappels d'entretien au kilométrage
initBudgetSetting();   // stats.js — W39 objectif budget carburant mensuel
initCo2ObjectifSetting(); // stats.js — W51 objectif CO₂ annuel évité
initRapport();         // stats.js — rapport mensuel consultable (sélecteur de mois)
initSimulateur();      // simulateur.js : W124 curseurs prix E85 et km par an
initBilanSheet();      // stats.js — W83/W84 carte « Bilan Google Sheets » (reconstruire + ouvrir)
initVoiceKm();         // formulaire.js — W35 dictée vocale km
/* W42 — la carte statique est rendue hors écran (offsetWidth=0) : on la re-cadre
   à l'affichage de l'onglet Carte pour un dimensionnement correct.
   U9 — on (dé)montre aussi la barre véhicule globale selon la vue active.
   IMPORTANT (#11) — ce listener DOIT être enregistré AVANT initRouter() :
   initRouter() émet un `viewchange` SYNCHRONE au chargement (deep-link / F5 direct
   sur #/carte). Posé après, ce premier événement est perdu → la carte alentour /
   stations habituelles ne se rend jamais sur un rechargement direct de l'onglet. */
let _curView = '';
function _refreshVehBar() {
  const bar = document.getElementById('vehBar');
  if (!bar) return;
  const hasVeh   = (document.getElementById('vehiculeSelGlobal')?.options.length || 0) > 1;
  const gateOpen = !document.getElementById('loginGate')?.hidden;
  bar.hidden = !(hasVeh && !gateOpen && ['stats', 'carte', 'historique'].includes(_curView));
}
window.addEventListener('viewchange', e => {
  _curView = e.detail?.view || _curView;
  if (_curView === 'carte') { renderStationsCard(); renderAlentour(); }   // D3 — stations alentour
  if (_curView === 'accueil' || _curView === 'params') refreshEntretien();
  if (_curView === 'accueil') renderReservoir();   // W122
  _refreshVehBar();
});

initRouter();          // router.js — W42 navigation par vues (onglets + hash)
initPullRefresh();     // pullrefresh.js — W46 tirer vers le bas → recharge l'app
initSwipe();           // swipe.js — W44 balayage gauche/droite entre onglets
initRentabilite();     // rentabilite.js : W117 prix d'équilibre de l'E85
initBadges();          // badges.js — W45 pastilles de notification sur les onglets
initPreferences();     // preferences.js — U4 vue de départ · U5 tuile reprendre · U6 blocs repliables
initCompteUI();        // parametres.js — U7 « Mon compte » + suppression RGPD
initIntegriteUI();     // integrite.js — contrôle d'intégrité des pleins (action GAS audit)

/* W120 : alerte de consommation anormale, masquer ou réafficher */
document.getElementById('deriveBox')?.addEventListener('click', e => {
  const b = e.target.closest('[data-derive-vu],[data-derive-voir]');
  if (!b) return;
  const vu = b.dataset.deriveVu;
  if (vu != null) masquerDerive(vu, b.dataset.deriveT);
  else reafficherDerive(b.dataset.deriveVoir);
  renderStats();
  refreshBadges();
  document.querySelector('#deriveBox .derive-btn')?.focus();   // le bouton cliqué a été remplacé
});

/* U9 — Changement de véhicule GLOBAL (barre header, select saisie, ajout/suppression)
   → re-render de toutes les vues filtrées par véhicule (source : 'vehicule-changed'). */
window.addEventListener('fiche-modifiee', () => { onLitresInput(); proposerCarburant(); });
window.addEventListener('vehicule-changed', () => {
  onKmInput();            // km de référence dépend du véhicule
  onLitresInput();        // W113 — réservoir du véhicule
  proposerCarburant();    // W113 — carburant de la fiche
  refreshConversionInputs(); // W91 — coûts de conversion du nouveau véhicule
  renderEntretiens();     // W123
  renderReservoir();      // W122
  renderDepenses();       // W91 — dépenses d'entretien du nouveau véhicule
  renderStats();          // KPIs / prédiction / CO₂ / bilan
  refreshBadges();        // W120 : pastille Stats du véhicule affiché
  renderWrapped();        // bilan annuel (périmètre véhicule)
  renderStationsCard();   // carte stations (carburant par défaut du véhicule)
  refreshComparateur();   // W118 : gain net des détours
  if (_curView === 'carte') renderAlentour();   // D3 — re-trie l'alentour sur le carburant du véhicule
  // Historique complet : suit le véhicule global (source = state, pas le select masqué
  // dont les options ne sont peuplées qu'à l'ouverture de l'historique complet).
  renderFullHistory(
    state.currentVehiculeNom || '',
    document.getElementById('histTypeFilter')?.value || ''
  );
  _refreshVehBar();       // U9 — réévalue la barre (ex. 1er véhicule ajouté → la barre peut apparaître)
});

/* ─── W64 — Hub de mise à jour après un nouveau plein ───────────────────────
   Émis par formulaire.js (événement 'plein-added') sur succès d'enregistrement.
   Point UNIQUE de refresh : recharge l'historique puis rafraîchit l'ensemble des
   parties dédiées (5 derniers, KPIs, sparkline prix, CO₂/budget, prédiction,
   Wrapped, badges, tuile accueil) + invalide le cache des agrégats serveur
   (périmé ≤ 1 h) pour que les KPIs annuels reflètent le plein à l'instant.
   Réplique la séquence de chargement initial (cohérence) ; idempotent. */
function refreshAfterPlein() {
  const veh = state.currentVehiculeNom || '';
  // Invalide + recalcule les agrégats serveur (force), puis re-rend les KPIs annuels.
  getServerStats(veh, 0, { force: true }).then(() => renderStats()).catch(() => { /* hors-ligne : calcul local */ });
  chargerHistorique().then(() => {
    mergeHistoryStations(getAllRecords().map(r => r['Station essence']));
    initWrapped();
    refreshEntretien();
    renderHomeResume();
    renderReservoir();   // W122
    renderStats();
    updateRentabilite();
    refreshAlentourDetours(); refreshComparateur();   // W118
    onKmInput();   // W126 : suggestion recalculée avec le nouveau plein
    // Prix secteur : ré-enrichit l'historique (écart payé/secteur) et la sparkline.
    loadSectorPrices().then(() => {
      renderSectorBestCard();
      rerenderHistorique();
      renderStats();
      refreshBadges();
    });
  });
}
window.addEventListener('plein-added', refreshAfterPlein);

/* W127 : plein supprimé ou remis en place. Les agrégats serveur ne changent qu'une fois l'envoi fait. */
window.addEventListener('pleins-modifies', e => {
  if (e.detail?.envoye) {
    getServerStats(state.currentVehiculeNom || '', 0, { force: true }).then(() => renderStats()).catch(() => { /* hors-ligne */ });
    refreshBadges();
    return;
  }
  refreshEntretien();
  renderHomeResume();
  renderReservoir();   // W122
  renderStats();
  updateRentabilite();
  onKmInput();
});

/* ─── Exposition globale minimale (requise par modules non-importants) ─── */
Object.assign(window, {
  renderStats,    // carburant.js/setType() → typeof window.renderStats === 'function'
  renderWrapped,  // vehicules.js/onVehiculeChange() → W37 bilan annuel suit le véhicule
  renderStationsCard, // vehicules.js/onVehiculeChange() → W47 carte re-défaut carburant
  setType,        // ticket.js/fillFormFromTicket() → window.setType
  computeTriplet, // ticket.js/fillFormFromTicket() → window.computeTriplet
});

/**
 * selectStationFromMap — orchestre carte + geo.
 * Appelée depuis initMapInteractions() (délégation sur #stationMap).
 */
window.selectStationFromMap = function(idx) {
  const s = state._mapStations[idx]; if (!s) return;

  // Highlight visuel du marqueur cliqué (repli OSM maison ; inerte en Google Maps).
  state._mapStations.forEach((_, i) => {
    const p = document.getElementById('mapPinDot' + i);
    if (p) p.style.background = i === idx ? '#1B3A5C' : '#2E75B6';
  });
  showPinLabel(idx);

  /* S11/1a/1b — popup infos + itinéraire (Waze / Google Maps).
     Le clic n'AUTO-SÉLECTIONNE plus la station (la liste reste affichée) : la
     sélection pour le formulaire se fait explicitement via « Choisir cette
     station » (onSelect), symétrique avec le clic dans la liste. */
  const cfg   = FUEL_CONFIG[state.currentType];
  const prix  = s.prices ? s.prices[state.currentType] : null;
  showStationPopup({
    name: s.name,
    lat:  s.lat,
    lon:  s.lon,
    dist: s.dist,
    sub:  s.sub,
    priceLabel: prix != null ? `${cfg.short} ${parseFloat(prix).toFixed(3)} €/L` : null,
    onSelect: () => {
      pickStation(s.name, s.lat, s.lon);
      if (s.src === 'nearby') {
        highlightNearbyItem(s.srcIdx);
        document.getElementById('nearbyItem' + s.srcIdx)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    },
  });
};
