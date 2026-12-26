Attribute VB_Name = "modDashboardKPI"
' ============================================================
'  SUIVI CONSO CARBURANTS � KPI dynamiques du dashboard        v4.9.0.0
'
'  X32/X33 : moteur de calcul des 3 KPI de l'onglet � Graphiques �
'  (cartes dash_kpivalue de modDashboardGraphiques), FILTRES par
'  vehicule + carburant selectionnes :
'    � CONSO MOYENNE        (L/100 km)
'    � COUT AUX 100 KM      (EUR/100 km)
'    � ECONOMIES E85 vs SP98 (EUR, uniquement pertinent si carburant = E85)
'
'  Source : table � GS_Pleins � (colonnes Vehicule / Type / Km / Litres /
'  PrixL / SP98 station). Surconso E85 : � Suivi Carburant �!J7 (defaut 0.20),
'  alignee sur modGraphiques.
'
'  Defauts : vehicule + carburant du DERNIER plein (derniere date GS_Pleins).
'  Listes de choix : valeurs distinctes presentes dans GS_Pleins.
'
'  Expose :
'    � KPIVehiculeList / KPICarburantList  -> tableaux de choix (pour validation)
'    � KPIDefautVehicule / KPIDefautCarburant -> selection par defaut
'    � ComputeDashboardStats(veh, fuel, ds) -> remplit toutes les stats du dashboard
'  Tout est defensif (On Error) : si GS_Pleins manque, renvoie 0.
' ============================================================
Option Explicit

Private Const GS_SHEET As String = "GS_Pleins"
Private Const WS_CARB  As String = "Suivi Carburant"
Private Const DEFAULT_SURCONSO As Double = 0.2
' Constantes CO2 (alignees sur js/config.js et modGraphiques).
Private Const CO2_ESSENCE_PER_L As Double = 2.21
Private Const CO2_E85_PER_L     As Double = 1.105
Private Const CO2_GAZOLE_PER_L  As Double = 2.68   ' W89 : facteur diesel (mode GAZOLE)
Private Const DEFAULT_CONSO_DIESEL As Double = 5.5 ' L/100 km (repli berline)

' Valeur sentinelle � tous � (pas de filtre carburant).
Public Const KPI_TOUS As String = "(tous)"

' X37 : structure regroupant toutes les valeurs du tableau de bord (filtrees).
Public Type DashStats
    conso       As Double   ' L/100 km (filtre veh+fuel)
    coutKm100   As Double   ' EUR/100 km (filtre veh+fuel)
    co2         As Double   ' kg CO2 evite (lignes E85)
    co2Annee    As Double   ' kg CO2 evite sur l'annee du bilan (hors filtre Periode)
    annee       As Long     ' annee du bilan CO2
    nbPleins    As Long     ' nb pleins du perimetre (hors plein de reference)
    km          As Double   ' distance kmMax - kmMin
    litres      As Double   ' litres cumules (hors plein de reference)
    depense     As Double   ' EUR depenses (hors plein de reference)
    pctE85      As Double   ' part de pleins E85 (sur le veh, fraction 0..1)
    prixMoyen   As Double   ' EUR/L moyen du carburant filtre (E85 si tous)
    dateDernier As Date     ' date du dernier plein du perimetre
    stationTop  As String   ' station la plus frequentee (perimetre vehicule)
End Type

'------------------------------------------------------------
'  Acces a la table GS_Pleins
'------------------------------------------------------------
Private Function GSTable() As ListObject
    Dim ws As Worksheet
    On Error Resume Next
    Set ws = ThisWorkbook.Worksheets(GS_SHEET)
    On Error GoTo 0
    If ws Is Nothing Then Exit Function
    If ws.ListObjects.count = 0 Then Exit Function
    Set GSTable = ws.ListObjects(1)
End Function

Private Function ColIdx(lo As ListObject, nm As String) As Long
    On Error Resume Next
    ColIdx = lo.ListColumns(nm).Index
    On Error GoTo 0
End Function

Private Function Nz(v As Variant) As Double
    If IsNumeric(v) Then Nz = CDbl(v) Else Nz = 0
