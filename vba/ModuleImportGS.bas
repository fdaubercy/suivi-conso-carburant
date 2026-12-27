Attribute VB_Name = "ModuleImportGS"
Option Explicit

Private Const SHEET_SUIVI      As String = "Suivi Carburant"

'=========================================================================
'  Bouton "Importer pleins" / activation de l'onglet "Suivi Carburant"
'  Audit 03/10/2026 : l'ancien import CSV (gviz) AJOUTAIT des lignes en
'  VALEURS figees a la fin de Tableau2 (dedup par contenu km|litres|prix).
'  Or Tableau2 est une vue DERIVEE de GS_Pleins (formules INDEX par position) :
'  des que Tableau2 etait en retard (import a +2 s AVANT la sync a +5 s,
'  suppression Excel sans recalage), il recopiait des pleins deja presents
'  -> doublons fantomes (plein 45 = plein 43). Desormais Tableau2 n'est
'  alimente QUE par la sync (sync_id) + SyncTableau2DepuisGS.
'    bSilent = True  : recalage local seul (aucun appel reseau)
'    bSilent = False : synchronisation complete puis recalage
'=========================================================================
Public Sub ImporterNouveauxPleins(Optional bSilent As Boolean = False)
    On Error Resume Next
    If Not bSilent Then modSyncGS.SyncManuel
    If modFeatures.Tableau2ARecaler() Then modFeatures.SyncTableau2DepuisGS
    On Error GoTo 0
End Sub

Public Sub ImporterNouveauxPleinsAuto()
    Call ImporterNouveauxPleins(True)
End Sub

'=========================================================================
'  Protection de "Suivi Carburant" autour des operations de TABLEAU
'  La feuille est protegee (UserInterfaceOnly:=True) a chaque ouverture
'  (ThisWorkbook). Or UserInterfaceOnly N'AUTORISE PAS les operations
'  structurelles de ListObject (ListRows.Add/Delete) -> erreur 1004
'  "les fonctionnalites du tableau ne sont pas disponibles...". Il faut
'  donc Deverrouiller AVANT puis Reverrouiller APRES ces operations.
'  Reutilise par modFeatures.SyncTableau2DepuisGS. Tolerant (On Error).
'=========================================================================
Public Sub DeverrouillerSuivi()
    On Error Resume Next
    ThisWorkbook.Worksheets(SHEET_SUIVI).Unprotect Password:=""
    On Error GoTo 0
End Sub

Public Sub VerrouillerSuivi()
    On Error Resume Next
    ThisWorkbook.Worksheets(SHEET_SUIVI).Protect _
        Password:="", _
        UserInterfaceOnly:=True, _
        DrawingObjects:=False, Contents:=True, Scenarios:=False, _
        AllowFormattingColumns:=True
    On Error GoTo 0
End Sub

'=========================================================================
'  Nettoyage des doublons -> delegue au controle d'integrite (modIntegrite)
'=========================================================================
Public Sub NettoyerDoublons()
    ' Audit 03/10/2026 : ne supprime plus de lignes au milieu de Tableau2 (vue
    ' positionnelle de GS_Pleins -> une suppression decale tous les pleins).
    ' Les doublons sont detectes et corriges par le controle d'integrite.
    modIntegrite.ControleIntegrite
End Sub

'=========================================================================
'  Diagnostic : compare le Google Sheet et la table GS_Pleins.
'  W105 : ne telecharge plus le CSV du Sheet partage par lien ; la lecture
'  passe par le script Google, avec la cle SYNC_SECRET (modSyncDiag).
'  Resume dans la barre d'etat, detail dans la fenetre Execution (Ctrl+G).
'=========================================================================
Public Sub DiagnosticImport()
    modSyncDiag.SyncDiagnose
End Sub

'=========================================================================
'  Helpers
'=========================================================================
Public Sub SetStatus(msg As String)
    Application.StatusBar = msg
    DoEvents
End Sub

Public Sub ResetStatus()
    Application.StatusBar = False
End Sub

Public Function ParseGoogleDate(s As String) As Date
    Dim parts() As String
    Dim a As Long, b As Long, c As Long
    s = Trim(s)
    If Len(s) = 0 Then ParseGoogleDate = DateSerial(1900, 1, 1): Exit Function
    ' Cas numérique (serial date Excel)
    If IsNumeric(s) Then
        On Error Resume Next
        ParseGoogleDate = CDate(CDbl(s))
        If Err.Number <> 0 Then Err.Clear: ParseGoogleDate = DateSerial(1900, 1, 1)
        On Error GoTo 0
        Exit Function
    End If
    ' Retirer la partie heure : "2026-05-24T00:00:00" (ISO) ou "5/22/2026 2:00:00" (gviz US)
    Dim tPos As Integer: tPos = InStr(s, "T")
    If tPos > 0 Then s = Left(s, tPos - 1)
    Dim spPos As Integer: spPos = InStr(s, " ")
    If spPos > 0 Then s = Left(s, spPos - 1)
    On Error Resume Next
    If InStr(s, "-") > 0 Then
        parts = Split(s, "-")
        If UBound(parts) >= 2 Then
            ParseGoogleDate = DateSerial(CInt(parts(0)), CInt(parts(1)), CInt(parts(2)))
        End If
    ElseIf InStr(s, "/") > 0 Then
        parts = Split(s, "/")
        If UBound(parts) >= 2 Then
            a = CLng(parts(0)): b = CLng(parts(1)): c = CLng(parts(2))
            If c < 100 Then c = c + 2000
            If a > 12 Then
                ' jour en premier (J/M/A)
                ParseGoogleDate = DateSerial(c, b, a)
            Else
                ' format US M/J/A renvoyé par gviz : mois en premier
                ParseGoogleDate = DateSerial(c, a, b)
            End If
        End If
    Else
        ParseGoogleDate = CDate(s)
    End If
    If Err.Number <> 0 Then Err.Clear: ParseGoogleDate = DateSerial(1900, 1, 1)
    On Error GoTo 0
End Function
