/* ═══════════════════════════════════════════════════════════════════════
   reservoirUI.js : W122 · Tuile « Réservoir » de l'accueil
   Calcul : js/reservoir.js.
   ═══════════════════════════════════════════════════════════════════════ */
import { state } from './state.js';
import { getAllRecords } from './historique.js';
import { getFiche } from './fiche.js';
import { computeSurconso } from './statsParams.js';
import { escHtml } from './utils.js';
import { etatReservoir, RESERVE_PART } from './reservoir.js';

const _n = n => Math.round(n).toLocaleString('fr-FR');
const _n1 = n => n.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const _vehOf = r => r['Véhicule'] || r['Vehicule'] || '';
const _date = t => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

/** « environ 80 % d'E85 », ou une fourchette tant que l'historique est trop court. */
export function texteMelange(e) {
  if (!e.melange) return '';
  const p5 = x => Math.round(x * 20) * 5;
  const min = p5(e.e85Min), max = p5(e.e85Max);
  if (max - min > 5) return `entre ${min} et ${max} % d'E85`;
  const part = p5((e.e85Min + e.e85Max) / 2);
  if (part >= 100) return 'presque uniquement de l\'E85';
  if (part <= 0) return 'presque plus d\'E85';
  return `environ ${part} % d'E85`;
}

/** Réponse au compteur saisi : { texte, etat } ('' = rien à dire). */
export function texteCompteur(e, valeur) {
  const km = Number(valeur);
  if (!valeur || !(km > 0)) return { texte: '', etat: '' };
  if (km < e.km) return { texte: `Le dernier plein est à ${_n(e.km)} km : vérifiez le compteur.`, etat: 'warn' };
  const reste = Math.floor((e.limiteKm - km) / 10) * 10;
  if (reste <= 0) return { texte: 'Limite prudente atteinte : faites le plein dès que possible.', etat: 'warn' };
  return { texte: `Encore environ ${_n(reste)} km avant de refaire le plein.`, etat: 'ok' };
}

function _titre(e) {
  if (e.autonomie == null) return 'Autonomie pas encore calculable';
  if (e.autonomie === 0) return 'Faites le plein sans attendre';
  return e.limiteKm != null
    ? `Refaire le plein avant ${_n(e.limiteKm)} km au compteur`
    : `Environ ${_n(e.autonomie)} km après le dernier plein`;
}

function _detail(e, cap) {
  const p = [];
  if (e.autonomie == null) {
    p.push(e.niveauConnu
      ? 'Il faut deux pleins complets avec le kilométrage pour mesurer la consommation.'
      : 'Il faut un plein complet : le niveau après un plein partiel sans kilométrage est inconnu.');
  } else {
    p.push(`Estimation prudente : ${_n(e.autonomie)} km après le plein du ${_date(e.t)}, à ${_n1(e.conso)} L/100 km (consommation volontairement majorée), sans compter les ${_n1(cap * RESERVE_PART)} derniers litres.`);
    if (e.limiteKm == null) p.push('Ce plein n\'a pas de kilométrage valable : la limite au compteur n\'est pas calculable.');
    if (!e.complet) p.push('Après un plein partiel, le niveau est lui-même estimé.');
  }
  if (e.melange) {
    const fourchette = Math.round(e.e85Max * 20) - Math.round(e.e85Min * 20) > 1;
    p.push(`Mélange : ${texteMelange(e)}${fourchette ? '. La fourchette se resserre à chaque plein enregistré' : ''}. C'est la part de carburant pris à la pompe E85, pas le taux d'éthanol.`);
  }
  p.push('Un plein oublié, le froid ou l\'autoroute faussent ce calcul : la jauge et le voyant de réserve passent avant.');
  return p.map(t => `<p>${escHtml(t)}</p>`).join('');
}

/** Véhicule choisi ; à défaut, celui du plein le plus récent. */
function _vehicule(records) {
  if (state.currentVehiculeNom) return state.currentVehiculeNom;
  const quand = r => String(r.Date || r.Horodatage || '');
  const der = records.reduce((m, r) => (!m || quand(r) > quand(m) ? r : m), null);
  return der ? _vehOf(der) : '';
}

let _etat = null;

function _majCompteur() {
  const sortie = document.getElementById('reservoirReste');
  if (!sortie) return;
  const { texte, etat } = texteCompteur(_etat, document.getElementById('reservoirKm').value);
  sortie.textContent = texte;
  sortie.className = 'reservoir-reste ' + etat;
}

/** (Re)dessine la tuile, en gardant le volet ouvert et le compteur saisi. */
export function renderReservoir() {
  const box = document.getElementById('homeReservoir');
  if (!box) return;
  const records = getAllRecords();
  const veh = _vehicule(records);
  const siens = records.filter(r => _vehOf(r) === veh);
  box.hidden = !veh || !siens.length;
  if (box.hidden) { box.innerHTML = ''; _etat = null; return; }

  const cap = getFiche(veh).reservoir;
  if (!cap) {
    _etat = null;
    box.innerHTML = `<button type="button" class="home-reservoir" data-reservoir-veh="${escHtml(veh)}">
      <span class="hr-main">⛽ Autonomie : indiquer la taille du réservoir</span>
      <span class="hr-sub">${escHtml(veh)}</span></button>`;
    return;
  }

  _etat = etatReservoir(siens, veh, cap, computeSurconso(siens));
  box.hidden = !_etat;
  if (!_etat) { box.innerHTML = ''; return; }

  const memeVeh = box.dataset.veh === veh;
  const ouvert = memeVeh && box.querySelector('details')?.open;
  const champ = document.getElementById('reservoirKm');
  const saisi = memeVeh && champ ? champ.value : '';
  const focus = !!champ && champ === document.activeElement;
  box.dataset.veh = veh;

  const sous = [veh, texteMelange(_etat)].filter(Boolean).join(' · ');
  const compteur = _etat.limiteKm == null ? '' : `
      <label class="reservoir-km" for="reservoirKm">Compteur actuel
        <input type="number" id="reservoirKm" class="seuil-input" min="0" step="1" inputmode="numeric"> <span class="seuil-unit">km</span></label>
      <p id="reservoirReste" class="reservoir-reste" role="status"></p>`;
  box.innerHTML = `<details class="home-reservoir"${ouvert ? ' open' : ''}>
    <summary><span class="hr-main">⛽ ${escHtml(_titre(_etat))}</span>
      <span class="hr-sub">${escHtml(sous)}</span></summary>
    <div class="reservoir-detail">${compteur}${_detail(_etat, cap)}</div>
  </details>`;
  const nouveau = document.getElementById('reservoirKm');
  if (!nouveau) return;
  nouveau.value = saisi;
  nouveau.addEventListener('input', _majCompteur);
  _majCompteur();
  if (focus && memeVeh) nouveau.focus({ preventScroll: true });
}
