Attribute VB_Name = "modTableauPro"
' ============================================================
'  modTableauPro - Graphiques principaux du Tableau de bord (W125)
' ============================================================
'  Cinq graphiques (economie E85, consommation, prix, depense, CO2) aux courbes
'  lissees, chacun avec sa propre duree ; mode clair ou sombre ; reglages
'  conserves dans des noms masques du classeur (DASH_*).
'
'  Donnees : BuildAggregates (modGraphData) est rejoue SANS filtre Periode dans
'  _DashData. Changer la duree d'un graphique ne relit donc aucun plein : seul
'  son bloc de courbe (colonnes COL_BLOC et suivantes) est recalcule.
'  Lissage : interpolation cubique monotone (Fritsch-Carlson) echantillonnee au
'  jour. La courbe passe par chaque releve et ne depasse jamais les valeurs
'  voisines ; Excel ne sait pas lisser une aire, ce calcul le fait pour lui.
Option Explicit

Private Const WS_SERIES As String = "_DashData"
Private Const COL_BLOC  As Long = 101      ' 1er bloc de courbe
Private Const LARG_BLOC As Long = 20       ' colonnes reservees par graphique
Private Const COL_BRUT  As Long = 210      ' depenses et mesures de conso, plein par plein
Private Const MAX_PTS   As Long = 700      ' points par courbe (au-dela : 1 jour sur n)
Private Const POLICE    As String = "Segoe UI"
Private Const STYLE_SEG As String = "SuiviSombreSegment"
Private Const STYLE_CHR As String = "SuiviSombreChrono"

' ============================================================
'  REGLAGES (noms masques : enregistres avec le classeur)
' ============================================================
Public Function LireReglage(ByVal cle As String, ByVal defaut As String) As String
    LireReglage = defaut
    Dim s As String
    On Error Resume Next
    s = ThisWorkbook.Names("DASH_" & cle).RefersTo
    On Error GoTo 0
    If Len(s) > 3 Then LireReglage = Mid$(s, 3, Len(s) - 3)      ' ="valeur"
End Function

