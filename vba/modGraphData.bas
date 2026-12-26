Attribute VB_Name = "modGraphData"
' ============================================================
'  modGraphData - Agregats dashboard (X44 P3/P4)
' ============================================================
'  BuildAggregates (orchestration) + helpers, extraits de modGraphiques.
'  X44 P4 : les sous-blocs (prix/conso/vehicules) sont dans modGraphBlocks
'  (qui appelle les helpers Public ci-dessous). Config via modGraphCfg.
'  Public : BuildAggregates, EnsureDataSheet, EnsurePeriodNames, KitCost,
'  SheetByName, NumOr0, LCIdx, NumDict, FuelKey, TriStr.
Option Explicit

' W89 : modele de reference pour le CO2 evite (aligne sur modDashboardKPI / web).
'   essence : ratioConso = 1/(1+surconso), co2Ref = 2,21 (identique a l'existant) ;
'   diesel  : ratioConso = consoDiesel/consoE85, co2Ref = 2,68.
Private Sub RefModelCO2(ByVal sc As Double, ByRef ratioConso As Double, ByRef co2RefPerL As Double)
    Dim carbRef As String: carbRef = "SP98"
    Dim consoDiesel As Double: consoDiesel = 5.5
    Dim consoE85 As Double: consoE85 = 0
    On Error Resume Next
    Dim ws As Worksheet: Set ws = ThisWorkbook.Worksheets("Suivi Carburant")
    If Not ws Is Nothing Then
        Dim s As String: s = Trim$(CStr(ws.Range("N12").value))
        If Len(s) > 0 Then carbRef = UCase$(s)
        If IsNumeric(ws.Range("R15").value) Then If CDbl(ws.Range("R15").value) > 0 Then consoDiesel = CDbl(ws.Range("R15").value)
        If IsNumeric(ws.Range("B7").value) Then If CDbl(ws.Range("B7").value) > 0 Then consoE85 = CDbl(ws.Range("B7").value) * (1 + sc)
    End If
    On Error GoTo 0
    If carbRef = "GAZOLE" Then
        ratioConso = IIf(consoE85 > 0, consoDiesel / consoE85, 0)
        co2RefPerL = CO2_GAZOLE_PER_L
    Else
        ratioConso = 1 / (1 + sc)
        co2RefPerL = CO2_ESSENCE_PER_L
    End If
End Sub

