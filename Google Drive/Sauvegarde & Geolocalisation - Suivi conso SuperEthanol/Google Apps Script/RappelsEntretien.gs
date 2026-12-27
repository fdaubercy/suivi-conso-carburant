// ============================================================
//  SUIVI CONSO CARBURANTS — Rappels d'entretien en notification (W128)
//
//  Le matin, après le relevé des prix, chaque téléphone abonné reçoit les
//  opérations d'entretien devenues proches ou dépassées. Les règles sont celles
//  de l'accueil de l'app : Entretien.gs est généré depuis js/entretienCalcul.js.
//
//  Une opération est annoncée deux fois au plus : quand elle devient proche, puis
//  quand elle est dépassée. Une fois faite, elle est oubliée et pourra resservir.
//
//  Dépend de Code.gs, Depenses.gs, Entretien.gs ; appelé par WebPush.gs.
// ============================================================

// Opérations proches ou dépassées d'un compte → [{ cle, etat, titre, corps }].
function rappelsEntretienCompte_(ss, email, aujourdhui) {
  const params  = readParamsMap_(getOrCreateParamsSheet_(ss), email);
  const reglages = _rappelsJson_(params.conversion_veh);
  const liste    = _rappelsJson_(params.vehicules);
  const actifs   = Array.isArray(liste.actifs) ? liste.actifs : null;
  const vehicules = Object.keys(reglages).filter(function (v) {
    return Array.isArray((reglages[v] || {}).entretiens) && (!actifs || actifs.indexOf(v) >= 0);
  });
  if (!vehicules.length) return [];

  const tz       = depTz_(ss);
  const pleins   = _rappelsPleins_(ss, email, tz);
  const depenses = readDepensesMap_(getOrCreateDepensesSheet_(ss), email, tz);
  const out = [];
  vehicules.forEach(function (veh) {
    const deps = Object.keys(depenses)
      .map(function (id) { return Object.assign({ id: id }, depenses[id]); })
      .filter(function (d) { return !d.supprime && String(d.vehicule || '') === veh; })
      .sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
    entretienEtats(reglages[veh].entretiens, deps, entretienReleves(pleins, veh), aujourdhui).forEach(function (e) {
      if (e.etat !== 'bientot' && e.etat !== 'depasse') return;
      out.push({
        cle:   veh + '|' + entretienCle(e.nom),
        etat:  e.etat,
        titre: '🔧 ' + e.nom + (e.etat === 'depasse' ? ' : à faire' : ' : bientôt'),
        corps: veh + ' : ' + entretienTexteReste(e),
      });
    });
  });
  return out;
}

// Pleins actifs du compte, réduits aux colonnes lues par entretienReleves().
function _rappelsPleins_(ss, email, tz) {
  const sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) return [];
  const data = sheet.getDataRange().getValues();
  const h = (data[0] || []).map(String);
  const iDate = h.indexOf('Date'), iKm = h.indexOf('Km compteur'), iVeh = h.indexOf('Véhicule');
  return data.slice(1)
    .filter(function (r) { return String(r[IDX_DELETED] || '').trim() === '' && _rowBelongsTo_(r[IDX_EMAIL], email); })
    .map(function (r) {
      return { 'Date': depDateIso_(r[iDate], tz), 'Km compteur': r[iKm], 'Véhicule': r[iVeh] };
    });
}

function _rappelsJson_(param) {
  try { return JSON.parse(String((param && param.valeur) || '{}')) || {}; } catch (e) { return {}; }
}

// Rappels à annoncer, connaissant ceux déjà annoncés ({ cle: etat }).
function rappelsNouveaux_(dus, vus) {
  return dus.filter(function (r) {
    return !vus[r.cle] || (vus[r.cle] === 'bientot' && r.etat === 'depasse');
  });
}