Public Sub EcrireReglage(ByVal cle As String, ByVal valeur As String)
    ThisWorkbook.Names.Add Name:="DASH_" & cle, RefersTo:="=""" & valeur & """", Visible:=False
End Sub

Public Function ModeSombre() As Boolean
    ModeSombre = (LireReglage("MODE", "clair") = "sombre")
End Function

Public Function DetailsOuverts() As Boolean
    DetailsOuverts = (LireReglage("DETAILS", "0") = "1")
End Function

Private Function Lisse() As Boolean
    Lisse = (LireReglage("LISSE", "1") = "1")
End Function

' ============================================================
'  PALETTE
' ============================================================
Public Function Teinte(ByVal nom As String) As Long
    Dim s As Boolean: s = ModeSombre()
    Select Case nom
        Case "page":    Teinte = IIf(s, RGB(15, 26, 42), RGB(238, 242, 246))
        Case "carte":   Teinte = IIf(s, RGB(24, 38, 58), RGB(255, 255, 255))
        Case "encre":   Teinte = IIf(s, RGB(241, 245, 250), RGB(22, 38, 58))
        Case "discret": Teinte = IIf(s, RGB(163, 179, 198), RGB(90, 104, 120))
        Case "grille":  Teinte = IIf(s, RGB(41, 58, 82), RGB(227, 233, 240))
        Case "bord":    Teinte = IIf(s, RGB(52, 71, 95), RGB(213, 222, 232))
        Case "vert":    Teinte = IIf(s, RGB(47, 196, 147), RGB(29, 158, 117))
        Case "bleu":    Teinte = IIf(s, RGB(91, 166, 234), RGB(46, 117, 182))
        Case "ambre":   Teinte = IIf(s, RGB(245, 185, 58), RGB(240, 165, 0))
        Case "rouge":   Teinte = IIf(s, RGB(255, 122, 120), RGB(200, 55, 54))
        Case "ardoise": Teinte = IIf(s, RGB(184, 160, 240), RGB(112, 84, 170))
        Case "actif":   Teinte = IIf(s, RGB(47, 196, 147), RGB(27, 58, 92))
        Case "surActif": Teinte = IIf(s, RGB(8, 20, 15), RGB(255, 255, 255))
    End Select
End Function

' Couleur d'une courbe : suit le carburant, sinon le rang du vehicule.
Private Function TeinteSerie(ByVal nom As String, ByVal rang As Long) As Long
    Select Case UCase$(nom)
        Case "E85":            TeinteSerie = Teinte("vert")
        Case "SP98":           TeinteSerie = Teinte("bleu")
        Case "SP95":           TeinteSerie = Teinte("ambre")
        Case "GAZOLE":         TeinteSerie = Teinte("ardoise")
        Case "E10":            TeinteSerie = Teinte("rouge")
        Case Else
            TeinteSerie = Teinte(CStr(Array("bleu", "vert", "ambre", "ardoise", "rouge")(rang Mod 5)))
    End Select
End Function

' ============================================================
'  CALCULS PURS (testes par modTests.Test_Courbe / Test_Durees)
' ============================================================
' Bornes d'une duree : "1", "3", "6", "12" mois avant la derniere date ; "0" = tout.
Public Sub BornesDuree(ByVal code As String, ByVal dMin As Double, ByVal dMax As Double, _
                       ByRef d1 As Double, ByRef d2 As Double)
    d1 = Int(dMin): d2 = Int(dMax)
    If Val(code) > 0 Then d1 = CDbl(DateAdd("m", -Val(code), CDate(Int(dMax))))
    If d1 < Int(dMin) Then d1 = Int(dMin)
End Sub

' Pentes de l'interpolation cubique monotone (tableaux 1..n, x croissant strict).
Public Sub PentesMonotones(ByRef x() As Double, ByRef y() As Double, ByVal n As Long, ByRef m() As Double)
    ReDim m(1 To n)
    If n < 2 Then Exit Sub
    Dim h() As Double, s() As Double, i As Long
    ReDim h(1 To n): ReDim s(1 To n)
    For i = 1 To n - 1
        h(i) = x(i + 1) - x(i)
        s(i) = (y(i + 1) - y(i)) / h(i)
    Next i
    m(1) = s(1): m(n) = s(n - 1)
    For i = 2 To n - 1
        If s(i - 1) * s(i) > 0 Then
            m(i) = 3 * (h(i - 1) + h(i)) / ((2 * h(i) + h(i - 1)) / s(i - 1) + (h(i) + 2 * h(i - 1)) / s(i))
        End If
    Next i
End Sub

' Valeur de la courbe en xq (x(1) <= xq <= x(n)) ; droite entre deux releves si non lisse.
Public Function EvalCourbe(ByRef x() As Double, ByRef y() As Double, ByRef m() As Double, _
                           ByVal n As Long, ByVal xq As Double, ByVal lissee As Boolean) As Double
    If n = 1 Then EvalCourbe = y(1): Exit Function
    Dim a As Long, b As Long, c As Long
    a = 1: b = n
    Do While b - a > 1
        c = (a + b) \ 2
        If x(c) <= xq Then a = c Else b = c
    Loop
    Dim h As Double, t As Double
    h = x(b) - x(a): t = (xq - x(a)) / h
    If Not lissee Then EvalCourbe = y(a) + t * (y(b) - y(a)): Exit Function
    EvalCourbe = (1 + 2 * t) * (1 - t) ^ 2 * y(a) + t * (1 - t) ^ 2 * h * m(a) _
               + t ^ 2 * (3 - 2 * t) * y(b) + t ^ 2 * (t - 1) * h * m(b)
End Function

' Axe vertical arrondi au pas : la courbe ne touche pas les bords.
Public Sub BornesAxe(ByVal vMin As Double, ByVal vMax As Double, ByVal pas As Double, _
                     ByRef a1 As Double, ByRef a2 As Double)
    a1 = Int(vMin / pas + 0.000001) * pas
    a2 = -Int(-vMax / pas + 0.000001) * pas
    If a2 - vMax < pas * 0.25 Then a2 = a2 + pas
    If a1 < 0 And vMin >= 0 Then a1 = 0
End Sub

' ============================================================
'  SERIES COMPLETES (_DashData)
' ============================================================
Private Function FeuilleSeries() As Worksheet
    Dim ws As Worksheet: Set ws = SheetByName(WS_SERIES)
    If ws Is Nothing Then
        Dim act As Object: Set act = ActiveSheet
        Set ws = ThisWorkbook.Worksheets.Add(After:=ThisWorkbook.Sheets(ThisWorkbook.Sheets.count))
        ws.Name = WS_SERIES
        If Not act Is Nothing Then act.Activate
    End If
    ws.Visible = xlSheetVeryHidden
    Set FeuilleSeries = ws
End Function

' Rejoue les agregats du tableau de bord sans borne de periode.
Public Sub PreparerSeries()
    Dim wsC As Worksheet: Set wsC = SheetByName(WS_CARB)
    Dim wsG As Worksheet: Set wsG = SheetByName(WS_GRAPH)
    If wsC Is Nothing Or wsG Is Nothing Then Exit Sub
    Dim t2 As ListObject, gsT As ListObject
    On Error Resume Next
    Set t2 = wsC.ListObjects(T2_NAME)
    Set gsT = SheetByName(GS_SHEET).ListObjects(1)
    On Error GoTo 0
    If t2 Is Nothing Then Exit Sub

    Dim surconso As Double: surconso = DEFAULT_SURCONSO
    Dim v As Double: v = NumOr0(wsC.Range("J8").Value)
    If v > 0 And v <= 1 Then surconso = v

    Dim p1 As Double, p2 As Double: p1 = mPerDeb: p2 = mPerFin
    mPerDeb = 0: mPerFin = 0
    Dim r(1 To 11) As Long
    On Error GoTo fin
    BuildAggregates t2, gsT, FeuilleSeries(), surconso, ObjectifCo2(wsG), _
                    NumOr0(wsG.Range(CELL_BUDGET).Value), 0, KitCost(wsC), _
                    Trim$(CStr(wsG.Range("B5").Value)), Trim$(CStr(wsG.Range("B6").Value)), _
                    r(1), r(2), r(3), r(4), r(5), r(6), r(7), r(8), r(9), r(10), r(11)
    EcrireReleves t2, gsT, Trim$(CStr(wsG.Range("B5").Value)), Trim$(CStr(wsG.Range("B6").Value))
fin:
    Dim e As Long, msg As String: e = Err.Number: msg = Err.Description
    mPerDeb = p1: mPerFin = p2
    On Error GoTo 0
    If e <> 0 Then Err.Raise e, "modTableauPro.PreparerSeries", msg

    ' _DashData vient d'etre videe : les graphiques deja poses sont a retracer
    Dim cle As Variant
    For Each cle In Cles(): DessinerGraphique wsG, CStr(cle): Next cle
End Sub

' Plein par plein : date + cout (COL_BRUT), puis date + vehicule + litres + km des
' mesures de conso (COL_BRUT + 3), pour les regroupements semaine / mois / annee.
Private Sub EcrireReleves(t2 As ListObject, gsT As ListObject, ByVal veh As String, ByVal carb As String)
    Dim ws As Worksheet: Set ws = FeuilleSeries()
    Dim i As Long, k As Long
    If Not t2.DataBodyRange Is Nothing Then
        Dim a As Variant: a = t2.DataBodyRange.Value
        Dim cD As Long, cT As Long, cV As Long, cC As Long
        cD = LCIdx(t2, "Date"): cT = LCIdx(t2, "Type")
        cV = LCIdx(t2, "V" & ChrW(233) & "hicule")
        cC = LCIdx(t2, "Co" & ChrW(251) & "t Plein (" & ChrW(8364) & ")")
        Dim o() As Variant: ReDim o(1 To UBound(a, 1), 1 To 2)
        For i = 1 To UBound(a, 1)
            If IsDate(a(i, cD)) And NumOr0(a(i, cC)) > 0 Then
                If cV > 0 Then If Not modDashboardKPI.VehInSel(CStr(a(i, cV)), veh) Then GoTo suivant
                If Not modDashboardKPI.FuelInSel(FuelKey(CStr(a(i, cT))), carb) Then GoTo suivant
                k = k + 1: o(k, 1) = Int(CDbl(CDate(a(i, cD)))): o(k, 2) = NumOr0(a(i, cC))
            End If
suivant:
        Next i
        If k > 0 Then ws.Cells(2, COL_BRUT).Resize(k, 2).Value = o
    End If

    If gsT Is Nothing Then Exit Sub
    Dim m As Variant: m = modConso.MesuresGS()
    If Not IsArray(m) Then Exit Sub
    Dim g As Variant: g = gsT.DataBodyRange.Value
    Dim gD As Long, gV As Long: gD = LCIdx(gsT, "Date"): gV = LCIdx(gsT, "Vehicule")
    Dim q() As Variant: ReDim q(1 To UBound(m, 1), 1 To 4)
    k = 0
    For i = 1 To UBound(m, 1)
        If m(i, modConso.MC_CONSO) > 0 And IsDate(g(i, gD)) Then
            k = k + 1
            q(k, 1) = Int(CDbl(CDate(g(i, gD)))): q(k, 2) = Trim$(CStr(g(i, gV)))
            q(k, 3) = m(i, modConso.MC_LITRES): q(k, 4) = m(i, modConso.MC_KM)
        End If
    Next i
    If k > 0 Then ws.Cells(2, COL_BRUT + 3).Resize(k, 4).Value = q
End Sub

Private Function ObjectifCo2(wsG As Worksheet) As Double
    ObjectifCo2 = NumOr0(wsG.Range(CELL_CO2OBJ).Value)
    If ObjectifCo2 <= 0 Then ObjectifCo2 = DEFAULT_CO2_OBJ
End Function

' Premier jour du groupe : "J" plein, "S" semaine (lundi), "M" mois, "A" annee.
Public Function DebutGroupe(ByVal jour As Double, ByVal grp As String) As Double
    Dim d As Date: d = CDate(Int(jour))
    Select Case grp
        Case "S": DebutGroupe = Int(jour) - Weekday(d, vbMonday) + 1
        Case "M": DebutGroupe = CDbl(DateSerial(Year(d), Month(d), 1))
        Case "A": DebutGroupe = CDbl(DateSerial(Year(d), 1, 1))
        Case Else: DebutGroupe = Int(jour)
    End Select
End Function

Private Function GroupeSuivant(ByVal debut As Double, ByVal grp As String) As Double
    Select Case grp
        Case "S": GroupeSuivant = debut + 7
        Case "M": GroupeSuivant = CDbl(DateAdd("m", 1, CDate(debut)))
        Case "A": GroupeSuivant = CDbl(DateAdd("yyyy", 1, CDate(debut)))
        Case Else: GroupeSuivant = debut + 1
    End Select
End Function

' Conso d'un vehicule regroupee : litres / km du groupe, posee au milieu du groupe.
Private Function LireConsoGroupee(ws As Worksheet, ByVal veh As String, ByVal grp As String, _
                                  ByVal dMax As Double, ByRef x() As Double, ByRef y() As Double) As Long
    Dim nL As Long: nL = ws.Cells(ws.Rows.count, COL_BRUT + 3).End(xlUp).Row
    If nL < 2 Then Exit Function
    Dim a As Variant: a = ws.Cells(1, COL_BRUT + 3).Resize(nL, 4).Value
    Dim sL As Object, sK As Object, i As Long, k As Variant, n As Long, j As Long
    Set sL = CreateObject("Scripting.Dictionary"): Set sK = CreateObject("Scripting.Dictionary")
    For i = 2 To nL
        If StrComp(CStr(a(i, 2)), veh, vbTextCompare) = 0 Then
            k = CStr(DebutGroupe(CDbl(a(i, 1)), grp))
            sL(k) = sL(k) + a(i, 3): sK(k) = sK(k) + a(i, 4)
        End If
    Next i
    If sK.count = 0 Then Exit Function
    ReDim x(1 To sK.count): ReDim y(1 To sK.count)
    Dim d As Double
    For Each k In sK.keys
        d = CDbl(k)
        j = n
        Do While j > 0
            If x(j) <= d Then Exit Do
            x(j + 1) = x(j): y(j + 1) = y(j): j = j - 1
        Loop
        x(j + 1) = d: y(j + 1) = sL(k) / sK(k) * 100: n = n + 1
    Next k
    For i = 1 To n
        x(i) = Int((x(i) + Application.Min(GroupeSuivant(x(i), grp) - 1, Application.Max(dMax, x(i)))) / 2)
    Next i
    LireConsoGroupee = n
End Function

' Releves (date, valeur) de deux colonnes : tries, une valeur par jour (la derniere).
Private Function LireReleves(ws As Worksheet, ByVal cX As Long, ByVal cY As Long, _
                             ByRef x() As Double, ByRef y() As Double) As Long
    Dim nL As Long: nL = ws.Cells(ws.Rows.count, cX).End(xlUp).Row
    If nL < 2 Then Exit Function
    ReDim x(1 To nL): ReDim y(1 To nL)
    Dim i As Long, j As Long, n As Long, d As Double, w As Variant, q As Variant
    For i = 2 To nL
        w = ws.Cells(i, cX).Value: q = ws.Cells(i, cY).Value
        If IsDate(w) And IsNumeric(q) And Not IsEmpty(q) Then
            d = Int(CDbl(CDate(w)))
            j = n
            Do While j > 0
                If x(j) <= d Then Exit Do
                j = j - 1
            Loop
            If j > 0 Then
                If x(j) = d Then y(j) = CDbl(q): GoTo suivant
            End If
            Dim k As Long
            For k = n To j + 1 Step -1: x(k + 1) = x(k): y(k + 1) = y(k): Next k
            x(j + 1) = d: y(j + 1) = CDbl(q): n = n + 1
        End If
suivant:
    Next i
    LireReleves = n
End Function

' CO2 : cumul connu en fin de mois, remis a zero chaque 1er janvier.
Private Function LireCo2(ws As Worksheet, ByVal dMax As Double, ByRef x() As Double, ByRef y() As Double) As Long
    Dim a() As Double, b() As Double, n As Long, i As Long, k As Long
    n = LireReleves(ws, 1, 4, a, b)
    If n = 0 Then Exit Function
    ReDim x(1 To 2 * n + 1): ReDim y(1 To 2 * n + 1)
    For i = 1 To n
        Dim nouvelAn As Boolean: nouvelAn = (i = 1)
        If i > 1 Then nouvelAn = (Year(CDate(a(i))) <> Year(CDate(a(i - 1))))
        If nouvelAn Then
            k = k + 1
            x(k) = IIf(i = 1, a(i), CDbl(DateSerial(Year(CDate(a(i))), 1, 1))): y(k) = 0
        End If
        Dim f As Double: f = CDbl(DateSerial(Year(CDate(a(i))), Month(CDate(a(i))) + 1, 0))
        If f > dMax Then f = dMax
        If f <= x(k) Then f = x(k) + 1
        k = k + 1: x(k) = f: y(k) = b(i)
    Next i
    LireCo2 = k
End Function

' ============================================================
'  GRAPHIQUES
' ============================================================
Private Function Cles() As Variant
    Cles = Array("eco", "conso", "prix", "cout", "co2")
End Function

Private Function TitreGraphique(ByVal cle As String) As String
    Dim e As String: e = ChrW(8364)
    Select Case cle
        Case "eco":   TitreGraphique = ChrW(201) & "conomie E85 cumul" & ChrW(233) & "e"
        Case "conso": TitreGraphique = "Consommation, L/100 km"
        Case "prix":  TitreGraphique = "Prix au litre"
        Case "cout":  TitreGraphique = "D" & ChrW(233) & "pense de carburant"
        Case "co2":   TitreGraphique = "CO" & ChrW(8322) & " " & ChrW(233) & "vit" & ChrW(233) & " dans l'ann" & ChrW(233) & "e"
    End Select
End Function

Private Function FormatValeur(ByVal cle As String) As String
    Select Case cle
        Case "conso": FormatValeur = "0.0"
        Case "prix":  FormatValeur = "0.000 " & ChrW(8364)
        Case "co2":   FormatValeur = "#,##0"" kg"""
        Case Else:    FormatValeur = "#,##0 " & ChrW(8364)
    End Select