Public Sub BuildAggregates(t2 As ListObject, gsT As ListObject, wsd As Worksheet, _
                            surconso As Double, co2Obj As Double, budget As Double, _
                            anneeSel As Long, coutKit As Double, _
                            ByVal selVeh As String, ByVal selFuel As String, _
                            ByRef rMonth As Long, ByRef rPrice As Long, _
                            ByRef rConso As Long, ByRef rConsoCols As Long, ByRef rVeh As Long, ByRef rBudg As Long, _
                            ByRef rKit As Long, ByRef rCoutKm As Long, ByRef rPriceCols As Long, _
                            ByRef rEcoDate As Long, ByRef rScatter As Long)

    wsd.Cells.Clear

    ' X36 : filtre v?hicule / carburant (sentinelle "(tous)" ou vide = pas de filtre)
    Dim filtVeh As Boolean: filtVeh = (Len(selVeh) > 0 And selVeh <> FILTER_ALL)
    Dim filtFuel As Boolean: filtFuel = (Len(selFuel) > 0 And selFuel <> FILTER_ALL)

    ' W89 : modele de reference CO2 (essence ou diesel selon "Suivi Carburant"!N12).
    Dim ratioCO2 As Double, co2RefPerL As Double
    RefModelCO2 surconso, ratioCO2, co2RefPerL

    ' En-tetes des blocs
    Dim eu As String: eu = ChrW(8364)
    wsd.Range("A1:E1").value = Array("Mois", "Cout (" & eu & ")", "CO2 evite (kg)", "CO2 cumule (kg)", "Objectif cumule (kg)")
    ' G1:... : en-tete prix ecrit dynamiquement par BuildPriceBlockMerged
    ' X39 : bloc conso ecrit par BuildConsoBlock (col BC=55, une colonne par vehicule)
    wsd.Range("O1:Q1").value = Array("Vehicule", "Conso L/100km", "Cout " & eu & "/100km")
    wsd.Range("S1:U1").value = Array("Mois", "Depense (" & eu & ")", "Objectif (" & eu & ")")
    wsd.Range("W1:X1").value = Array("Indicateur", "Valeur")
    ' X27/X29 : rentabilite kit (AF=N plein, AG=eco cumulee, AH=cout kit seuil)
    wsd.Range("AF1:AH1").value = Array("Plein n", "Economie cumulee (" & eu & ")", "Cout du kit (" & eu & ")")
    ' X28 : cout au km par plein (AJ=N plein, AK=cout c{e}/km)
    wsd.Range("AJ1:AK1").value = Array("Plein n", "Cout c" & eu & "/km")
    ' X9 : economie cumulee E85 par date (AM=39, AN=40)
    wsd.Range("AM1:AN1").value = Array("Date", "Economie cumulee E85 (" & eu & ")")
    ' X15 : conso E85 + prix par plein dans le temps (AP=42 date, AQ=43 conso, AR=44 prix)
    wsd.Range("AP1:AR1").value = Array("Date", "Conso L/100 km", "Prix E85 " & eu & "/L")

    rMonth = 1: rPrice = 1: rConso = 1: rVeh = 1: rBudg = 1: rKit = 1: rCoutKm = 1
    rEcoDate = 1: rScatter = 1

    ' ---- Lecture Tableau2 ----
    If t2.DataBodyRange Is Nothing Then Exit Sub
    Dim a As Variant: a = t2.DataBodyRange.value
    Dim ciDate As Long, ciType As Long, ciKm As Long, ciNbKm As Long
    Dim ciLitres As Long, ciPrix As Long, ciCout As Long, ciConso As Long, ciStation As Long
    Dim ciNum As Long, ciCkm As Long, ciEcoCum As Long
    ciDate = LCIdx(t2, "Date")
    ciType = LCIdx(t2, "Type")
    ciKm = LCIdx(t2, "Km compteur")
    ciNbKm = LCIdx(t2, "Nb. km")
    ciLitres = LCIdx(t2, "Nb. Litres")
    ciPrix = LCIdx(t2, "Prix " & ChrW(8364) & "/L")
    ciCout = LCIdx(t2, "Co" & ChrW(251) & "t Plein (" & ChrW(8364) & ")")  ' "Co?t Plein (?)"
    ciConso = LCIdx(t2, "Conso. (L/100km)")
    ciStation = LCIdx(t2, "Station essence")
    ciNum = LCIdx(t2, "N" & ChrW(176))                                       ' "N?"
    ciCkm = LCIdx(t2, "Co" & ChrW(251) & "t c" & ChrW(8364) & "/km")          ' "Co?t c?/km"
    ciEcoCum = LCIdx(t2, ChrW(201) & "conomie cumul" & ChrW(233) & "e (" & ChrW(8364) & ")") ' "?conomie cumul?e (?)"
    Dim ciVehT2 As Long: ciVehT2 = LCIdx(t2, "V" & ChrW(233) & "hicule")   ' X36 : filtre v?hicule

    Dim moisCost As Object, moisCO2 As Object, stationCnt As Object
    Set moisCost = CreateObject("Scripting.Dictionary")
    Set moisCO2 = CreateObject("Scripting.Dictionary")
    Set stationCnt = CreateObject("Scripting.Dictionary")
    Dim moisOrder As Object: Set moisOrder = CreateObject("Scripting.Dictionary")

    Dim totLitres As Double, totCout As Double, totKm As Double, nbP As Long
    Dim anneeMax As Long: anneeMax = 0
    Dim litresAnnee As Double, coutAnnee As Double, kmAnnee As Double, nbAnnee As Long

    Dim i As Long, n As Long
    n = UBound(a, 1)
    ' rP supprime : bloc prix gere par BuildPriceBlockMerged
    ' X39 : rCo retire (conso desormais geree par BuildConsoBlock)
    Dim rK As Long: rK = 1   ' lignes ecrites bloc rentabilite kit (AF/AG/AH)
    Dim rCk As Long: rCk = 1 ' lignes ecrites bloc cout/km par plein (AJ/AK)
    Dim rEco As Long: rEco = 1 ' X9 : economie cumulee E85 par date (AM/AN)
    Dim rSc As Long: rSc = 1   ' X15 : scatter prix E85 vs conso (AP/AQ)

    ' W111 : mesures de conso, ligne i de Tableau2 = ligne i de GS_Pleins
    Dim mes As Variant: mes = modConso.MesuresGS()

    ' 1er passage : determiner l'annee la plus recente
    For i = 1 To n
        If IsDate(a(i, ciDate)) Then
            If Year(a(i, ciDate)) > anneeMax Then anneeMax = Year(a(i, ciDate))
        End If
    Next i

    ' X24 : annee cible du bilan (param B4) ou annee la plus recente
    Dim anneeCible As Long
    anneeCible = anneeMax
    If anneeSel > 0 Then anneeCible = anneeSel

    For i = 1 To n
        If Not IsDate(a(i, ciDate)) Then GoTo NextRow
        Dim d As Date: d = CDate(a(i, ciDate))
        Dim fk As String: fk = FuelKey(CStr(a(i, ciType)))

        ' X36 : filtre v?hicule + carburant (graphiques r?actifs aux s?lecteurs B5/B6)
        If filtVeh And ciVehT2 > 0 Then
            If Not modDashboardKPI.VehInSel(CStr(a(i, ciVehT2)), selVeh) Then GoTo NextRow
        End If
        Dim mKey As String: mKey = Format(d, "yyyy-mm")
        ' W116 : CO2 de TOUS les mois du vehicule (objectif annuel, hors filtre Periode)
        If fk = "E85" Then
            Dim co2 As Double: co2 = NumOr0(a(i, ciLitres)) * (ratioCO2 * co2RefPerL - CO2_E85_PER_L)
            moisCO2(mKey) = NumDict(moisCO2, mKey) + co2
        End If
        If Not modDashboardKPI.DansPeriode(Int(CDbl(d)), mPerDeb, mPerFin) Then GoTo NextRow
        If filtFuel Then
            If Not modDashboardKPI.FuelInSel(fk, selFuel) Then GoTo NextRow
        End If

        Dim litres As Double: litres = NumOr0(a(i, ciLitres))
        Dim prix As Double: prix = NumOr0(a(i, ciPrix))
        Dim cout As Double: cout = NumOr0(a(i, ciCout))
        Dim conso As Double: conso = NumOr0(a(i, ciConso))

        ' -- mensuel cout --
        moisCost(mKey) = NumDict(moisCost, mKey) + cout
        If Not moisOrder.Exists(mKey) Then moisOrder(mKey) = 1

        ' X39 : conso deplacee vers BuildConsoBlock (par vehicule, depuis GS_Pleins)

        ' -- rentabilite kit : economie cumulee par plein E85 (AF/AG/AH) --
        If ciNum > 0 And ciEcoCum > 0 Then
            If IsNumeric(a(i, ciNum)) And IsNumeric(a(i, ciEcoCum)) Then
                rK = rK + 1
                wsd.Cells(rK, 32).value = CDbl(a(i, ciNum))      ' AF
                wsd.Cells(rK, 33).value = NumOr0(a(i, ciEcoCum)) ' AG
                wsd.Cells(rK, 34).value = coutKit                ' AH (seuil constant)
            End If
        End If

        ' -- cout au km c{e}/km par plein (AJ/AK) --
        If ciNum > 0 And ciCkm > 0 Then
            If IsNumeric(a(i, ciNum)) And IsNumeric(a(i, ciCkm)) Then
                If NumOr0(a(i, ciCkm)) > 0 Then
                    rCk = rCk + 1
                    wsd.Cells(rCk, 36).value = CDbl(a(i, ciNum))  ' AJ
                    wsd.Cells(rCk, 37).value = NumOr0(a(i, ciCkm)) ' AK
                End If
            End If
        End If
        ' X9 : economie cumulee E85 par date (AM=39, AN=40) ? toutes lignes avec eco valide
        If ciEcoCum > 0 Then
            If IsNumeric(a(i, ciEcoCum)) Then
                rEco = rEco + 1
                wsd.Cells(rEco, 39).value = d                       ' AM : date
                wsd.Cells(rEco, 40).value = NumOr0(a(i, ciEcoCum)) ' AN : eco cumulee
            End If
        End If
        ' X15 : conso + prix E85 par plein dans le temps ? uniquement pleins E85
        Dim e85Brule As Boolean: e85Brule = False
        If IsArray(mes) Then If i <= UBound(mes, 1) Then e85Brule = (mes(i, modConso.MC_CARB) = "E85")
        If fk = "E85" And e85Brule And prix > 0 And conso > 0 Then
            rSc = rSc + 1
            wsd.Cells(rSc, 42).value = d     ' AP : date
            wsd.Cells(rSc, 43).value = conso ' AQ : conso L/100 km (barres)
            wsd.Cells(rSc, 44).value = prix  ' AR : prix E85 ?/L (courbe)
        End If

        ' -- station preferee + KPIs (annee cible : B4 ou plus recente) --
        If Year(d) = anneeCible Then
            Dim st As String: st = Trim(CStr(a(i, ciStation)))
            If st <> "" Then stationCnt(st) = NumDict(stationCnt, st) + 1
            litresAnnee = litresAnnee + litres
            coutAnnee = coutAnnee + cout
            kmAnnee = kmAnnee + NumOr0(a(i, ciNbKm))
            nbAnnee = nbAnnee + 1
        End If

        totLitres = totLitres + litres
        totCout = totCout + cout
        totKm = totKm + NumOr0(a(i, ciNbKm))
        nbP = nbP + 1
