Attribute VB_Name = "modConso"
' ============================================================
'  modConso - LE calcul de consommation, cote Excel (W111)
' ============================================================
'  Meme regle que js/conso.js (app) et Conso.gs (script Google) :
'    - seul un plein COMPLET ferme une mesure ; elle court depuis le plein
'      complet precedent du meme vehicule ;
'    - litres = tous les litres ajoutes depuis, pleins partiels compris ;
'    - un plein sans kilometrage compte comme un partiel ;
'    - carburant mesure = celui qui vient d'etre BRULE (plein d'ouverture et
'      partiels), pas celui qu'on ajoute ; plusieurs carburants -> "MIXTE" ;
'    - moyenne = somme des litres / somme des km ;
'    - une conso hors de [1 ; 60] L/100 est ecartee.
'  Toute evolution se fait dans les deux fichiers ; les cas de reference sont
'  tests/fixtures/conso-cas.json (repris dans modTests.Test_Mesures).
'
'  Fonctions de feuille (colonnes de GS_Pleins en arguments, donc recalculees
'  par Excel des qu'un plein change) :
'    CONSO_PLEIN, COUT_KM_PLEIN, CONSO_MOYENNE
' ============================================================
Option Explicit

Public Const COL_PARTIEL_NOM As String = "Plein partiel"

' Arguments communs des fonctions de feuille (colonnes de GS_Pleins).
Public Const ARGS_GS As String = "GS_Pleins[Vehicule],GS_Pleins[Date],GS_Pleins[Type]," & _
    "GS_Pleins[Km],GS_Pleins[Litres],GS_Pleins[Plein partiel],GS_Pleins[PrixL]"

' Colonnes du tableau renvoye par MesuresConso (une ligne par plein).
Public Const MC_LITRES As Long = 1
Public Const MC_KM     As Long = 2
Public Const MC_CONSO  As Long = 3     ' 0 = ce plein ne ferme aucune mesure
Public Const MC_CARB   As Long = 4     ' carburant brule : E85, SP98... ou MIXTE
Public Const MC_COUT   As Long = 5

Private Const CONSO_L100_MIN As Double = 1
Private Const CONSO_L100_MAX As Double = 60
Private Const WS_GS As String = "GS_Pleins"

' ---------- regle de calcul ----------

' Arguments : colonnes (Range ou tableau n x 1) de meme hauteur.
Public Function MesuresConso(vVeh As Variant, vDate As Variant, vType As Variant, _
                             vKm As Variant, vLit As Variant, vPart As Variant, _
                             vPrix As Variant) As Variant
    Dim aVeh As Variant, aDat As Variant, aTyp As Variant, aKm As Variant
    Dim aLit As Variant, aPar As Variant, aPri As Variant
    aVeh = EnColonne(vVeh): aDat = EnColonne(vDate): aTyp = EnColonne(vType)
    aKm = EnColonne(vKm): aLit = EnColonne(vLit): aPar = EnColonne(vPart)
    aPri = EnColonne(vPrix)

    Dim n As Long: n = UBound(aVeh, 1)
    Dim res() As Variant: ReDim res(1 To n, 1 To 5)
    Dim ordre() As Long: ReDim ordre(1 To n)
    Dim jour() As Double: ReDim jour(1 To n)
    Dim i As Long, j As Long, x As Long
    For i = 1 To n
        res(i, MC_CONSO) = 0
        jour(i) = DateNum(aDat(i, 1))
    Next i

    ' Tri par vehicule, date, km (insertion : les pleins sont deja presque tries)
    For i = 1 To n
        x = i: j = i - 1
        Do While j >= 1
            If Not EstAvant(x, ordre(j), aVeh, jour, aKm) Then Exit Do
            ordre(j + 1) = ordre(j): j = j - 1
        Loop
        ordre(j + 1) = x
    Next i

    Dim veh As String, vehPrec As String
    Dim kmDepart As Double, litres As Double, cout As Double, brule As String
    Dim km As Double, li As Double, d As Double, conso As Double
    For i = 1 To n
        x = ordre(i)
        veh = Trim$(CStr(aVeh(x, 1)))
        If i = 1 Or veh <> vehPrec Then
            kmDepart = 0: litres = 0: cout = 0: brule = ""
            vehPrec = veh
        End If
        km = Nombre(aKm(x, 1)): li = Nombre(aLit(x, 1))
        litres = litres + li
        cout = cout + li * Nombre(aPri(x, 1))
        If EstPartiel(aPar(x, 1)) Or km <= 0 Then
            If li > 0 Then brule = AjouterCarburant(brule, CarburantCle(CStr(aTyp(x, 1))))
        Else
            d = km - kmDepart
            If kmDepart > 0 And d > 0 And li > 0 Then
                conso = litres / d * 100
                If conso >= CONSO_L100_MIN And conso <= CONSO_L100_MAX Then
                    res(x, MC_LITRES) = litres
                    res(x, MC_KM) = d
                    res(x, MC_CONSO) = conso
                    res(x, MC_CARB) = brule
                    res(x, MC_COUT) = cout
                End If
            End If
            kmDepart = km: litres = 0: cout = 0
            brule = CarburantCle(CStr(aTyp(x, 1)))
        End If
    Next i
    MesuresConso = res