End Function

Private Function FormatAxe(ByVal cle As String) As String
    Select Case cle
        Case "conso": FormatAxe = "0"
        Case "prix":  FormatAxe = "0.00"
        Case Else:    FormatAxe = "#,##0"
    End Select
End Function

' Etendue des pleins affiches, tous carburants retenus par le filtre (et non le
' premier plein E85) ; repli sur les mois de conso si aucun cout n'est connu.
Private Function EtenduePleins(ws As Worksheet, ByRef dMin As Double, ByRef dMax As Double) As Boolean
    Dim nL As Long: nL = ws.Cells(ws.Rows.count, COL_BRUT).End(xlUp).Row
    If nL >= 2 Then
        dMin = Application.WorksheetFunction.Min(ws.Cells(2, COL_BRUT).Resize(nL - 1, 1))
        dMax = Application.WorksheetFunction.Max(ws.Cells(2, COL_BRUT).Resize(nL - 1, 1))
    Else
        Dim x() As Double, y() As Double, n As Long
        n = LireReleves(ws, 55, 56, x, y)
        If n = 0 Then Exit Function
        dMin = x(1): dMax = x(n)
    End If
    EtenduePleins = True
End Function

' Bornes d'un graphique : sa duree propre, sinon la periode du tableau (B9/B10).
Private Sub BornesGraphique(ByVal cle As String, ByVal dMin As Double, ByVal dMax As Double, _
                            ByRef d1 As Double, ByRef d2 As Double)
    Dim code As String: code = LireReglage("DUREE_" & UCase$(cle), "G")
    If code <> "G" Then BornesDuree code, dMin, dMax, d1, d2: Exit Sub
    d1 = Int(dMin): d2 = Int(dMax)
    Dim wsG As Worksheet: Set wsG = SheetByName(WS_GRAPH)
    If IsDate(wsG.Range(CELL_PERDEB).Value) Then d1 = Int(CDbl(CDate(wsG.Range(CELL_PERDEB).Value)))
    If IsDate(wsG.Range(CELL_PERFIN).Value) Then d2 = Int(CDbl(CDate(wsG.Range(CELL_PERFIN).Value)))
End Sub

' Pose les cinq cartes. Renvoie le bas de la derniere.
Public Function PoserGraphiques(ws As Worksheet, ByVal x As Single, ByVal y As Single, _
                                ByVal w As Single, ByVal gap As Single, ByVal largeurBilan As Single) As Single
    Dim wsd As Worksheet: Set wsd = SheetByName(WS_SERIES)
    If wsd Is Nothing Then PreparerSeries Else If IsEmpty(wsd.Range("A1").Value) Then PreparerSeries
    Dim tiers As Single: tiers = (w - 2 * gap) / 3
    PoserCarte ws, "eco", x, y, w - largeurBilan - gap, 290
    Dim y2 As Single: y2 = y + 290 + gap
    PoserCarte ws, "conso", x, y2, tiers, 214
    PoserCarte ws, "prix", x + tiers + gap, y2, tiers, 214
    PoserCarte ws, "cout", x + 2 * (tiers + gap), y2, tiers, 214
    Dim y3 As Single: y3 = y2 + 214 + gap
    PoserCarte ws, "co2", x, y3, w, 196
    PoserGraphiques = y3 + 196
End Function

Private Sub PoserCarte(ws As Worksheet, ByVal cle As String, ByVal x As Single, ByVal y As Single, _
                       ByVal w As Single, ByVal h As Single)
    Dim c As Shape: Set c = ws.Shapes.AddShape(msoShapeRoundedRectangle, x, y, w, h)
    c.Name = "dash_carte_" & cle
    c.Fill.ForeColor.RGB = Teinte("carte")
    c.Line.Visible = msoFalse
    c.Shadow.Visible = msoFalse
    c.Adjustments(1) = 7 / Application.Min(w, h)
    c.Placement = xlFreeFloating

    Dim codes As Variant, noms As Variant, i As Long, lw As Single: lw = 28
    codes = Array("G", "1", "3", "6", "12", "0")
    noms = Array("Auto", "1 m", "3 m", "6 m", "1 an", "Tout")
    Dim x0 As Single: x0 = x + w - 12 - 6 * lw
    If ARegroupement(cle) Then
        Dim groupes As Variant, nomsG As Variant
        groupes = Array("J", "S", "M", "A")
        nomsG = Array("Plein", "Semaine", "Mois", "Ann" & ChrW(233) & "e")
        For i = 0 To 3
            Pastille ws, "dash_grp_" & cle & "_" & groupes(i), x + 14 + i * 45, y + 32, 44, 17, CStr(nomsG(i)), _
                     (Groupe(cle) = groupes(i)), "ClicGroupe", 7.5
        Next i
    End If
    Texte ws, "dash_titre_" & cle, x + 14, y + 11, w - 6 * lw - 34, 16, TitreGraphique(cle), 10.5, True, Teinte("encre")
    For i = 0 To 5
        Pastille ws, "dash_dur_" & cle & "_" & codes(i), x0 + i * lw, y + 10, lw - 1, 18, CStr(noms(i)), _
                 (LireReglage("DUREE_" & UCase$(cle), "G") = codes(i)), "ClicDuree", 7.5
    Next i
    DessinerGraphique ws, cle