End Function

Public Function FuelKeyK(t As String) As String
    Dim u As String: u = UCase$(Trim$(t))
    If InStr(u, "E85") > 0 Or InStr(u, "ETHANOL") > 0 Then
        FuelKeyK = "E85"
    ElseIf InStr(u, "GAZOLE") > 0 Or InStr(u, "DIESEL") > 0 Or InStr(u, "GASOIL") > 0 Then
        FuelKeyK = "GAZOLE"
    ElseIf InStr(u, "98") > 0 Then
        FuelKeyK = "SP98"
    ElseIf InStr(u, "95") > 0 Or InStr(u, "E10") > 0 Then
        FuelKeyK = "SP95"
    ElseIf InStr(u, "GPL") > 0 Then
        FuelKeyK = "GPL"
    ElseIf Len(u) > 0 Then
        FuelKeyK = u
    End If
End Function

' Verifie si fk (cle normalisee) est dans la selection multi-carburant sel.
' sel peut etre "(tous)", une valeur simple, ou une liste "E85, SP95".
Public Function FuelInSel(ByVal fk As String, ByVal sel As String) As Boolean
    If Len(sel) = 0 Or sel = KPI_TOUS Then FuelInSel = True: Exit Function
    Dim parts() As String: parts = Split(sel, ",")
    Dim i As Long
    For i = 0 To UBound(parts)
        If StrComp(FuelKeyK(Trim(parts(i))), fk, vbTextCompare) = 0 Then
            FuelInSel = True: Exit Function
        End If
    Next i
End Function

' W116 : vehicule dans la selection ("(tous)", un nom, ou une liste "A,B").
Public Function VehInSel(ByVal v As String, ByVal sel As String) As Boolean
    If Len(Trim$(sel)) = 0 Or sel = KPI_TOUS Then VehInSel = True: Exit Function
    Dim parts() As String: parts = Split(sel, ",")
    Dim i As Long
    For i = 0 To UBound(parts)
        If StrComp(Trim$(parts(i)), Trim$(v), vbTextCompare) = 0 Then VehInSel = True: Exit Function
    Next i
End Function

' W116 : jour (serial entier) dans la periode ; borne a 0 = non bornee.
Public Function DansPeriode(ByVal jour As Double, ByVal perDeb As Double, ByVal perFin As Double) As Boolean
    If perDeb > 0 And jour < Int(perDeb) Then Exit Function
    If perFin > 0 And jour > Int(perFin) Then Exit Function
    DansPeriode = True
End Function

' Consommation L/100 km (methode full-to-full du dashboard). distKm <= 0 -> 0.
Public Function ConsoL100(ByVal litres As Double, ByVal distKm As Double) As Double
    If distKm > 0 Then ConsoL100 = litres / distKm * 100
End Function

Private Function surconso() As Double
    ' Surconso E85 (fraction, ex. 0.23) = "Suivi Carburant"!J8 ("Surconsommation E85 (%)").
    ' NB : J7 = "Conso E85 reference (km/L)" (~15) ; ne JAMAIS la lire comme surconso.
    ' Garde-fou : n'accepter qu'une fraction plausible (0 < x <= 1), sinon defaut 0.20.
    surconso = DEFAULT_SURCONSO
    On Error Resume Next
    Dim ws As Worksheet: Set ws = ThisWorkbook.Worksheets(WS_CARB)
    If Not ws Is Nothing Then
        If IsNumeric(ws.Range("J8").value) Then
            Dim v As Double: v = CDbl(ws.Range("J8").value)
            If v > 0 And v <= 1 Then surconso = v
        End If
    End If
    On Error GoTo 0
End Function