NextRow:
    Next i
    ' X30/X35 : fusion PrixHistory (marche) + pleins, tous carburants detectes.
    ' X39 : filtre prix par carburants coches (CSV multi) ; "" / "(tous)" = tous
    Dim fuelFilter As String
    If filtFuel Then fuelFilter = selFuel Else fuelFilter = ""
    rPrice = BuildPriceBlockMerged(wsd, t2, rPriceCols, fuelFilter)
    rConso = BuildConsoBlock(gsT, wsd, selVeh, rConsoCols)
    rKit = rK
    rCoutKm = rCk
    rEcoDate = rEco
    rScatter = rSc

    ' -- bloc mensuel (trie) + CO2 cumule + objectif cumule --
    Dim keys() As String, k As Long
    Dim rw As Long: rw = 1
    Dim rb As Long: rb = 1
    If moisOrder.count > 0 Then
        ReDim keys(0 To moisOrder.count - 1)
        Dim kk As Variant: k = 0
        For Each kk In moisOrder.keys: keys(k) = CStr(kk): k = k + 1: Next kk
        TriStr keys
        Dim cibleMois As Double: cibleMois = co2Obj / 12
        For k = 0 To UBound(keys)
            rw = rw + 1
            wsd.Cells(rw, 1).value = MoisDate(keys(k))
            wsd.Cells(rw, 2).value = Round(NumDict(moisCost, keys(k)), 2)
            Dim cm As Double: cm = NumDict(moisCO2, keys(k))
            wsd.Cells(rw, 3).value = Round(cm, 1)
            ' W116 : cumul et objectif repartent de zero chaque 1er janvier (comme l'app)
            wsd.Cells(rw, 4).value = Round(CumulAnnee(moisCO2, keys(k)), 1)
            wsd.Cells(rw, 5).value = Round(cibleMois * CLng(Mid$(keys(k), 6, 2)), 1)
        Next k

        ' -- bloc budget 6 derniers mois --
        Dim startK As Long: startK = UBound(keys) - 5
        If startK < 0 Then startK = 0
        For k = startK To UBound(keys)
            rb = rb + 1
            wsd.Cells(rb, 19).value = MoisDate(keys(k))                    ' S
            wsd.Cells(rb, 20).value = Round(NumDict(moisCost, keys(k)), 2) ' T
            If budget > 0 Then wsd.Cells(rb, 21).value = budget            ' U
        Next k
    End If
    rMonth = rw
    rBudg = rb

    ' W116 : jauge CO2 annuelle = annee cible seule
    wsd.Range("Z1").value = "CO2 " & anneeCible
    wsd.Range("AA2").value = Round(CumulAnnee(moisCO2, anneeCible & "-12"), 0)

    ' ---- Comparaison vehicules (GS_Pleins) ----
    rVeh = BuildVehiculesBlock(gsT, wsd)

    ' ---- KPIs (annee cible) ----
    Dim topSt As String: topSt = TopKey(stationCnt)
    wsd.Range("W2").value = "Annee": wsd.Range("X2").value = anneeCible
    wsd.Range("W3").value = "Pleins": wsd.Range("X3").value = nbAnnee
    wsd.Range("W4").value = "Litres": wsd.Range("X4").value = Round(litresAnnee, 1)
    wsd.Range("W5").value = ChrW(8364) & " depenses": wsd.Range("X5").value = Round(coutAnnee, 0)
    wsd.Range("W6").value = "Km parcourus": wsd.Range("X6").value = Round(kmAnnee, 0)
    wsd.Range("W7").value = "Station preferee": wsd.Range("X7").value = topSt

    ' ---- X26 : jauge budget annuel (depense annee cible vs budget x 12) ----
    wsd.Range("AC1").value = "Budget " & anneeCible: wsd.Range("AD1").value = eu
    wsd.Range("AC2").value = "Depense": wsd.Range("AD2").value = Round(coutAnnee, 0)
    wsd.Range("AC3").value = "Objectif": wsd.Range("AD3").value = Round(budget * 12, 0)

    ' Format colonnes date
    wsd.Columns(12).NumberFormat = "dd/mm/yyyy"   ' conso
    wsd.Columns(39).NumberFormat = "dd/mm/yyyy"   ' X9 eco cumulee
    ' Abscisses mensuelles (gCost/gCo2 col A ; gBudget col S) : vraies dates, format FR MM/AAAA
    wsd.Columns(1).NumberFormat = "mm/yyyy"
    wsd.Columns(19).NumberFormat = "mm/yyyy"
