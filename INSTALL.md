# 🛠️ Installation & mise à jour — Suivi E85

Récapitulatif pour (ré)installer les modules VBA Excel et le rapport mensuel Google Apps Script.
Version de référence : **v4.14.0.0**.

> 💡 Astuce : après import, lance la macro **`VerifierInstallation`** (Alt+F8) — elle contrôle feuilles + tableaux requis et affiche le bilan dans la barre d'état + la fenêtre Exécution (Ctrl+G).

---

## 0. 🚀 GO ! — Installation en un clic

Une fois les modules importés et les snippets collés (détails §1), **tout se monte d'une seule macro** :

1. **Alt + F11** → importer tous les `vba/*.bas` (clic droit sur l'ancien module → **Supprimer**, puis **Fichier → Importer un fichier**).
2. Coller les snippets de feuille : `ThisWorkbook_snippet.bas` → **ThisWorkbook**, `Reglages_snippet.bas` → feuille **Reglages**, `Carte_snippet.bas` → feuille **Carte**, `GS_Pleins_snippet.bas` → feuille **GS_Pleins**.
3. **Debug → Compiler VBAProject** (détecte d'un coup les erreurs de tous les modules).
4. **Alt + F8 → `Installer`** → exécuter. Résumé en barre d'état + **détail dans Exécution (Ctrl+G)**.

`Installer` enchaîne, **de façon tolérante** (une étape en échec n'interrompt pas les suivantes) :

| Étape | Macro | Effet |
|---|---|---|
| 1 | `InstallerDashboard` | Feuilles miroir : Reglages + Historique + Carte + **Stats (Tableau de bord)** + Accueil. La feuille **Stats** est montée via `modGraphiques.CreerGraphiquesWeb`. |
| 2 | `RafraichirFeatures` | MFC « Prix €/L » + onglet « Suivi (auto) » + synchro `Tableau2` |
| 3 | `VerifierInstallation` | Contrôle final : feuilles + tableaux requis |

> 💡 `InstallerDashboard` peut aussi se lancer **seul** pour ne (re)monter que les feuilles miroir du dashboard (dont la feuille **Stats**). Prérequis : `modReglages`, `modHistorique`, `modCarte`, `modGraphiques` importés.

---

## 1. Excel — modules VBA (`Suivi Conso Carburants.xlsm`)

Ouvre l'éditeur VBA : **Alt + F11**.

### 1.1 Prérequis (une seule fois)
- **Fichier → Options → Centre de gestion de la confidentialité → Paramètres… → Paramètres des macros**
  → cocher ☑️ **« Accès approuvé au modèle objet du projet VBA »** (requis pour générer `frmPleinE85` par code).

### 1.2 Modules standards à (ré)importer
Pour chacun : clic droit sur l'ancien module → **Supprimer** (sans exporter) → **Fichier → Importer un fichier** → choisir le `.bas`.

| Fichier | Rôle |
|---|---|
| `vba/ModuleImportGS.bas` | Import GS → Excel **+ helper public `SetStatus`/`ResetStatus`** (les autres modules en dépendent — importer en premier) |
| `vba/modSyncGS.bas` | Synchronisation bidirectionnelle Excel ↔ Google Sheets |
| `vba/modDashboard.bas` | Tableau de bord (KPIs + graphiques) |
| `vba/modFeatures.bas` | MFC « Prix €/L », onglet « Suivi (auto) », **vue Tableau2**, `VerifierInstallation` |
| `vba/modSaisie.bas` | Moteur de saisie (`EnregistrerPlein`…) + `frmPleinE85` |
| `vba/Affichage.bas` | Mode plein écran « kiosk » (`ActiverPleinEcran`/`DesactiverPleinEcran`/`BasculerPleinEcran`) — appelé par `ThisWorkbook` + Ctrl+F11 |

### 1.3 Module de feuille
- `vba/GS_Pleins_snippet.bas` : **ne pas importer comme module standard** → ouvrir l'objet feuille **`GS_Pleins`** dans l'explorateur de projet et **coller** le contenu dans sa fenêtre de code.
- `vba/ThisWorkbook_snippet.bas` : coller dans **`ThisWorkbook`** (lance la sync à l'ouverture).

### 1.4 Formulaire personnalisé `frmNouveauPlein`
Tu modifies ce form **à la main** (mise en page custom) → **ne pas réimporter le `.frm`** par-dessus.
- Ajouter dans le designer une **ComboBox nommée `cmbVehicule`** (+ un label « Véhicule : »).
- Coller les 2 procédures à jour (`UserForm_Initialize` et `btnEnregistrer_Click`) — voir `vba/frmNouveauPlein.frm` du repo comme référence.

### 1.5 Activer / rafraîchir
Alt + F8 puis exécuter :

| Macro | Effet |
|---|---|
| `Installer` | **GO !** Installation complète en un clic (dashboard + analyse + graphiques + vérification), tolérante, bilan Ctrl+G |
| `InstallerDashboard` | Monte toutes les feuilles miroir : Reglages + Historique + Carte + **Stats** + Accueil |
| `VerifierInstallation` | Contrôle que tout est en place |
| `ListerProceduresDupliquees` | Diagnostic : liste les procédures publiques définies en double (cause de « Nom ambigu détecté ») — module `modOutils.bas` |
| `PousserParametresExcel` | Pousse de force B5/B2/B3/**J7** (kit/budget/CO₂/**surconso**) vers l'onglet `Parametres` du Sheet (rapport GAS + app) — module `modSyncParametres.bas` |
| `PoserBoutonsPleinEcran` | Pose le bouton « ↖ Quitter le plein écran » sur les onglets du dashboard — module `Affichage.bas` (raccourci équivalent : Ctrl+F11) |
| `RafraichirPrixHistory` | Rafraîchit (synchrone) la Power Query `PrixHistory` depuis le Sheet — module `modSyncGS.bas` |
| `RafraichirFeatures` | MFC « Prix €/L » + onglet « Suivi (auto) » + synchro `Tableau2` |
| `SyncTableau2DepuisGS` | (Re)remplit les colonnes brutes de `Tableau2` depuis `GS_Pleins` (calculs préservés) |
| `NouveauPlein` | Affiche le formulaire `frmPleinE85` |
| `AjouterBoutonSaisie` | Pose un bouton « + Nouveau plein » sur `GS_Pleins` |

### 1.6 Feuilles / tableaux attendus
| Élément | Utilisé par |
|---|---|
| Feuille `GS_Pleins` + son tableau | Source unique des pleins (↔ Google Sheets) |
| Feuille `Suivi Carburant` + `Tableau2` | Vue dérivée + calculs (conso, coûts, économie E85) |
| Feuille `Notes` + `tbl_stationEssence` | Liste des stations (`frmNouveauPlein`) |
| Feuille `Vehicules` (col A) | *Optionnelle* — curer la liste des véhicules |
| Feuille `Suivi (auto)` | Générée par `CreerSuiviAuto` |

---

## 2. Architecture des données (qui alimente quoi)

```
        frmNouveauPlein / frmPleinE85
                    │  EnregistrerPlein
                    ▼
            ┌──────────────┐   sync bidirectionnelle   ┌──────────────┐
            │  GS_Pleins   │ ◄───────────────────────► │ Google Sheets│
            │ (source)     │                           │  / app web   │
            └──────┬───────┘                           └──────────────┘
                   │ vues dérivées (formules INDEX, lecture seule)
         ┌─────────┴───────────┐
         ▼                     ▼
   Onglet « Suivi (auto) »   Tableau2 (Suivi Carburant)
   (toutes colonnes)         colonnes brutes ← GS_Pleins
                             colonnes de calcul = formules conservées
```

`GS_Pleins` est la **source unique de vérité**. `Tableau2` ne se saisit plus à la main : ses colonnes
brutes (Date, Type, Km, Litres, Prix, Station) sont tirées de `GS_Pleins` par formules ; ses colonnes
de calcul (Nb. km, Coût, Conso, Économie…) sont **inchangées**.

---

## 3. Google Apps Script — rapport mensuel

1. Google Sheet → **Extensions → Apps Script**.
2. Créer un fichier `RapportMensuel` et y coller `Google Drive/…/Google Apps Script/RapportMensuel.gs`.
3. **⚙️ Paramètres du projet → afficher `appsscript.json`** → compléter `oauthScopes` :
   ```json
   "oauthScopes": [
     "https://www.googleapis.com/auth/spreadsheets",
     "https://www.googleapis.com/auth/script.external_request",
     "https://www.googleapis.com/auth/script.scriptapp",
     "https://www.googleapis.com/auth/script.send_mail",
     "https://www.googleapis.com/auth/userinfo.email"
   ]
   ```
4. Exécuter **`installerTriggerRapportMensuel`** une fois → autoriser l'accès (écran « non vérifiée » → *Paramètres avancés → Accéder à…*).
5. Tester avec **`testRapportMensuel`** → réception immédiate du bilan du mois précédent.

| Fonction | Usage |
|---|---|
| `installerTriggerRapportMensuel` | Crée le déclencheur (1er du mois, ~8 h) |
| `testRapportMensuel` | Envoie le rapport tout de suite |
| `supprimerTriggerRapportMensuel` | Désactive le rapport |

### Bilan annuel « Wrapped » (`WrappedAnnuel.gs`)

1. Créer un fichier **`WrappedAnnuel`** dans le **même** projet Apps Script et y coller `Google Apps Script/WrappedAnnuel.gs` (il réutilise les fonctions globales de `Code.gs` et `RapportMensuel.gs` — à coller en premier).
2. Exécuter **`installerTriggerWrappedAnnuel`** une fois.
3. Tester avec **`testWrappedAnnuel`** → bilan de l'**année la plus récente** reçu immédiatement.

| Fonction | Usage |
|---|---|
| `installerTriggerWrappedAnnuel` | Crée le déclencheur (1er du mois ~8 h ; **n'envoie qu'en janvier**, bilan de l'année écoulée) |
| `testWrappedAnnuel` | Envoie le bilan de l'année la plus récente tout de suite |
| `supprimerTriggerWrappedAnnuel` | Désactive le bilan annuel |

### 🤖 Déploiement automatisé du code GAS (`gas-deploy.mjs`)

Pousser les `.gs`/`.html` locaux + créer une version + **mettre à jour le déploiement (même URL `/exec`)** sans copier-coller dans l'éditeur :

```bash
node gas-deploy.mjs --check            # vérifie l'auth OAuth + l'accès au projet
node gas-deploy.mjs --diff             # compare local ↔ en ligne (rien n'est écrit)
node gas-deploy.mjs "ma description"   # push + version + redéploiement
# (alias : npm run gas:deploy -- "ma description")
```

- **Première fois** : copier **`.claude/gas-config.example.json`** → **`.claude/gas-config.json`** (gitignoré) puis renseigner `scriptId`/`sheetId`/`deployId` + les **identifiants OAuth** (`client_id`/`client_secret`/`refresh_token`). Génération : champ `oauth._howto` du modèle (client OAuth « Web » + redirect OAuth Playground, **écran de consentement publié** pour un refresh_token durable, scopes incluant `script.deployments`).
- **Durée de la connexion** : le script demande un nouvel accès d'une heure à chaque lancement, sans intervention. Le `refresh_token` n'a pas de date de fin si l'application est « En production » ([écran Audience](https://console.cloud.google.com/auth/audience)) ; en mode Test, il expire au bout de 7 jours. Il cesse aussi de marcher après 6 mois sans déploiement ou si l'accès est retiré du compte Google.
- **Pas de compte de service** : l'API Apps Script ne les accepte pas ([documentation Google](https://developers.google.com/apps-script/api/concepts)).
- **Fusion sans suppression** : les fichiers en ligne absents du repo (ex. manifeste `appsscript`) sont conservés. Lance toujours `--diff` avant un push si tu as un doute (le push écrase l'en ligne avec le local).

---

## 4. Vérification finale

- [ ] `VerifierInstallation` → « Tout est en place »
- [ ] `RafraichirFeatures` → colonne Prix colorée (vert/rouge) + onglet « Suivi (auto) » + `Tableau2` à jour
- [ ] Saisie via `frmNouveauPlein` → nouvelle ligne dans `GS_Pleins` (Horodatage + sync_id + véhicule), et `Tableau2` se met à jour automatiquement
- [ ] `testRapportMensuel` (GAS) → mail reçu
- [ ] `testWrappedAnnuel` (GAS) → bilan annuel reçu