'------------------------------------------------------------
'  Listes de choix (valeurs distinctes presentes dans GS_Pleins)
'------------------------------------------------------------
Public Function KPIVehiculeList() As String()
    Dim out() As String, n As Long: n = 0
    ReDim out(0 To 0)
    Dim lo As ListObject: Set lo = GSTable()
    If lo Is Nothing Then KPIVehiculeList = out: Exit Function
    If lo.DataBodyRange Is Nothing Then KPIVehiculeList = out: Exit Function

    Dim ciVeh As Long: ciVeh = ColIdx(lo, "Vehicule")
    If ciVeh = 0 Then KPIVehiculeList = out: Exit Function

    Dim a As Variant: a = lo.DataBodyRange.value
    Dim seen As Object: Set seen = CreateObject("Scripting.Dictionary")
    seen.CompareMode = vbTextCompare
    Dim i As Long
    For i = 1 To UBound(a, 1)
        Dim v As String: v = Trim$(CStr(a(i, ciVeh)))
        If Len(v) > 0 And Not seen.Exists(v) Then
            seen(v) = True
            If n > UBound(out) Then ReDim Preserve out(0 To n)
            out(n) = v: n = n + 1
        End If
    Next i
    If n = 0 Then ReDim out(0 To 0) Else ReDim Preserve out(0 To n - 1)
    SortStr out
    KPIVehiculeList = out
End Function

Public Function KPICarburantList() As String()
    Dim out() As String, n As Long: n = 0
    ReDim out(0 To 0)
    Dim lo As ListObject: Set lo = GSTable()
    If lo Is Nothing Then KPICarburantList = out: Exit Function
    If lo.DataBodyRange Is Nothing Then KPICarburantList = out: Exit Function

    Dim ciType As Long: ciType = ColIdx(lo, "Type")
    If ciType = 0 Then KPICarburantList = out: Exit Function

    Dim a As Variant: a = lo.DataBodyRange.value
    Dim seen As Object: Set seen = CreateObject("Scripting.Dictionary")
    Dim i As Long
    For i = 1 To UBound(a, 1)
        Dim fk As String: fk = FuelKeyK(CStr(a(i, ciType)))
        If Len(fk) > 0 And Not seen.Exists(fk) Then
            seen(fk) = True
            If n > UBound(out) Then ReDim Preserve out(0 To n)
            out(n) = fk: n = n + 1
        End If
    Next i
    If n = 0 Then ReDim out(0 To 0) Else ReDim Preserve out(0 To n - 1)
    SortStr out
    KPICarburantList = out
End Function

'------------------------------------------------------------
'  Selection par defaut = dernier plein (derniere date GS_Pleins)
'------------------------------------------------------------
Private Sub DernierPlein(ByRef veh As String, ByRef fuel As String)
    veh = "": fuel = ""
    Dim lo As ListObject: Set lo = GSTable()
    If lo Is Nothing Then Exit Sub
    If lo.DataBodyRange Is Nothing Then Exit Sub

    Dim ciDate As Long, ciVeh As Long, ciType As Long
    ciDate = ColIdx(lo, "Date")
    ciVeh = ColIdx(lo, "Vehicule")
    ciType = ColIdx(lo, "Type")

    Dim a As Variant: a = lo.DataBodyRange.value
    Dim i As Long, bestRow As Long: bestRow = 0
    Dim bestDate As Date: bestDate = DateSerial(1900, 1, 1)
    For i = 1 To UBound(a, 1)
        If ciDate > 0 Then
            If IsDate(a(i, ciDate)) Then
                If CDate(a(i, ciDate)) >= bestDate Then
                    bestDate = CDate(a(i, ciDate)): bestRow = i
                End If
            End If
        End If
    Next i
    If bestRow = 0 Then bestRow = UBound(a, 1)   ' repli : derniere ligne
    If bestRow >= 1 Then
        If ciVeh > 0 Then veh = Trim$(CStr(a(bestRow, ciVeh)))
        If ciType > 0 Then fuel = FuelKeyK(CStr(a(bestRow, ciType)))
    End If
End Sub

Public Function KPIDefautVehicule() As String
    Dim v As String, f As String
    DernierPlein v, f
    KPIDefautVehicule = v
End Function

Public Function KPIDefautCarburant() As String
    Dim v As String, f As String
    DernierPlein v, f
    KPIDefautCarburant = f
End Function