End Function

' Valeur de la colonne "Plein partiel" (vide = plein complet).
Public Function EstPartiel(ByVal v As Variant) As Boolean
    If IsError(v) Or IsNull(v) Then Exit Function
    If VarType(v) = vbBoolean Then EstPartiel = v: Exit Function
    Select Case LCase$(Trim$(CStr(v)))
        Case "oui", "true", "vrai", "1", "x": EstPartiel = True
    End Select
End Function

' Libelle de carburant -> cle (memes cles que js/conso.js).
Public Function CarburantCle(ByVal t As String) As String
    Dim u As String: u = UCase$(t)
    If InStr(u, "E85") > 0 Or InStr(u, "ETHANOL") > 0 Then
        CarburantCle = "E85"
    ElseIf InStr(u, "GAZOLE") > 0 Or InStr(u, "DIESEL") > 0 Or InStr(u, "GASOIL") > 0 Then
        CarburantCle = "GAZOLE"
    ElseIf InStr(u, "98") > 0 Then
        CarburantCle = "SP98"
    ElseIf InStr(u, "E10") > 0 Then
        CarburantCle = "E10"
    ElseIf InStr(u, "95") > 0 Then
        CarburantCle = "SP95"
    ElseIf InStr(u, "GPL") > 0 Then
        CarburantCle = "GPLC"
    Else
        CarburantCle = "AUTRE"
    End If
End Function

' ---------- acces a GS_Pleins ----------

' Mesures de toute la table GS_Pleins : ligne i du resultat = ligne i de la table.
' Empty si la table est absente, vide ou incomplete.
Public Function MesuresGS() As Variant
    On Error GoTo fin
    Dim lo As ListObject: Set lo = ThisWorkbook.Worksheets(WS_GS).ListObjects(1)
    If lo.DataBodyRange Is Nothing Then Exit Function
    Dim part As Variant
    If ColPartiel(lo) > 0 Then
        part = EnColonne(lo.ListColumns(ColPartiel(lo)).DataBodyRange)
    Else
        ReDim part(1 To lo.ListRows.count, 1 To 1)
    End If
    MesuresGS = MesuresConso(lo.ListColumns("Vehicule").DataBodyRange, _
        lo.ListColumns("Date").DataBodyRange, lo.ListColumns("Type").DataBodyRange, _
        lo.ListColumns("Km").DataBodyRange, lo.ListColumns("Litres").DataBodyRange, _
        part, lo.ListColumns("PrixL").DataBodyRange)
fin:
End Function

' Position de la colonne "Plein partiel" dans la table (0 si absente).
Public Function ColPartiel(lo As ListObject) As Long
    On Error Resume Next
    ColPartiel = lo.ListColumns(COL_PARTIEL_NOM).Index
    On Error GoTo 0
End Function

' Cree la colonne "Plein partiel" en fin de table si elle manque (idempotent).
Public Sub EnsureColonnePartiel()
    Dim lo As ListObject: Set lo = ThisWorkbook.Worksheets(WS_GS).ListObjects(1)
    If ColPartiel(lo) > 0 Then Exit Sub
    Dim ev As Boolean: ev = Application.EnableEvents
    Application.EnableEvents = False
    On Error GoTo fin
    Dim lc As ListColumn: Set lc = lo.ListColumns.Add
    lc.Name = COL_PARTIEL_NOM
    If Not lc.DataBodyRange Is Nothing Then
        With lc.DataBodyRange
            .NumberFormat = "General"
            .HorizontalAlignment = xlCenter
            .Validation.Delete
            .Validation.Add Type:=xlValidateList, AlertStyle:=xlValidAlertStop, Formula1:="Oui"
            .Validation.IgnoreBlank = True
        End With
    End If
fin:
    Application.EnableEvents = ev
    If Err.Number <> 0 Then Err.Raise Err.Number, "EnsureColonnePartiel", Err.Description
End Sub