End Sub

Private Function ARegroupement(ByVal cle As String) As Boolean
    ARegroupement = (cle = "conso" Or cle = "cout")
End Function

Private Function Groupe(ByVal cle As String) As String
    Groupe = LireReglage("GROUPE_" & UCase$(cle), IIf(cle = "cout", "M", "J"))
End Function

' (Re)calcule et redessine un graphique dans sa carte.
Private Sub DessinerGraphique(ws As Worksheet, ByVal cle As String)
    Dim c As Shape
    On Error Resume Next
    Set c = ws.Shapes("dash_carte_" & cle)
    ws.ChartObjects("gp_" & cle).Delete
    ws.Shapes("dash_vide_" & cle).Delete
    ws.Shapes("dash_moy_" & cle).Delete
    On Error GoTo 0
    If c Is Nothing Then Exit Sub

    Dim nS As Long, noms(1 To 12) As String, genre(1 To 12) As String, nL As Long
    Dim vMin As Double, vMax As Double
    nL = EcrireBloc(cle, noms, genre, nS, vMin, vMax)
    If nL = 0 Then
        Texte ws, "dash_vide_" & cle, c.Left + 14, c.Top + c.Height / 2 - 8, c.Width - 28, 18, _
              "Aucun plein sur cette p" & ChrW(233) & "riode", 10, False, Teinte("discret")
        Exit Sub
    End If

    Dim wsd As Worksheet: Set wsd = FeuilleSeries()
    Dim c0 As Long: c0 = ColBloc(cle)
    Dim co As ChartObject
    Dim haut As Single: haut = IIf(ARegroupement(cle), 52, 32)
    Set co = ws.ChartObjects.Add(c.Left + 6, c.Top + haut, c.Width - 12, c.Height - haut - 6)
    co.Name = "gp_" & cle
    co.Placement = xlFreeFloating
    Dim ch As Chart: Set ch = co.Chart
    wsd.Cells(2, c0 + 1).Resize(nL, nS).NumberFormat = FormatAxe(cle)
    Do While ch.SeriesCollection.count > 0: ch.SeriesCollection(1).Delete: Loop
    ch.ChartType = IIf(cle = "cout", xlColumnClustered, xlLine)

    Dim i As Long, s As Series, rang As Long, nLignes As Long, teinteS As Long
    For i = 1 To nS
        Set s = ch.SeriesCollection.NewSeries
        s.Name = noms(i)
        s.XValues = wsd.Cells(2, c0).Resize(nL, 1)
        s.Values = wsd.Cells(2, c0 + i).Resize(nL, 1)
        Select Case genre(i)
            Case "aire":   s.ChartType = xlArea
            Case "barres": s.ChartType = xlColumnClustered
            Case Else:     s.ChartType = xlLine
        End Select
    Next i

    ' Cadre, police, axes
    ch.HasTitle = False
    ch.ChartArea.Format.Fill.ForeColor.RGB = Teinte("carte")
    ch.ChartArea.Format.Line.Visible = msoFalse
    ch.PlotArea.Format.Fill.Visible = msoFalse
    ch.ChartArea.Font.Name = POLICE
    ch.ChartArea.Font.Size = 9
    ch.ChartArea.Font.Color = Teinte("discret")
    StyleAxes ch, cle, vMin, vMax, wsd.Cells(2, c0).Value, wsd.Cells(1 + nL, c0).Value

    For i = 1 To nS
        Set s = ch.SeriesCollection(i)
        teinteS = CouleurCourbe(cle, noms(i), rang)
        Select Case genre(i)
            Case "aire":   StyleAire s, teinteS
            Case "barres": StyleBarres s, teinteS, wsd.Cells(2, c0 + i).Resize(nL, 1), FormatValeur(cle)
            Case "seuil"
                StyleSeuil s, noms(i), ch.SeriesCollection(1), (cle = "cout")
                If cle = "conso" Then          ' la courbe croise sans cesse sa moyenne : valeur a cote des boutons
                    s.HasDataLabels = False
                    Texte ws, "dash_moy_conso", c.Left + 202, c.Top + 34, c.Width - 214, 14, _
                          "- - " & noms(i) & " " & Format(wsd.Cells(2, c0 + i).Value, "0.00"), 8.5, False, Teinte("discret")
                End If
            Case "prevision": StylePrevision s, teinteS, noms(i)
            Case Else
                StyleCourbe s, teinteS, wsd.Cells(2, c0 + i).Resize(nL, 1), FormatValeur(cle)
                rang = rang + 1: nLignes = nLignes + 1
        End Select
    Next i

    ch.HasTitle = True           ' True puis False : sinon Excel remet le titre automatique d'une serie seule
    ch.HasTitle = False
    ' Legende seulement s'il y a plusieurs courbes a distinguer
    ch.HasLegend = (nLignes > 1)
    If ch.HasLegend Then
        ch.Legend.Position = xlLegendPositionBottom
        ch.Legend.Font.Color = Teinte("discret")
    End If
End Sub

Private Function CouleurCourbe(ByVal cle As String, ByVal nom As String, ByVal rang As Long) As Long
    Select Case cle
        Case "eco", "co2": CouleurCourbe = Teinte("vert")
        Case "cout":       CouleurCourbe = Teinte("bleu")
        Case Else:         CouleurCourbe = TeinteSerie(nom, rang)
    End Select
End Function

Private Function ColBloc(ByVal cle As String) As Long
    Dim i As Long, k As Variant: k = Cles()
    For i = 0 To UBound(k)
        If k(i) = cle Then ColBloc = COL_BLOC + i * LARG_BLOC
    Next i
End Function

' Ecrit le bloc d'un graphique : 1re colonne = dates, puis une colonne par serie.
' Renvoie le nombre de lignes (0 = rien a tracer).
Private Function EcrireBloc(ByVal cle As String, ByRef noms() As String, ByRef genre() As String, _
                            ByRef nS As Long, ByRef vMin As Double, ByRef vMax As Double) As Long
    Dim ws As Worksheet: Set ws = FeuilleSeries()
    Dim c0 As Long: c0 = ColBloc(cle)
    ws.Range(ws.Columns(c0), ws.Columns(c0 + LARG_BLOC - 1)).ClearContents
    nS = 0: vMin = 1E+30: vMax = -1E+30

    Dim dMin As Double, dMax As Double, d1 As Double, d2 As Double
    If Not EtenduePleins(ws, dMin, dMax) Then Exit Function
    BornesGraphique cle, dMin, dMax, d1, d2
    Dim b As BilanE85, dCouv As Double, dPrev As Double
    If cle = "eco" Then
        modCouverture.LireBilan b
        ' Les frais sont ceux du vehicule analyse : sans objet si un autre est affiche
        If Not modDashboardKPI.VehInSel(b.vehicule, Trim$(CStr(SheetByName(WS_GRAPH).Range("B5").Value))) Then
            b.conversion = 0: b.courant = 0
        ElseIf b.courant > 0 Then
            dCouv = modCouverture.JourCouverture(b, CDbl(Date))
        End If
        ' Prevision tracee apres le dernier plein, sur la moitie de la duree affichee au plus
        If dCouv > dMax And d2 >= dMax Then
            dPrev = Application.Min(dCouv, dMax + Application.Max(30, Int((dMax - d1) * 0.5)))
            d2 = dPrev
        End If
    End If
    If cle = "cout" Then EcrireBloc = EcrireBlocDepense(ws, c0, d1, d2, noms, genre, nS, vMin, vMax): Exit Function

    Dim pas As Long: pas = 1 + Int((d2 - d1) / MAX_PTS)
    Dim nL As Long: nL = Int((d2 - d1) / pas) + 1
    If d1 + (nL - 1) * pas < d2 Then nL = nL + 1
    If nL < 1 Then Exit Function
    Dim t() As Variant: ReDim t(1 To nL, 1 To LARG_BLOC)
    Dim i As Long
    For i = 1 To nL
        t(i, 1) = Application.Min(d1 + (i - 1) * pas, d2)
    Next i

    Dim x() As Double, y() As Double, n As Long, c As Long, nm As String
    Dim wsG As Worksheet: Set wsG = SheetByName(WS_GRAPH)
    Select Case cle
        Case "eco"
            n = LireReleves(ws, 39, 40, x, y)
            AjouterCourbe t, nL, x, y, n, "aire", "", noms, genre, nS, vMin, vMax
            AjouterCourbe t, nL, x, y, n, "ligne", TitreGraphique(cle), noms, genre, nS, vMin, vMax
            If nS > 0 Then
                If b.conversion > 0 Then AjouterSeuil t, nL, b.conversion, "Conversion", noms, genre, nS, vMax
                If b.courant > 0 Then
                    AjouterSeuil t, nL, b.frais, "Tous les frais", noms, genre, nS, vMax
                    If dPrev > 0 Then AjouterPrevision t, nL, b, x(n), dCouv, dPrev, noms, genre, nS, vMax
                End If
            End If
        Case "co2"
            n = LireCo2(ws, dMax, x, y)
            AjouterCourbe t, nL, x, y, n, "aire", "", noms, genre, nS, vMin, vMax
            AjouterCourbe t, nL, x, y, n, "ligne", TitreGraphique(cle), noms, genre, nS, vMin, vMax
            If nS > 0 Then AjouterSeuil t, nL, ObjectifCo2(wsG), "Objectif", noms, genre, nS, vMax
        Case "conso"
            c = 56
            Do While Len(CStr(ws.Cells(1, c).Value)) > 0 And nS < 5
                nm = CStr(ws.Cells(1, c).Value)
                If Left$(nm, 8) = "Moyenne " Then Exit Do
                If Groupe(cle) = "J" Then n = LireReleves(ws, 55, c, x, y) Else n = LireConsoGroupee(ws, nm, Groupe(cle), dMax, x, y)
                AjouterCourbe t, nL, x, y, n, "ligne", nm, noms, genre, nS, vMin, vMax
                c = c + 1
            Loop
            ' Moyenne ponderee de tous les pleins : utile pour un seul vehicule
            If nS = 1 And c = 57 And NumOr0(ws.Cells(2, 57).Value) > 0 Then _
                AjouterSeuil t, nL, NumOr0(ws.Cells(2, 57).Value), "Moyenne", noms, genre, nS, vMax
        Case "prix"
            c = 8
            Do While Len(CStr(ws.Cells(1, c).Value)) > 0 And c < 14
                n = LireReleves(ws, 7, c, x, y)
                AjouterCourbe t, nL, x, y, n, "ligne", CStr(ws.Cells(1, c).Value), noms, genre, nS, vMin, vMax
                c = c + 1
            Loop
    End Select
    If nS = 0 Then Exit Function
    ws.Cells(2, c0).Resize(nL, 1 + nS).Value = t
    ws.Columns(c0).NumberFormat = "dd/mm/yyyy"
    For i = 1 To nS: ws.Cells(1, c0 + i).Value = noms(i): Next i
    EcrireBloc = nL