End Sub


' Somme des mois de l'annee de "yyyy-mm", jusqu'a ce mois compris.
Private Function CumulAnnee(d As Object, ByVal mois As String) As Double
    Dim k As Variant
    For Each k In d.keys
        If Left$(k, 4) = Left$(mois, 4) And CStr(k) <= mois Then CumulAnnee = CumulAnnee + d(k)
    Next k
End Function


' Vraie date (1er du mois) a partir d'une cle de tri "yyyy-mm".
' Les cles restent triees en "yyyy-mm" (chronologique) ; on ecrit une Date
' explicite (pas une string coercee, locale-dependante) en col A/S : les axes
' mensuels gCost/gCo2/gBudget affichent MM/AAAA via TickLabels.NumberFormat.
Private Function MoisDate(ByVal k As String) As Date
    If Len(k) = 7 And Mid$(k, 5, 1) = "-" And IsNumeric(Left$(k, 4)) And IsNumeric(Mid$(k, 6, 2)) Then
        MoisDate = DateSerial(CInt(Left$(k, 4)), CInt(Mid$(k, 6, 2)), 1)
    End If
End Function


Public Sub EnsurePeriodNames(wsG As Worksheet)
    On Error Resume Next
    ThisWorkbook.names.Add name:="PERIODE_DEB", _
        RefersTo:="='" & wsG.name & "'!" & wsG.Range(CELL_PERDEB).Address
    ThisWorkbook.names.Add name:="PERIODE_FIN", _
        RefersTo:="='" & wsG.name & "'!" & wsG.Range(CELL_PERFIN).Address
    On Error GoTo 0