' ---------- fonctions de feuille ----------

' Conso (L/100 km) mesuree au plein n de la table ; "" s'il ne ferme aucune mesure.
Public Function CONSO_PLEIN(ByVal n As Long, veh As Variant, dat As Variant, typ As Variant, _
                            km As Variant, lit As Variant, part As Variant, prix As Variant) As Variant
    Dim m As Variant: m = MesuresConso(veh, dat, typ, km, lit, part, prix)
    CONSO_PLEIN = ""
    If n < 1 Or n > UBound(m, 1) Then Exit Function
    If m(n, MC_CONSO) > 0 Then CONSO_PLEIN = m(n, MC_CONSO)
End Function

' Cout (centimes par km) de la mesure fermee par le plein n ; "" sinon.
Public Function COUT_KM_PLEIN(ByVal n As Long, veh As Variant, dat As Variant, typ As Variant, _
                              km As Variant, lit As Variant, part As Variant, prix As Variant) As Variant
    Dim m As Variant: m = MesuresConso(veh, dat, typ, km, lit, part, prix)
    COUT_KM_PLEIN = ""
    If n < 1 Or n > UBound(m, 1) Then Exit Function
    If m(n, MC_CONSO) > 0 Then COUT_KM_PLEIN = m(n, MC_COUT) / m(n, MC_KM) * 100
End Function

' Conso moyenne (L/100 km) d'un carburant pour un vehicule ("(tous)" ou liste
' "A, B" acceptes) ; "" si elle n'est pas mesurable.
Public Function CONSO_MOYENNE(ByVal carburant As String, ByVal vehicule As String, _
                              veh As Variant, dat As Variant, typ As Variant, km As Variant, _
                              lit As Variant, part As Variant, prix As Variant) As Variant
    Dim m As Variant: m = MesuresConso(veh, dat, typ, km, lit, part, prix)
    Dim aVeh As Variant: aVeh = EnColonne(veh)
    Dim i As Long, sL As Double, sK As Double
    For i = 1 To UBound(m, 1)
        If m(i, MC_CONSO) > 0 Then
            If m(i, MC_CARB) = carburant And DansListe(CStr(aVeh(i, 1)), vehicule) Then
                sL = sL + m(i, MC_LITRES): sK = sK + m(i, MC_KM)
            End If
        End If
    Next i
    If sK > 0 Then CONSO_MOYENNE = sL / sK * 100 Else CONSO_MOYENNE = ""
End Function

' ---------- utilitaires ----------

Private Function DansListe(ByVal v As String, ByVal liste As String) As Boolean
    If Len(liste) = 0 Or liste = "(tous)" Then DansListe = True: Exit Function
    Dim p() As String: p = Split(liste, ",")
    Dim i As Long
    For i = 0 To UBound(p)
        If StrComp(Trim$(p(i)), Trim$(v), vbTextCompare) = 0 Then DansListe = True: Exit Function
    Next i
End Function

Private Function AjouterCarburant(ByVal actuel As String, ByVal cle As String) As String
    If actuel = "" Or actuel = cle Then AjouterCarburant = cle Else AjouterCarburant = "MIXTE"
End Function

Private Function EstAvant(ByVal a As Long, ByVal b As Long, aVeh As Variant, _
                          jour() As Double, aKm As Variant) As Boolean
    Dim c As Long
    c = StrComp(Trim$(CStr(aVeh(a, 1))), Trim$(CStr(aVeh(b, 1))), vbBinaryCompare)
    If c <> 0 Then EstAvant = (c < 0): Exit Function
    If jour(a) <> jour(b) Then EstAvant = (jour(a) < jour(b)): Exit Function
    EstAvant = (Nombre(aKm(a, 1)) < Nombre(aKm(b, 1)))
End Function

Private Function Nombre(ByVal v As Variant) As Double
    If IsError(v) Then Exit Function
    If IsNumeric(v) Then Nombre = CDbl(v)
End Function

Private Function DateNum(ByVal v As Variant) As Double
    If IsError(v) Then Exit Function
    If IsDate(v) Then DateNum = CDbl(CDate(v)) Else DateNum = Nombre(v)
End Function

' Range ou tableau -> tableau 2D (1 To n, 1 To 1), meme pour une seule cellule.
Private Function EnColonne(ByVal v As Variant) As Variant
    Dim t As Variant
    If IsObject(v) Then t = v.Value Else t = v
    If IsArray(t) Then
        EnColonne = t
    Else
        Dim u(1 To 1, 1 To 1) As Variant
        u(1, 1) = t
        EnColonne = u
    End If
End Function