End Function

' Depense regroupee : groupes entiers touches par la periode (0 si aucun plein).
Private Function EcrireBlocDepense(ws As Worksheet, ByVal c0 As Long, ByVal d1 As Double, ByVal d2 As Double, _
                                ByRef noms() As String, ByRef genre() As String, ByRef nS As Long, _
                                ByRef vMin As Double, ByRef vMax As Double) As Long
    Dim nL As Long: nL = ws.Cells(ws.Rows.count, COL_BRUT).End(xlUp).Row
    If nL < 2 Then Exit Function
    Dim a As Variant: a = ws.Cells(1, COL_BRUT).Resize(nL, 2).Value
    Dim grp As String: grp = Groupe("cout")
    Dim som As Object: Set som = CreateObject("Scripting.Dictionary")
    Dim i As Long, k As Long, g As Double, g1 As Double, g2 As Double
    g1 = 1E+30
    For i = 2 To nL
        g = DebutGroupe(CDbl(a(i, 1)), grp)
        If g >= DebutGroupe(d1, grp) And g <= d2 Then
            som(CStr(g)) = som(CStr(g)) + a(i, 2)
            If g < g1 Then g1 = g
            If g > g2 Then g2 = g
        End If
    Next i
    If som.count = 0 Then Exit Function
    g = g1
    Do While g <= g2
        If som.Exists(CStr(g)) Or grp <> "J" Then
            k = k + 1
            ws.Cells(1 + k, c0).Value = CDate(g)
            ws.Cells(1 + k, c0 + 1).Value = 0 + som(CStr(g))
            If ws.Cells(1 + k, c0 + 1).Value < vMin Then vMin = ws.Cells(1 + k, c0 + 1).Value
            If ws.Cells(1 + k, c0 + 1).Value > vMax Then vMax = ws.Cells(1 + k, c0 + 1).Value
        End If
        g = GroupeSuivant(g, grp)
    Loop
    nS = 1: noms(1) = TitreGraphique("cout"): genre(1) = "barres"
    ' Le budget est mensuel : il ne se compare qu'a des mois
    Dim budget As Double: budget = NumOr0(SheetByName(WS_GRAPH).Range(CELL_BUDGET).Value)
    If budget > 0 And grp = "M" Then
        nS = 2: noms(2) = "Budget": genre(2) = "seuil"
        ws.Cells(2, c0 + 2).Resize(k, 1).Value = budget
        If budget > vMax Then vMax = budget
    End If
    ws.Columns(c0).NumberFormat = "dd/mm/yyyy"
    EcrireBlocDepense = k
End Function

Private Sub AjouterCourbe(ByRef t() As Variant, ByVal nL As Long, ByRef x() As Double, ByRef y() As Double, _
                          ByVal n As Long, ByVal gr As String, ByVal nom As String, ByRef noms() As String, _
                          ByRef genre() As String, ByRef nS As Long, ByRef vMin As Double, ByRef vMax As Double)
    If n = 0 Then Exit Sub
    Dim m() As Double: PentesMonotones x, y, n, m
    Dim i As Long, v As Double, trouve As Boolean, li As Boolean: li = Lisse()
    For i = 1 To nL
        If t(i, 1) >= x(1) And t(i, 1) <= x(n) Then
            v = EvalCourbe(x, y, m, n, CDbl(t(i, 1)), li)
            t(i, nS + 2) = v
            If v < vMin Then vMin = v
            If v > vMax Then vMax = v
            trouve = True
        End If
    Next i
    If Not trouve Then Exit Sub
    nS = nS + 1
    noms(nS) = IIf(Len(nom) > 0, nom, "Aire"): genre(nS) = gr
End Sub

Private Sub AjouterSeuil(ByRef t() As Variant, ByVal nL As Long, ByVal valeur As Double, ByVal nom As String, _
                         ByRef noms() As String, ByRef genre() As String, ByRef nS As Long, ByRef vMax As Double)
    Dim i As Long
    nS = nS + 1: noms(nS) = nom: genre(nS) = "seuil"
    For i = 1 To nL: t(i, nS + 1) = valeur: Next i
    If valeur > vMax Then vMax = valeur
End Sub

' Prolonge l'economie et les frais a leur rythme mensuel jusqu'a dPrev.
Private Sub AjouterPrevision(ByRef t() As Variant, ByVal nL As Long, ByRef b As BilanE85, ByVal dMax As Double, _
                             ByVal dCouv As Double, ByVal dPrev As Double, ByRef noms() As String, _
                             ByRef genre() As String, ByRef nS As Long, ByRef vMax As Double)
    Dim i As Long, part As Double, mois As Double, niveau As Double
    mois = modCouverture.MoisCouverture(b)
    niveau = b.frais + b.courantMois * mois           ' frais au jour de la couverture
    nS = nS + 1: genre(nS) = "prevision"
    noms(nS) = IIf(dPrev >= dCouv, Format(CDate(dCouv), "mm/yyyy"), "")
    For i = 1 To nL
        If t(i, 1) >= dMax Then
            part = (t(i, 1) - dMax) / (dCouv - dMax)
            t(i, nS + 1) = b.brute + part * (niveau - b.brute)
            t(i, nS) = b.frais + part * (niveau - b.frais)      ' ligne "Tous les frais"
            If t(i, nS) > vMax Then vMax = t(i, nS)
        End If
    Next i
End Sub

' Economie E85 gagnee entre deux jours inclus (cumul de fin - cumul de la veille).
Public Function EconomieEntre(ByVal d1 As Double, ByVal d2 As Double) As Double
    Dim x() As Double, y() As Double, n As Long, i As Long, av As Double, ap As Double
    n = LireReleves(FeuilleSeries(), 39, 40, x, y)
    For i = 1 To n
        If x(i) < Int(d1) Then av = y(i)
        If x(i) <= Int(d2) Then ap = y(i)
    Next i
    EconomieEntre = ap - av
End Function

