# Historique du module VBA `modSyncGS`

Ancien en-tête de `vba/modSyncGS.bas`, déplacé ici sans changement (X62). Les versions suivantes sont décrites dans `CHANGELOG.md`.

```text
  v2.10.0.0 (S3 / S4 / S5)  [necessite Code.gs v3.8.0.0 + redeploiement]
    [S3] Suppression bidirectionnelle :
         - GS soft-delete (col R "Supprime" = horodatage tombstone).
         - handleExport renvoie un tableau "deleted":[sync_id,...] :
           le sync efface localement les lignes supprimees cote web/GS.
         - SupprimerPleinExcel : supprime le plein selectionne dans
           GS_Pleins, propage la suppression a GS (action=bulkDelete),
           puis retire la ligne locale.
    [S4] ForceResync : vide la table GS_Pleins et re-importe TOUT depuis
         GS (reset en cas de desalignement). Confirmation requise.
    [S5] Resolution de conflit par horodatage : si un meme sync_id est
         modifie des 2 cotes, on garde le plus recent (col Q Excel
         "Modifie_local" vs champ GS "Modifie_le") au lieu d'un
         Excel-wins systematique. modifiedAt est envoye dans le
         bulkUpdate pour que GAS arbitre aussi cote serveur.

  v2.9.2.0
    [X22] Garde-fou : la recreation auto des graphiques ne se declenche
          que si l'onglet "Graphiques" existe deja (GraphSheetExists).

  v2.9.1.0
    [F6] Recreation auto des graphiques (modGraphiques.CreerGraphiquesWeb
         en mode silencieux) en fin de SyncCore si donnees changees.

  v2.9.0.0
    [F1] Auto sync_id a la saisie   (dans GS_Pleins_snippet.bas)
    [F2] Col P = last_modified       marquage dirty pour sync bidir.
    [F3] Validation km               (dans GS_Pleins_snippet.bas)
    [F4] Detection doublons          (dans GS_Pleins_snippet.bas)
    [F5] Sync bidir. modifications   Excel->GS : bulkUpdate si col P set
                                     GS->Excel : MAJ locale si non dirty

  NOTE GAS : pour que [F5] propage les modifs Excel->GS,
  ajouter dans le Apps Script un handler action=bulkUpdate
  (upsert par sync_id). Exemple minimal :
    case 'bulkUpdate':
      var rows = data.rows;
      rows.forEach(function(row) {
        var sid = row.sync_id;
        // trouver la ligne par sync_id, mettre a jour les champs
      });
      return ContentService.createTextOutput(
        JSON.stringify({status:'ok',updated:rows.length}))
        .setMimeType(ContentService.MimeType.JSON);
```