End Sub


Public Function KitCost(wsC As Worksheet) As Double
    Dim v As Double: v = 514.54
    On Error Resume Next
    If IsNumeric(wsC.Range("B6").value) Then
        If wsC.Range("B6").value > 0 Then v = CDbl(wsC.Range("B6").value)
    End If
    ' W116 : cout TOTAL de conversion (N11), comme la carte et la progression J13
    If IsNumeric(wsC.Range("N11").value) Then
        If wsC.Range("N11").value > 0 Then v = CDbl(wsC.Range("N11").value)
    End If
    On Error GoTo 0
    KitCost = v
End Function


Public Function EnsureDataSheet() As Worksheet
    Dim ws As Worksheet
    Set ws = SheetByName(WS_DATA)
    If ws Is Nothing Then
        Set ws = ThisWorkbook.Worksheets.Add(After:=ThisWorkbook.Sheets(ThisWorkbook.Sheets.count))
        ws.name = WS_DATA
    End If
    ws.visible = xlSheetVeryHidden
    Set EnsureDataSheet = ws
End Function


Public Function SheetByName(nm As String) As Worksheet
    On Error Resume Next
    Set SheetByName = ThisWorkbook.Worksheets(nm)
    On Error GoTo 0
End Function


Public Function LCIdx(lo As ListObject, nm As String) As Long
    On Error Resume Next
    LCIdx = lo.ListColumns(nm).Index
    On Error GoTo 0