' Periode etudiee par les cartes (a1..a2) et celle qui la precede (p1..p2), de meme
' longueur. Sans periode choisie : les 3 derniers mois. nom complete "vs ...".
' Faux si la periode precedente n'est pas couverte par les pleins.
Public Function PeriodesComparees(ByVal perDeb As Double, ByVal perFin As Double, ByRef a1 As Double, _
                                  ByRef a2 As Double, ByRef p1 As Double, ByRef p2 As Double, _
                                  ByRef nom As String) As Boolean
    Dim dMin As Double, dMax As Double, code As String
    If Not modFiltres.EtendueDates(dMin, dMax) Then Exit Function
    code = LireReglage("PERIODE", "0")
    If perDeb = 0 And perFin = 0 Then code = "0"
    PeriodesComparees = CalculerPeriodes(code, Int(dMin), Int(dMax), perDeb, perFin, a1, a2, p1, p2)
    Select Case code
        Case "0": nom = "3 mois vs 3 pr" & ChrW(233) & "c" & ChrW(233) & "dents"
        Case "1": nom = "vs mois pr" & ChrW(233) & "c" & ChrW(233) & "dent"
        Case "X": nom = "vs p" & ChrW(233) & "riode pr" & ChrW(233) & "c" & ChrW(233) & "dente"
        Case Else: nom = "vs " & code & " mois pr" & ChrW(233) & "c" & ChrW(233) & "dents"
    End Select
End Function

' Partie pure (testee par modTests.Test_Durees).
Public Function CalculerPeriodes(ByVal code As String, ByVal dMin As Double, ByVal dMax As Double, _
                                 ByVal perDeb As Double, ByVal perFin As Double, ByRef a1 As Double, _
                                 ByRef a2 As Double, ByRef p1 As Double, ByRef p2 As Double) As Boolean
    If code = "X" Then
        a1 = IIf(perDeb > 0, perDeb, dMin): a2 = IIf(perFin > 0, perFin, dMax)
        p2 = a1 - 1: p1 = p2 - (a2 - a1)
    Else
        If code = "0" Then code = "3"
        a2 = dMax: a1 = CDbl(DateAdd("m", -Val(code), CDate(a2)))
        p2 = a1 - 1: p1 = CDbl(DateAdd("m", -Val(code), CDate(p2)))
    End If
    CalculerPeriodes = (p1 >= dMin)
End Function

' ---------- styles ----------
Private Sub StyleAxes(ch As Chart, ByVal cle As String, ByVal vMin As Double, ByVal vMax As Double, _
                      ByVal d1 As Double, ByVal d2 As Double)
    Dim va As Axis, ca As Axis, a1 As Double, a2 As Double, pas As Double
    Set va = ch.Axes(xlValue)
    va.HasMajorGridlines = True
    va.MajorGridlines.Format.Line.ForeColor.RGB = Teinte("grille")
    va.MajorGridlines.Format.Line.Weight = 0.75
    va.Format.Line.Visible = msoFalse
    va.MajorTickMark = xlTickMarkNone
    If cle = "conso" Or cle = "prix" Then
        pas = IIf(cle = "conso", 1, 0.05)
        Do While (vMax - vMin) / pas > 5: pas = pas * 2: Loop
        BornesAxe vMin, vMax, pas, a1, a2
        va.MinimumScale = a1: va.MaximumScale = a2: va.MajorUnit = pas
    Else
        If vMin >= 0 Then va.MinimumScale = 0
    End If
    ' Format lu dans les cellules : TickLabels.NumberFormat prend "." et "," au sens
    ' de la langue d'Excel ("0.02" au lieu de "2,00" en francais).
    va.TickLabels.NumberFormatLinked = True

    Set ca = ch.Axes(xlCategory)
    ca.Format.Line.ForeColor.RGB = Teinte("bord")
    ca.MajorTickMark = xlTickMarkNone
    ca.TickLabelPosition = xlTickLabelPositionLow
    If cle = "cout" Then
        ca.CategoryType = xlCategoryScale
        Select Case Groupe("cout")
            Case "M": ca.TickLabels.NumberFormat = "mmm yy"
            Case "A": ca.TickLabels.NumberFormat = "yyyy"
            Case Else: ca.TickLabels.NumberFormat = "d mmm"
        End Select
        ch.ChartGroups(1).GapWidth = 70
    Else
        ca.CategoryType = xlTimeScale
        ca.BaseUnit = xlDays
        ca.AxisBetweenCategories = False
        Dim jours As Double: jours = d2 - d1
        If jours > 75 Then
            ca.MajorUnitScale = xlMonths
            ca.MajorUnit = 1 + Int(jours / 270)
            ca.TickLabels.NumberFormat = "mmm yy"
        Else
            ca.MajorUnitScale = xlDays
            ca.MajorUnit = Application.Max(1, Int(jours / 5))
            ca.TickLabels.NumberFormat = "d mmm"
        End If
    End If
    ca.TickLabels.NumberFormatLinked = False
End Sub

Private Sub StyleAire(s As Series, ByVal c As Long)
    s.Format.Line.Visible = msoFalse
    With s.Format.Fill
        .Visible = msoTrue
        .TwoColorGradient msoGradientHorizontal, 1
        .ForeColor.RGB = c
        .BackColor.RGB = c
        .GradientStops(1).Transparency = 0.55
        .GradientStops(2).Transparency = 1
    End With
End Sub

Private Sub StyleCourbe(s As Series, ByVal c As Long, plage As Range, ByVal fmt As String)
    s.MarkerStyle = xlMarkerStyleNone
    s.Format.Line.Visible = msoTrue
    s.Format.Line.ForeColor.RGB = c
    s.Format.Line.Weight = 2.25
    Dim i As Long
    For i = plage.Rows.count To 1 Step -1
        If Not IsEmpty(plage.Cells(i, 1).Value) Then Exit For
    Next i
    If i = 0 Then Exit Sub
    With s.Points(i)                                  ' dernier point : repere + valeur
        .MarkerStyle = xlMarkerStyleCircle
        .MarkerSize = 8
        .MarkerBackgroundColor = c
        .MarkerForegroundColor = Teinte("carte")
        .HasDataLabel = True
        .DataLabel.Text = Format(plage.Cells(i, 1).Value, fmt)
        .DataLabel.Position = xlLabelPositionAbove
        .DataLabel.Font.Bold = True
        .DataLabel.Font.Size = 10
        .DataLabel.Font.Color = Teinte("encre")
    End With
End Sub

' Ligne de seuil. Libelle pose la ou la courbe (ou les barres) en est le plus loin.
Private Sub StyleSeuil(s As Series, ByVal nom As String, courbe As Series, ByVal barres As Boolean)
    s.MarkerStyle = xlMarkerStyleNone
    s.Format.Line.Visible = msoTrue
    s.Format.Line.ForeColor.RGB = Teinte("discret")
    s.Format.Line.Weight = 1.25
    s.Format.Line.DashStyle = msoLineDash
    Dim v As Variant, w As Variant, n As Long, p As Long, dessous As Boolean
    v = s.Values: w = courbe.Values: n = UBound(v)
    p = PlaceLibelle(v, w, n, barres)
    If Not barres And Not IsEmpty(w(p)) Then dessous = (NumOr0(w(p)) > v(p))
    With s.Points(p)
        .HasDataLabel = True
        ' v(1) : valeur du jour, la ligne des frais monte ensuite avec la prevision
        .DataLabel.Text = nom & " " & Format(v(1), IIf(v(1) < 50, "0.00", "#,##0"))
        .DataLabel.Position = IIf(dessous, xlLabelPositionBelow, xlLabelPositionAbove)
        .DataLabel.Font.Color = Teinte("discret")
        .DataLabel.Format.Fill.Visible = msoTrue
        .DataLabel.Format.Fill.ForeColor.RGB = Teinte("carte")   ' lisible meme si la courbe passe derriere
    End With
End Sub

Private Function PlaceLibelle(ByVal v As Variant, ByVal w As Variant, ByVal n As Long, ByVal barres As Boolean) As Long
    Dim p As Long, i As Long, demi As Long, d As Double, e As Double, mieux As Double
    demi = Int(n * 0.1): mieux = -1E+30
    PlaceLibelle = 1 + Int(n * 0.12)
    For p = 1 + demi To n - demi Step 1 + Int(n / 40)
        If v(p + demi) <> v(1) Then Exit For          ' la ligne monte : partie prevision
        d = 1E+30
        For i = Application.Max(1, p - demi) To Application.Min(n, p + demi) Step 1 + Int(demi / 8)
            If Not IsEmpty(w(i)) Then
                e = v(i) - NumOr0(w(i))
                If Not barres Then e = Abs(e)
                If e < d Then d = e
            End If
        Next i
        If d > mieux Then mieux = d: PlaceLibelle = p
    Next p