'------------------------------------------------------------
'  X37 � STATISTIQUES COMPLETES DU DASHBOARD (filtrees veh/fuel)
'  Regroupe en une passe toutes les valeurs affichees par le
'  tableau de bord (KPI + bandeau meta + fusion ancien dashboard),
'  pour DECOUPLER le dashboard de l'ancien onglet "Tableau de bord".
'  Methode conso/cout : full-to-full (exclut le plein de reference),
'  (Type DashStats + constantes CO2 declares en tete.)
'------------------------------------------------------------
' W89 : carburant de reference courant (N12 : SP98/SP95/E10 ou GAZOLE).
Private Function CarburantRef() As String
    CarburantRef = "SP98"
    On Error Resume Next
    Dim ws As Worksheet: Set ws = ThisWorkbook.Worksheets(WS_CARB)
    If Not ws Is Nothing Then
        Dim s As String: s = Trim$(CStr(ws.Range("N12").value))
        If Len(s) > 0 Then CarburantRef = UCase$(s)
    End If
    On Error GoTo 0
End Function

' W89 : conso diesel EFFECTIVE de reference (R15, Name CONSO_DIESEL_REF),
' mesuree/repli posee par modRentabilite ; defaut berline si absente.
Private Function ConsoDieselRef() As Double
    ConsoDieselRef = DEFAULT_CONSO_DIESEL
    On Error Resume Next
    Dim ws As Worksheet: Set ws = ThisWorkbook.Worksheets(WS_CARB)
    If Not ws Is Nothing Then
        If IsNumeric(ws.Range("R15").value) Then
            Dim v As Double: v = CDbl(ws.Range("R15").value)
            If v > 0 Then ConsoDieselRef = v
        End If
    End If
    On Error GoTo 0
End Function

' W89 : conso E85 de reference = conso S98 ref (B7) * (1 + surconso).
Private Function ConsoE85Ref(ByVal sc As Double) As Double
    ConsoE85Ref = 0
    On Error Resume Next
    Dim ws As Worksheet: Set ws = ThisWorkbook.Worksheets(WS_CARB)
    If Not ws Is Nothing Then
        If IsNumeric(ws.Range("B7").value) Then
            Dim b7 As Double: b7 = CDbl(ws.Range("B7").value)
            If b7 > 0 Then ConsoE85Ref = b7 * (1 + sc)
        End If
    End If
    On Error GoTo 0
End Function