End Function


Public Function NumOr0(v As Variant) As Double
    If IsNumeric(v) Then NumOr0 = CDbl(v) Else NumOr0 = 0
End Function


Public Function NumDict(d As Object, k As String) As Double
    If d.Exists(k) Then NumDict = d(k) Else NumDict = 0
End Function


Public Function FuelKey(T As String) As String
    Dim u As String: u = UCase$(Trim$(T))
    If InStr(u, "E85") > 0 Or InStr(u, "ETHANOL") > 0 Then
        FuelKey = "E85"
    ElseIf InStr(u, "GAZOLE") > 0 Or InStr(u, "DIESEL") > 0 Or InStr(u, "GASOIL") > 0 Then
        FuelKey = "GAZOLE"
    ElseIf InStr(u, "98") > 0 Then          ' C1 : SP98 / Super 98 / S98
        FuelKey = "SP98"
    ElseIf InStr(u, "E10") > 0 Then         ' teste avant 95 (un « SP95-E10 » = E10)
        FuelKey = "E10"
    ElseIf InStr(u, "95") > 0 Then          ' C1 : SP95 / Super 95 / S95
        FuelKey = "SP95"
    ElseIf InStr(u, "GPL") > 0 Then
        FuelKey = "GPLc"      ' W61 : coherent avec _PrixHistory / modPrixStation
    ElseIf Len(u) > 0 Then
        FuelKey = u      ' conserve le libelle brut (ex : "HVO", "GNV"?)
    End If
End Function


Private Function TopKey(d As Object) As String
    Dim best As String, bestN As Double, kv As Variant
    bestN = -1
    For Each kv In d.keys
        If d(kv) > bestN Then bestN = d(kv): best = CStr(kv)
    Next kv
    TopKey = best
End Function


Public Sub TriStr(arr() As String)
    Dim i As Long, j As Long, tmp As String
    For i = LBound(arr) To UBound(arr) - 1
        For j = i + 1 To UBound(arr)
            If arr(j) < arr(i) Then tmp = arr(i): arr(i) = arr(j): arr(j) = tmp
        Next j
    Next i
End Sub