End Function

Private Sub StylePrevision(s As Series, ByVal c As Long, ByVal nom As String)
    s.MarkerStyle = xlMarkerStyleNone
    s.Format.Line.Visible = msoTrue
    s.Format.Line.ForeColor.RGB = c
    s.Format.Line.Weight = 2
    s.Format.Line.DashStyle = msoLineSysDot
    If Len(nom) = 0 Then Exit Sub
    With s.Points(s.Points.count)
        .HasDataLabel = True
        .DataLabel.Text = nom
        .DataLabel.Position = xlLabelPositionLeft
        .DataLabel.Font.Bold = True
        .DataLabel.Font.Color = Teinte("encre")
    End With
End Sub

Private Sub StyleBarres(s As Series, ByVal c As Long, plage As Range, ByVal fmt As String)
    s.Format.Fill.ForeColor.RGB = c
    s.Format.Line.Visible = msoFalse
    Dim n As Long, i As Long, haut As Long: n = plage.Rows.count: haut = 1
    For i = 2 To n
        If plage.Cells(i, 1).Value > plage.Cells(haut, 1).Value Then haut = i
    Next i
    For i = 1 To n
        If i = n Or i = haut Then
            s.Points(i).HasDataLabel = True
            s.Points(i).DataLabel.Text = Format(plage.Cells(i, 1).Value, fmt)
            s.Points(i).DataLabel.Position = xlLabelPositionOutsideEnd
            s.Points(i).DataLabel.Font.Bold = True
            s.Points(i).DataLabel.Font.Color = Teinte("encre")
        End If
    Next i
End Sub

' Mini-courbe d'une carte : les derniers releves (cle "eco" ou "conso").
Public Sub PoserMiniCourbe(ws As Worksheet, ByVal cle As String, ByVal x0 As Single, ByVal y0 As Single, _
                           ByVal w As Single, ByVal h As Single)
    Dim wsd As Worksheet: Set wsd = FeuilleSeries()
    Dim x() As Double, y() As Double, n As Long
    If cle = "eco" Then n = LireReleves(wsd, 39, 40, x, y) Else n = LireReleves(wsd, 55, 56, x, y)
    If n < 3 Then Exit Sub
    Dim m() As Double: PentesMonotones x, y, n, m
    Dim i0 As Long: i0 = Application.Max(1, n - 14)
    Dim i As Long, v(0 To 60) As Double, lo As Double, hi As Double
    For i = 0 To 60
        v(i) = EvalCourbe(x, y, m, n, x(i0) + (x(n) - x(i0)) * i / 60, Lisse())
        If i = 0 Then lo = v(0): hi = v(0)
        If v(i) < lo Then lo = v(i)
        If v(i) > hi Then hi = v(i)
    Next i
    If hi <= lo Then Exit Sub
    Dim fb As FreeformBuilder
    Set fb = ws.Shapes.BuildFreeform(msoEditingAuto, x0, y0 + h * (hi - v(0)) / (hi - lo))
    For i = 1 To 60
        fb.AddNodes msoSegmentLine, msoEditingAuto, x0 + w * i / 60, y0 + h * (hi - v(i)) / (hi - lo)
    Next i
    Dim s As Shape: Set s = fb.ConvertToShape
    s.Name = "dash_mini_" & cle
    s.Fill.Visible = msoFalse
    s.Shadow.Visible = msoFalse
    s.Line.ForeColor.RGB = Teinte(IIf(cle = "eco", "vert", "bleu"))
    s.Line.Weight = 1.75
    s.Placement = xlFreeFloating
End Sub

' ============================================================
'  COMMANDES (formes cliquables)
' ============================================================
' Rangee de commandes : periode du tableau, lissage, mode. Hauteur fixe 24 pt.
Public Sub PoserCommandes(ws As Worksheet, ByVal x As Single, ByVal y As Single, ByVal w As Single)
    Dim codes As Variant, noms As Variant, i As Long, actif As String, lw As Single: lw = 58
    codes = Array("1", "3", "6", "12", "0", "X")
    noms = Array("1 mois", "3 mois", "6 mois", "12 mois", "Tout", "Dates" & ChrW(8230))
    actif = LireReglage("PERIODE", "0")
    Texte ws, "dash_lblper", x + 2, y + 5, 52, 14, "P" & ChrW(233) & "riode", 10, True, Teinte("encre")
    For i = 0 To 5
        Pastille ws, "dash_per_" & codes(i), x + 56 + i * (lw + 4), y, lw, 24, CStr(noms(i)), _
                 (actif = codes(i)), "ClicPeriode", 9
    Next i
    Pastille ws, "dash_lisse", x + w - 236, y, 112, 24, IIf(Lisse(), "Courbes liss" & ChrW(233) & "es", "Courbes brutes"), _
             Lisse(), "ClicLissage", 9
    Pastille ws, "dash_mode", x + w - 118, y, 118, 24, IIf(ModeSombre(), "Passer en clair", "Passer en sombre"), _
             False, "ClicMode", 9
End Sub

' Barre "Details" au-dessus des autres graphiques.
Public Sub PoserBarreDetails(ws As Worksheet, ByVal x As Single, ByVal y As Single, ByVal w As Single)
    Pastille ws, "dash_details", x, y, w, 26, IIf(DetailsOuverts(), ChrW(9650) & "  Masquer les d" & ChrW(233) & "tails", _
             ChrW(9660) & "  Afficher les d" & ChrW(233) & "tails"), False, "ClicDetails", 10
End Sub

Public Sub ClicDuree()
    Dim p() As String: p = Split(NomClique(), "_")        ' dash_dur_<cle>_<code>
    If UBound(p) <> 3 Then Exit Sub
    EcrireReglage "DUREE_" & UCase$(p(2)), p(3)
    Dim ws As Worksheet: Set ws = SheetByName(WS_GRAPH)
    Dim code As Variant
    Application.ScreenUpdating = False
    On Error GoTo fin
    For Each code In Array("G", "1", "3", "6", "12", "0")
        TeinterPastille ws.Shapes("dash_dur_" & p(2) & "_" & code), (code = p(3))
    Next code
    DessinerGraphique ws, p(2)
    ws.Range("A1").Select
fin:
    Application.ScreenUpdating = True
    If Err.Number <> 0 Then Application.StatusBar = "[Tableau de bord] " & Err.Description
End Sub

Public Sub ClicGroupe()
    Dim p() As String: p = Split(NomClique(), "_")        ' dash_grp_<cle>_<groupe>
    If UBound(p) <> 3 Then Exit Sub
    EcrireReglage "GROUPE_" & UCase$(p(2)), p(3)
    Dim ws As Worksheet: Set ws = SheetByName(WS_GRAPH)
    Dim g As Variant
    Application.ScreenUpdating = False
    On Error GoTo fin
    For Each g In Array("J", "S", "M", "A")
        TeinterPastille ws.Shapes("dash_grp_" & p(2) & "_" & g), (g = p(3))
    Next g
    DessinerGraphique ws, p(2)
    ws.Range("A1").Select
fin:
    Application.ScreenUpdating = True
    If Err.Number <> 0 Then Application.StatusBar = "[Tableau de bord] " & Err.Description
End Sub

Public Sub ClicPeriode()
    Dim code As String: code = Mid$(NomClique(), Len("dash_per_") + 1)
    If Len(code) = 0 Then Exit Sub
    Dim dMin As Double, dMax As Double, d1 As Double, d2 As Double
    If Not modFiltres.EtendueDates(dMin, dMax) Then Exit Sub
    If code = "X" Then
        If Not DemanderDate("Premier jour (jj/mm/aaaa)", dMin, d1) Then Exit Sub
        If Not DemanderDate("Dernier jour (jj/mm/aaaa)", dMax, d2) Then Exit Sub
        If d1 > d2 Then
            MsgBox "Le premier jour doit pr" & ChrW(233) & "c" & ChrW(233) & "der le dernier.", vbExclamation, "Tableau de bord"
            Exit Sub
        End If
    Else
        BornesDuree code, dMin, dMax, d1, d2
    End If
    EcrireReglage "PERIODE", code
    modFiltres.AppliquerPeriode d1, d2
End Sub