' W116 : perDeb / perFin = filtre Periode (serial du jour ; 0 = non borne).
'  anneeSel = annee du bilan CO2 (0 = annee du dernier plein du vehicule).
Public Sub ComputeDashboardStats(ByVal veh As String, ByVal fuel As String, _
                                 ByRef ds As DashStats, _
                                 Optional ByVal perDeb As Double = 0, _
                                 Optional ByVal perFin As Double = 0, _
                                 Optional ByVal anneeSel As Long = 0)
    Dim zeroDs As DashStats: ds = zeroDs
    On Error GoTo EH

    Dim lo As ListObject: Set lo = GSTable()
    If lo Is Nothing Then Exit Sub
    If lo.DataBodyRange Is Nothing Then Exit Sub

    Dim ciVeh As Long, ciType As Long, ciKm As Long, ciLit As Long, ciPrix As Long, ciDate As Long, ciStation As Long
    ciVeh = ColIdx(lo, "Vehicule")
    ciType = ColIdx(lo, "Type")
    ciKm = ColIdx(lo, "Km")
    ciLit = ColIdx(lo, "Litres")
    ciPrix = ColIdx(lo, "PrixL")
    ciDate = ColIdx(lo, "Date")
    ciStation = ColIdx(lo, "Station essence")
    If ciKm = 0 Or ciLit = 0 Then Exit Sub

    Dim filtFuel As Boolean: filtFuel = (Len(fuel) > 0 And fuel <> KPI_TOUS)
    Dim sc As Double: sc = surconso()

    ' W89 : modele de reference pour le CO2 evite (essence ou diesel selon N12).
    '   litres reference equivalents = li * ratioConso ; CO2 evite = refEq * co2Ref - li * CO2_E85.
    '   essence : ratioConso = 1/(1+surconso), co2Ref = 2,21 (identique a l'existant) ;
    '   diesel  : ratioConso = consoDiesel/consoE85, co2Ref = 2,68.
    Dim ratioConso As Double, co2RefPerL As Double
    If CarburantRef() = "GAZOLE" Then
        Dim cE85 As Double: cE85 = ConsoE85Ref(sc)
        ratioConso = IIf(cE85 > 0, ConsoDieselRef() / cE85, 0)
        co2RefPerL = CO2_GAZOLE_PER_L
    Else
        ratioConso = 1 / (1 + sc)
        co2RefPerL = CO2_ESSENCE_PER_L
    End If

    Dim a As Variant: a = lo.DataBodyRange.value
    Dim i As Long

    ' --- perimetre VEHICULE (%E85, prix moyen, dernier plein, station, CO2 annuel) ---
    Dim nVeh As Long, nE85 As Long
    Dim sumPrix As Double, nPrix As Long
    Dim dLast As Date: dLast = DateSerial(1900, 1, 1)
    Dim stationCnt As Object: Set stationCnt = CreateObject("Scripting.Dictionary")
    stationCnt.CompareMode = vbTextCompare
    Dim co2An As Object: Set co2An = CreateObject("Scripting.Dictionary")

    ' --- perimetre VEHICULE+CARBURANT : bornes km de chaque vehicule ---
    ' Plein de reference = dernier plein AVANT la periode ; a defaut, le premier
    ' de la periode, dont les litres ont servi avant et ne sont pas comptes.
    Dim kmAvant As Object: Set kmAvant = CreateObject("Scripting.Dictionary")
    Dim kmMin As Object: Set kmMin = CreateObject("Scripting.Dictionary")
    Dim kmMax As Object: Set kmMax = CreateObject("Scripting.Dictionary")

    Dim v As String, fk As String, jour As Double, dansPer As Boolean
    Dim km As Double, li As Double, co2 As Double, anMax As Long
    Dim passe As Long
    For passe = 1 To 2
        For i = 1 To UBound(a, 1)
            v = "": fk = "": jour = 0
            If ciVeh > 0 Then v = Trim$(CStr(a(i, ciVeh)))
            If Not VehInSel(v, veh) Then GoTo NX
            If ciType > 0 Then fk = FuelKeyK(CStr(a(i, ciType)))
            If ciDate > 0 Then If IsDate(a(i, ciDate)) Then jour = Int(CDbl(CDate(a(i, ciDate))))
            dansPer = DansPeriode(jour, perDeb, perFin)
            km = Nz(a(i, ciKm)): li = Nz(a(i, ciLit))
            co2 = 0
            If fk = "E85" Then co2 = li * ratioConso * co2RefPerL - li * CO2_E85_PER_L

            If passe = 1 Then
                If jour > 0 Then
                    co2An(CLng(Year(jour))) = co2An(CLng(Year(jour))) + co2
                    If Year(jour) > anMax Then anMax = Year(jour)
                End If
                If dansPer Then
                    nVeh = nVeh + 1
                    If fk = "E85" Then nE85 = nE85 + 1
                    ' prix moyen : carburant filtre, sinon E85 par defaut
                    If FuelInSel(fk, IIf(filtFuel, fuel, "E85")) And ciPrix > 0 Then
                        If Nz(a(i, ciPrix)) > 0 Then sumPrix = sumPrix + Nz(a(i, ciPrix)): nPrix = nPrix + 1
                    End If
                    If jour > CDbl(dLast) Then dLast = CDate(jour)
                    If ciStation > 0 Then
                        Dim stv As String: stv = Trim$(CStr(a(i, ciStation)))
                        If Len(stv) > 0 Then stationCnt(stv) = stationCnt(stv) + 1
                    End If
                End If
            End If

            If filtFuel Then If Not FuelInSel(fk, fuel) Then GoTo NX
            If passe = 1 Then
                If km > 0 Then
                    If dansPer Then
                        If Not kmMin.Exists(v) Then kmMin(v) = km: kmMax(v) = km
                        If km < kmMin(v) Then kmMin(v) = km
                        If km > kmMax(v) Then kmMax(v) = km
                    ElseIf perDeb > 0 And jour > 0 And jour < perDeb Then
                        If km > kmAvant(v) Then kmAvant(v) = km
                    End If
                End If
            ElseIf dansPer Then
                ds.co2 = ds.co2 + co2
                If kmMin.Exists(v) And Not kmAvant.Exists(v) Then If km = kmMin(v) Then GoTo NX
                ds.litres = ds.litres + li
                ' W73 : cout reel (col 20) si saisi, sinon litres * prix
                Dim ctD As Double: ctD = 0
                If UBound(a, 2) >= 20 Then If IsNumeric(a(i, 20)) Then ctD = CDbl(a(i, 20))
                If ctD <= 0 And ciPrix > 0 Then ctD = li * Nz(a(i, ciPrix))
                ds.depense = ds.depense + ctD
                ds.nbPleins = ds.nbPleins + 1
            End If
