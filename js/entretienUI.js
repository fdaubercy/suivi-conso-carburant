/* ═══════════════════════════════════════════════════════════════════════
   entretienUI.js : W123 · Carte « Entretien » des Réglages et rappel de l'accueil
   Calcul et stockage : js/entretien.js.
   ═══════════════════════════════════════════════════════════════════════ */
import { state } from './state.js';
import { todayISO } from './depenses.js';
import { fmtDateDepense } from './depensesUI.js';
import { getAllRecords } from './historique.js';
import { getVehicules } from './vehicules.js';
import { pushParam } from './parametres.js';
import { escHtml } from './utils.js';
import { computeEntretiens, entretiensAFaire, ajouterOperation, supprimerOperation,
         modifierOperation, corrigerDerniere } from './entretien.js';
import { isIOSBrowser, isSupported, getPermission, isEntretienEnabled, toggleEntretien } from './notifications.js';
import { entretienNombre, entretienTexteReste as texteReste } from './entretienCalcul.js';

const ETATS = {
  'a-regler': 'À régler', inconnu: 'À compléter', ok: 'À jour', bientot: 'Bientôt', depasse: 'En retard',
};
const _n = entretienNombre;
const _moisAnnee = iso => new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });

export { texteReste };

function _texteDerniere(e) {
  const d = e.derniere;
  if (!d) return 'Dernière fois inconnue : aucune dépense ne porte ce nom.';
  const km = d.km == null ? ', kilométrage inconnu' : ` à ${d.estime ? 'environ ' : ''}${_n(d.km)} km`;
  const origine = d.source === 'saisie' ? 'corrigé à la main' : `dépense «\u00a0${d.intitule}\u00a0»`;
  const depuis = e.kmDepuis != null ? `, soit ${_n(e.kmDepuis)} km parcourus depuis` : '';
  return `Dernière fois : ${fmtDateDepense(d.date)}${km}${depuis} (${origine}).`;
}

function _texteProchaine(e) {
  if (e.etat === 'a-regler') return 'Indiquez un intervalle pour être prévenu.';
  if (e.etat === 'inconnu') return 'Indiquez la date et le kilométrage de la dernière fois pour calculer l’échéance.';
  const cibles = [e.cibleKm != null && _n(e.cibleKm) + ' km', e.cibleDate && 'le ' + fmtDateDepense(e.cibleDate)].filter(Boolean);
  const prevue = e.prevue?.estimee ? ` Vers ${_moisAnnee(e.prevue.date)} à votre rythme de l’année écoulée.` : '';
  const manque = e.km && e.cibleKm == null ? ' Kilométrage de la dernière fois à compléter.' : '';
  return `Prochaine : ${cibles.join(' ou ')}, ${texteReste(e)}.${prevue}${manque}`;
}

function _ligne(e) {
  const nom = escHtml(e.nom);
  const champ = (cle, valeur, unite, aide) =>
    `<span class="entretien-champ"><input type="number" class="seuil-input" data-champ="${cle}" data-cle="${nom}|${cle}" value="${valeur ?? ''}"
            min="0" step="1" inputmode="numeric" aria-label="${nom} : ${aide}"> <span class="seuil-unit">${unite}</span></span>`;
  const observe = e.etat === 'a-regler' && e.ecartObserve
    ? ` Vos deux dernières dépenses sont espacées d’environ ${_n(e.ecartObserve)} km.` : '';
  return `<li class="entretien-item" data-nom="${nom}">
    <div class="entretien-tete">
      <span class="entretien-nom">${nom}</span>
      <span class="entretien-etat entretien-etat--${e.etat}">${ETATS[e.etat]}</span>
    </div>
    <p class="entretien-txt">${escHtml(_texteDerniere(e))}</p>
    <p class="entretien-txt entretien-prochaine">${escHtml(_texteProchaine(e) + observe)}</p>
    <div class="entretien-champs">Tous les ${champ('km', e.km, 'km', 'intervalle en kilomètres')}
      ou ${champ('mois', e.mois, 'mois', 'intervalle en mois')}</div>
    <details class="entretien-corr"><summary>Corriger la dernière fois</summary>
      <div class="entretien-champs">
        <input type="date" class="seuil-input" data-corr="date" data-cle="${nom}|date" max="${todayISO()}"
               value="${e.derniere?.date || ''}" aria-label="${nom} : date de la dernière fois">
        <input type="number" class="seuil-input" data-corr="km" data-cle="${nom}|fait" min="0" step="1" inputmode="numeric"
               value="${e.derniere?.km ?? ''}" aria-label="${nom} : kilométrage de la dernière fois"> <span class="seuil-unit">km</span>
        <button type="button" class="depense-restore" data-act="corriger">Enregistrer</button>
        ${e.fait_le ? '<button type="button" class="depense-restore" data-act="annuler">Revenir aux dépenses</button>' : ''}
      </div>
    </details>
    ${e.base ? '' : `<button type="button" class="entretien-suppr" data-act="supprimer">Supprimer « ${nom} »</button>`}
  </li>`;
}