Private Function DemanderDate(ByVal invite As String, ByVal defaut As Double, ByRef d As Double) As Boolean
    Dim r As Variant
    r = Application.InputBox(invite, "P" & ChrW(233) & "riode du tableau de bord", Format(CDate(defaut), "dd/mm/yyyy"), Type:=2)
    If VarType(r) = vbBoolean Then Exit Function
    If Not IsDate(r) Then
        MsgBox "Date non reconnue : " & r, vbExclamation, "Tableau de bord"
        Exit Function
    End If
    d = Int(CDbl(CDate(r)))
    DemanderDate = True
End Function

Public Sub ClicLissage()
    EcrireReglage "LISSE", IIf(Lisse(), "0", "1")
    MAJ_Dashboard_Graphiques
End Sub

Public Sub ClicMode()
    EcrireReglage "MODE", IIf(ModeSombre(), "clair", "sombre")
    MAJ_Dashboard_Graphiques
End Sub

Public Sub ClicDetails()
    EcrireReglage "DETAILS", IIf(DetailsOuverts(), "0", "1")
    modFiltres.ActualiserVue
End Sub

' La chronologie a bouge : la pastille suit (code conserve si les bornes sont les siennes).
Public Sub SuivreChronologie(ByVal b1 As Variant, ByVal b2 As Variant, ByVal dMin As Double, ByVal dMax As Double)
    Dim d1 As Double, d2 As Double, code As Variant
    If Not IsDate(b1) Or Not IsDate(b2) Then EcrireReglage "PERIODE", "0": Exit Sub
    For Each code In Array(LireReglage("PERIODE", "0"), "0", "12", "6", "3", "1")
        If code <> "X" Then
            BornesDuree CStr(code), dMin, dMax, d1, d2
            If Application.Max(CDbl(CDate(b1)), Int(dMin)) - d1 < 1 And Application.Max(CDbl(CDate(b1)), Int(dMin)) >= d1 _
               And CDbl(CDate(b2)) >= d2 Then EcrireReglage "PERIODE", CStr(code): Exit Sub
        End If
    Next code
    EcrireReglage "PERIODE", "X"
End Sub

Private Function NomClique() As String
    On Error Resume Next
    If VarType(Application.Caller) = vbString Then NomClique = Application.Caller
    On Error GoTo 0
End Function

' ============================================================
'  SEGMENTS EN MODE SOMBRE
' ============================================================
' Style sombre des segments / de la chronologie. Si Excel n'enregistre pas ses
' couleurs, le style est retire et le style clair, lisible, est garde.
Public Function StyleSegment(ByVal clair As String) As String
    StyleSegment = clair
    If Not ModeSombre() Then Exit Function
    If StylePret(STYLE_SEG, True) Then StyleSegment = STYLE_SEG
End Function

Public Function StyleChronologie(ByVal clair As String) As String
    StyleChronologie = clair
    If Not ModeSombre() Then Exit Function
    If StylePret(STYLE_CHR, False) Then StyleChronologie = STYLE_CHR
End Function

Private Function StylePret(ByVal nom As String, ByVal segment As Boolean) As Boolean
    Dim st As TableStyle, e As Variant, k As Long
    On Error Resume Next
    Set st = ThisWorkbook.TableStyles(nom)
    On Error GoTo echec
    If Not st Is Nothing Then StylePret = (st.TableStyleElements(xlWholeTable).Interior.Color = Teinte("carte"))
    If Not StylePret Then
        ' Excel refuse de modifier un style tant qu'une feuille du classeur est protegee
        Dim verrou As Boolean: verrou = SheetByName(WS_CARB).ProtectContents
        If verrou Then ModuleImportGS.DeverrouillerSuivi
        If Not st Is Nothing Then st.Delete
        Set st = ThisWorkbook.TableStyles.Add(nom)
        st.ShowAsAvailablePivotTableStyle = False
        st.ShowAsAvailableTableStyle = False
        If segment Then st.ShowAsAvailableSlicerStyle = True Else st.ShowAsAvailableTimelineStyle = True
        ' element, fond, encre
        If segment Then
            e = Array(xlWholeTable, "carte", "encre", xlHeaderRow, "carte", "encre", _
                      xlSlicerSelectedItemWithData, "vert", "surActif", xlSlicerSelectedItemWithNoData, "bord", "encre", _
                      xlSlicerUnselectedItemWithData, "page", "discret", xlSlicerUnselectedItemWithNoData, "page", "discret")
        Else
            e = Array(xlWholeTable, "carte", "encre", xlHeaderRow, "carte", "encre", _
                      xlTimelineSelectionLabel, "", "discret", xlTimelineTimeLevel, "", "discret", _
                      xlTimelinePeriodLabels1, "", "discret", xlTimelinePeriodLabels2, "", "discret", _
                      xlTimelineSelectedTimeBlock, "vert", "", xlTimelineUnselectedTimeBlock, "bord", "")
        End If
        For k = 0 To UBound(e) Step 3
            Element st, CLng(e(k)), CStr(e(k + 1)), CStr(e(k + 2))
        Next k
        StylePret = (st.TableStyleElements(xlWholeTable).Interior.Color = Teinte("carte"))
    End If
echec:
    If Err.Number <> 0 Then Debug.Print "Style " & nom & " : " & Err.Number & " " & Err.Description
    On Error GoTo -1          ' sort du traitement d'erreur : la protection doit etre remise
    On Error Resume Next
    If Not StylePret And Not st Is Nothing Then st.Delete
    If verrou Then ModuleImportGS.VerrouillerSuivi
End Function

Private Sub Element(st As TableStyle, ByVal e As Long, ByVal fond As String, ByVal encre As String)
    If Len(fond) > 0 Then
        st.TableStyleElements(e).Interior.Pattern = xlSolid
        st.TableStyleElements(e).Interior.Color = Teinte(fond)
    End If
    If Len(encre) > 0 Then st.TableStyleElements(e).Font.Color = Teinte(encre)
End Sub

' ============================================================
'  FORMES
' ============================================================
Private Sub Pastille(ws As Worksheet, ByVal nom As String, ByVal x As Single, ByVal y As Single, _
                     ByVal w As Single, ByVal h As Single, ByVal txt As String, ByVal actif As Boolean, _
                     ByVal macro As String, ByVal taille As Single)
    Dim s As Shape: Set s = ws.Shapes.AddShape(msoShapeRoundedRectangle, x, y, w, h)
    s.Name = nom
    s.Adjustments(1) = 0.28
    s.Shadow.Visible = msoFalse
    s.Placement = xlFreeFloating
    With s.TextFrame2
        .MarginLeft = 0: .MarginRight = 0: .MarginTop = 0: .MarginBottom = 0
        .WordWrap = msoFalse
        .VerticalAnchor = msoAnchorMiddle
        .TextRange.Text = txt
        .TextRange.Font.Name = POLICE
        .TextRange.Font.Size = taille
        .TextRange.ParagraphFormat.Alignment = msoAlignCenter
    End With
    s.AlternativeText = txt
    s.OnAction = "modTableauPro." & macro
    TeinterPastille s, actif
End Sub

Private Sub TeinterPastille(s As Shape, ByVal actif As Boolean)
    s.Fill.ForeColor.RGB = Teinte(IIf(actif, "actif", "carte"))
    s.Line.Visible = msoTrue
    s.Line.ForeColor.RGB = Teinte(IIf(actif, "actif", "bord"))
    s.Line.Weight = 0.75
    s.TextFrame2.TextRange.Font.Fill.ForeColor.RGB = Teinte(IIf(actif, "surActif", "encre"))
    s.TextFrame2.TextRange.Font.Bold = IIf(actif, msoTrue, msoFalse)
End Sub

Private Sub Texte(ws As Worksheet, ByVal nom As String, ByVal x As Single, ByVal y As Single, _
                  ByVal w As Single, ByVal h As Single, ByVal txt As String, ByVal taille As Single, _
                  ByVal gras As Boolean, ByVal couleur As Long)
    Dim s As Shape: Set s = ws.Shapes.AddTextbox(msoTextOrientationHorizontal, x, y, w, h)
    s.Name = nom
    s.Fill.Visible = msoFalse
    s.Line.Visible = msoFalse
    s.Placement = xlFreeFloating
    With s.TextFrame2
        .MarginLeft = 0: .MarginRight = 0: .MarginTop = 0: .MarginBottom = 0
        .AutoSize = msoAutoSizeNone
        .WordWrap = msoFalse
        .TextRange.Text = txt
        .TextRange.Font.Name = POLICE
        .TextRange.Font.Size = taille
        .TextRange.Font.Bold = IIf(gras, msoTrue, msoFalse)
        .TextRange.Font.Fill.ForeColor.RGB = couleur
    End With
End Sub