NX:
        Next i
    Next passe

    Dim kv As Variant
    For Each kv In kmMax.keys
        If kmAvant.Exists(kv) Then
            If kmMax(kv) > kmAvant(kv) Then ds.km = ds.km + kmMax(kv) - kmAvant(kv)
        Else
            ds.km = ds.km + kmMax(kv) - kmMin(kv)
        End If
    Next kv

    ds.annee = IIf(anneeSel > 0, anneeSel, anMax)
    If co2An.Exists(ds.annee) Then ds.co2Annee = co2An(ds.annee)

    ' Conso et cout aux 100 km : mesures "plein a plein" (modConso), par carburant brule.
    Dim m As Variant: m = modConso.MesuresGS()
    If IsArray(m) Then
        Dim sL As Double, sK As Double, sCoutMes As Double
        For i = 1 To UBound(m, 1)
            If m(i, modConso.MC_CONSO) > 0 Then
                If ciVeh > 0 Then If Not VehInSel(CStr(a(i, ciVeh)), veh) Then GoTo MNX
                If ciDate > 0 Then
                    jour = 0
                    If IsDate(a(i, ciDate)) Then jour = Int(CDbl(CDate(a(i, ciDate))))
                    If Not DansPeriode(jour, perDeb, perFin) Then GoTo MNX
                End If
                If filtFuel Then If Not FuelInSel(FuelKeyK(CStr(m(i, modConso.MC_CARB))), fuel) Then GoTo MNX
                sL = sL + m(i, modConso.MC_LITRES)
                sK = sK + m(i, modConso.MC_KM)
                sCoutMes = sCoutMes + m(i, modConso.MC_COUT)
            End If
MNX:
        Next i
        ds.conso = ConsoL100(sL, sK)
        If sK > 0 Then ds.coutKm100 = sCoutMes / sK * 100
    End If
    If nVeh > 0 Then ds.pctE85 = nE85 / nVeh
    If nPrix > 0 Then ds.prixMoyen = sumPrix / nPrix
    If dLast > DateSerial(1900, 1, 1) Then ds.dateDernier = dLast
    ' station la plus fr�quent�e (p�rim�tre v�hicule)
    Dim bestSt As String, bestN As Double, kSt As Variant
    bestN = -1
    For Each kSt In stationCnt.keys
        If stationCnt(kSt) > bestN Then bestN = stationCnt(kSt): bestSt = CStr(kSt)
    Next kSt
    ds.stationTop = bestSt
    Exit Sub
EH:
    Dim e As DashStats: ds = e
End Sub


'------------------------------------------------------------
'  Tri simple (bulle) d'un tableau de chaines
'------------------------------------------------------------
Private Sub SortStr(arr() As String)
    On Error Resume Next
    Dim i As Long, j As Long, tmp As String
    For i = LBound(arr) To UBound(arr) - 1
        For j = i + 1 To UBound(arr)
            If arr(j) < arr(i) Then tmp = arr(i): arr(i) = arr(j): arr(j) = tmp
        Next j
    Next i
End Sub