/** (Re)dessine la carte, en gardant la saisie en cours et les volets ouverts. */
export function renderEntretiens(veh = state.currentVehiculeNom) {
  const list = document.getElementById('entretienList');
  if (!list) return;
  document.getElementById('entretienVehLabel').textContent = veh || 'aucun véhicule sélectionné';
  document.getElementById('entretienAdd').hidden = !veh;

  const actif = list.contains(document.activeElement) ? document.activeElement : null;
  const garde = actif?.dataset.cle && list.dataset.veh === veh ? { cle: actif.dataset.cle, valeur: actif.value } : null;
  const ouverts = new Set([...list.querySelectorAll('details[open]')].map(d => d.closest('li').dataset.nom));
  const memeVeh = list.dataset.veh === veh;
  list.dataset.veh = veh || '';

  list.innerHTML = veh
    ? computeEntretiens(veh, getAllRecords(), todayISO()).map(_ligne).join('')
    : '<li class="depense-empty">Sélectionnez un véhicule pour suivre son entretien.</li>';

  if (memeVeh) list.querySelectorAll('li[data-nom]').forEach(li => {
    if (ouverts.has(li.dataset.nom)) li.querySelector('details').open = true;
  });
  const champ = garde && [...list.querySelectorAll('[data-cle]')].find(i => i.dataset.cle === garde.cle);
  if (champ) { champ.value = garde.valeur; champ.focus({ preventScroll: true }); }
}

const _aFaire = () => entretiensAFaire(getVehicules(), getAllRecords(), todayISO());

/** Pour la pastille de l'onglet Réglages. */
export const aEntretienAFaire = () => _aFaire().length > 0;

/** Rappels de l'accueil : un bouton par opération proche ou dépassée. */
export function renderRappelsEntretien() {
  const box = document.getElementById('homeEntretien');
  if (!box) return;
  const items = _aFaire();
  box.hidden = !items.length;
  box.innerHTML = items.map(e =>
    `<button type="button" class="home-entretien home-entretien--${e.etat}" data-entretien-veh="${escHtml(e.vehicule)}">
      <span class="hr-main">🔧 ${escHtml(e.nom)} : ${texteReste(e)}</span>
      <span class="hr-sub">${escHtml(e.vehicule)}</span></button>`).join('');
}

/* W128 : résultat de l'interrupteur, dit en clair sous celui-ci. */
const ETATS_NOTIF = {
  ok:     'Activé. Une notification d’essai vient de partir : elle doit arriver dans la minute.',
  coupe:  'Désactivé sur cet appareil.',
  refus:  'Notifications refusées : autorisez-les pour cette app dans les réglages du téléphone.',
  compte: 'Connectez-vous à votre compte Google pour recevoir vos rappels.',
  reseau: 'Activation impossible pour le moment. Vérifiez la connexion et réessayez.',
  script: 'Activé, mais le script Google n’est pas encore à jour : aucun rappel ne partira avant.',
  essai:  'Activé, mais la notification d’essai n’a pas pu partir. Désactivez puis réactivez pour réessayer.',
  ios:    'Sur iPhone, ouvrez l’app depuis l’écran d’accueil (Safari, Partager, Sur l’écran d’accueil).',
  absent: 'Ce navigateur ne gère pas les notifications.',
};

function _initNotifEntretien() {
  const bouton = document.getElementById('entretienNotif');
  const etat = document.getElementById('entretienNotifEtat');
  if (!bouton) return;
  const dire = cle => { etat.textContent = ETATS_NOTIF[cle] || ''; etat.hidden = !cle; };
  bouton.checked = isEntretienEnabled();
  const blocage = isIOSBrowser ? 'ios' : !isSupported() ? 'absent' : getPermission() === 'denied' ? 'refus' : '';
  bouton.disabled = !!blocage;
  dire(blocage);
  bouton.addEventListener('change', async () => {
    bouton.disabled = true;
    const r = await toggleEntretien(bouton.checked);
    bouton.checked = isEntretienEnabled();
    bouton.disabled = false;
    dire(r);
  });
}

/** Câble la carte des Réglages. `apres` est appelé après chaque modification. */
export function initEntretienUI(apres) {
  const list = document.getElementById('entretienList');
  if (!list) return;
  const maj = () => {
    pushParam('conversion_veh');
    // Le focus passe au champ suivant après « change » : on redessine ensuite.
    setTimeout(() => { renderEntretiens(); apres(); }, 0);
  };

  list.addEventListener('change', ev => {
    const cle = ev.target.dataset.champ;
    if (!cle) return;
    modifierOperation(state.currentVehiculeNom, ev.target.closest('li').dataset.nom, { [cle]: ev.target.value });
    maj();
  });

  list.addEventListener('click', ev => {
    const act = ev.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    const veh = state.currentVehiculeNom;
    const li = ev.target.closest('li');
    const nom = li.dataset.nom;
    if (act === 'corriger') {
      const date = li.querySelector('[data-corr="date"]');
      if (!date.value || date.value > todayISO()) { date.focus(); return; }
      corrigerDerniere(veh, nom, date.value, li.querySelector('[data-corr="km"]').value);
      li.querySelector('details').open = false;
    } else if (act === 'annuler') {
      corrigerDerniere(veh, nom, '');
    } else if (act === 'supprimer') {
      if (!window.confirm('Supprimer le suivi « ' + nom + ' » ? Les dépenses ne sont pas touchées.')) return;
      supprimerOperation(veh, nom);
    }
    maj();
  });

  const nouveau = document.getElementById('entretienNom');
  const ajouter = () => {
    if (!ajouterOperation(state.currentVehiculeNom, nouveau.value)) { nouveau.focus(); return; }
    nouveau.value = '';
    maj();
  };
  document.getElementById('entretienAddBtn').addEventListener('click', ajouter);
  nouveau.addEventListener('keydown', ev => { if (ev.key === 'Enter') ajouter(); });

  _initNotifEntretien();
  renderEntretiens();
}
