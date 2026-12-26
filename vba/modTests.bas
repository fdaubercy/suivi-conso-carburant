Attribute VB_Name = "modTests"
' ============================================================
'  modTests - Tests unitaires des fonctions pures VBA (X45)
' ============================================================
'  Verrouille les regressions de calcul (bug date 6 sept/9 juin de
'  v5.12.0.0, cout plein, cle carburant, conso L/100 km). Aucune
'  couverture VBA cote Vitest (JS seul) : ce module s'execute EN LOCAL
'  dans Excel (VBA ne tourne pas en CI headless).
'
'  Lancer : Alt+F8 -> RunAllTests  (resultat en barre d'etat + fenetre
'  Execution/Debug). Le module est versionne dans vba/ ; le job CI
'  check_vba_drift garantit sa presence et sa coherence avec le classeur.
'
'  Fonctions couvertes (rendues Public pour permettre le test) :
'    modDashboardKPI.FuelKeyK / FuelInSel / ConsoL100
'    modPrixStation.FuelKeyP
'    ModuleImportGS.ParseGoogleDate
'    modHistorique.CoutPlein
'    modConso.MesuresConso (cas partages avec l'app et le script Google)
' ============================================================
Option Explicit

Private mPass As Long
Private mFail As Long
Private mLog As String

' Point d'entree : execute tous les tests, renvoie et affiche le bilan.
Public Function RunAllTests() As String
    mPass = 0: mFail = 0: mLog = ""

    Test_FuelKeyK
    Test_FuelInSel
    Test_FuelKeyP
    Test_ParseGoogleDate
    Test_CoutPlein
    Test_ConsoL100
    Test_Mesures

    Dim total As Long: total = mPass + mFail
    Dim summary As String
    summary = "modTests : " & mPass & "/" & total & " OK"
    If mFail > 0 Then summary = summary & "  --  " & mFail & " ECHEC(S)"

    Debug.Print String(52, "=")
    Debug.Print mLog;
    Debug.Print summary
    On Error Resume Next
    Application.StatusBar = summary
    On Error GoTo 0
    RunAllTests = summary
End Function

' ---------- mini-framework d'assertions ----------
Private Sub Pass(ByVal nm As String)
    mPass = mPass + 1
    mLog = mLog & "  [OK]   " & nm & vbLf
End Sub

Private Sub Fail(ByVal nm As String, ByVal got As String, ByVal exp As String)
    mFail = mFail + 1
    mLog = mLog & "  [KO]   " & nm & " : obtenu=[" & got & "] attendu=[" & exp & "]" & vbLf
End Sub

Private Sub ChkS(ByVal nm As String, ByVal got As String, ByVal exp As String)
    If got = exp Then Pass nm Else Fail nm, got, exp
End Sub

Private Sub ChkB(ByVal nm As String, ByVal got As Boolean, ByVal exp As Boolean)
    If got = exp Then Pass nm Else Fail nm, CStr(got), CStr(exp)
End Sub

Private Sub ChkD(ByVal nm As String, ByVal got As Double, ByVal exp As Double)
    If Abs(got - exp) < 0.0001 Then Pass nm Else Fail nm, Format$(got, "0.####"), Format$(exp, "0.####")
End Sub

Private Sub ChkDate(ByVal nm As String, ByVal got As Date, ByVal exp As Date)
    If got = exp Then Pass nm Else Fail nm, Format$(got, "yyyy-mm-dd"), Format$(exp, "yyyy-mm-dd")
End Sub

' ---------- tests ----------
Private Sub Test_FuelKeyK()
    ChkS "FuelKeyK E85", modDashboardKPI.FuelKeyK("Superethanol E85"), "E85"
    ChkS "FuelKeyK ethanol", modDashboardKPI.FuelKeyK("ethanol"), "E85"
    ChkS "FuelKeyK gazole", modDashboardKPI.FuelKeyK("Gazole"), "GAZOLE"
    ChkS "FuelKeyK diesel", modDashboardKPI.FuelKeyK("Diesel B7"), "GAZOLE"
    ChkS "FuelKeyK SP98", modDashboardKPI.FuelKeyK("SP98"), "SP98"
    ChkS "FuelKeyK SP95", modDashboardKPI.FuelKeyK("SP95"), "SP95"
    ChkS "FuelKeyK E10 -> SP95", modDashboardKPI.FuelKeyK("E10"), "SP95"
    ChkS "FuelKeyK GPL", modDashboardKPI.FuelKeyK("GPL"), "GPL"
End Sub

Private Sub Test_FuelInSel()
    ChkB "FuelInSel (tous)", modDashboardKPI.FuelInSel("E85", "(tous)"), True
    ChkB "FuelInSel vide", modDashboardKPI.FuelInSel("E85", ""), True
    ChkB "FuelInSel simple ok", modDashboardKPI.FuelInSel("E85", "E85"), True
    ChkB "FuelInSel simple non", modDashboardKPI.FuelInSel("SP98", "E85"), False
    ChkB "FuelInSel liste ok", modDashboardKPI.FuelInSel("SP95", "E85, SP95"), True
    ChkB "FuelInSel liste non", modDashboardKPI.FuelInSel("GAZOLE", "E85, SP95"), False
End Sub

Private Sub Test_FuelKeyP()
    ChkS "FuelKeyP E85", modPrixStation.FuelKeyP("E85"), "E85"
    ChkS "FuelKeyP gazole", modPrixStation.FuelKeyP("Gazole"), "GAZOLE"
    ChkS "FuelKeyP SP98", modPrixStation.FuelKeyP("SP98"), "SP98"
    ChkS "FuelKeyP E10 avant SP95", modPrixStation.FuelKeyP("SP95-E10"), "E10"
    ChkS "FuelKeyP SP95", modPrixStation.FuelKeyP("SP95"), "SP95"
    ChkS "FuelKeyP GPLc", modPrixStation.FuelKeyP("GPL"), "GPLc"
End Sub

Private Sub Test_ParseGoogleDate()
    ChkDate "PGD ISO", ModuleImportGS.ParseGoogleDate("2026-05-24"), DateSerial(2026, 5, 24)
    ChkDate "PGD ISO+heure", ModuleImportGS.ParseGoogleDate("2026-05-24T00:00:00"), DateSerial(2026, 5, 24)
    ChkDate "PGD US m/j/a", ModuleImportGS.ParseGoogleDate("5/22/2026"), DateSerial(2026, 5, 22)
    ChkDate "PGD FR j/m/a (jour>12)", ModuleImportGS.ParseGoogleDate("24/05/2026"), DateSerial(2026, 5, 24)
    ChkDate "PGD vide -> 1900", ModuleImportGS.ParseGoogleDate(""), DateSerial(1900, 1, 1)
End Sub

Private Sub Test_CoutPlein()
    ChkD "CoutPlein litres*prix", CDbl(modHistorique.CoutPlein(40, 0.85)), 34#
    ChkD "CoutPlein cout saisi prioritaire", CDbl(modHistorique.CoutPlein(40, 0.85, 30)), 30#
    ChkD "CoutPlein cout<=0 -> l*p", CDbl(modHistorique.CoutPlein(40, 0.85, 0)), 34#
    ChkS "CoutPlein non numerique -> vide", CStr(modHistorique.CoutPlein("x", "y")), ""
End Sub

Private Sub Test_ConsoL100()
    ChkD "ConsoL100 40L/500km", modDashboardKPI.ConsoL100(40, 500), 8#
    ChkD "ConsoL100 45L/600km", modDashboardKPI.ConsoL100(45, 600), 7.5
    ChkD "ConsoL100 dist=0 -> 0", modDashboardKPI.ConsoL100(40, 0), 0#
End Sub

' W111 : memes cas que tests/fixtures/conso-cas.json (app et script Google).
' Un plein = date;type;km;litres;partiel   une mesure = carburant;litres;km;conso
Private Sub Test_Mesures()
    ChkMesures "plein a plein simple", _
        "2026-01-01;E85;1000;15;|2026-01-08;E85;1200;14;|2026-01-15;E85;1400;12;", _
        "E85;14;200;7|E85;12;200;6"
    ChkMesures "le plein partiel est compte dans la mesure suivante", _
        "2026-01-01;E85;1000;15;|2026-01-08;E85;1200;5;Oui|2026-01-15;E85;1400;23;", _
        "E85;28;400;7"
    ChkMesures "partiel d'un autre carburant : mesure mixte, hors moyennes par carburant", _
        "2026-01-01;E85;1000;15;|2026-01-08;Super 98;1200;5;Oui|2026-01-15;E85;1400;23;|2026-01-22;E85;1600;14;", _
        "MIXTE;28;400;7|E85;14;200;7"
    ChkMesures "la conso revient au carburant brule, pas au carburant ajoute", _
        "2026-01-01;Super 98;1000;15;|2026-01-08;E85;1200;11;|2026-01-15;E85;1400;14;", _
        "SP98;11;200;5.5|E85;14;200;7"
    ChkMesures "moyenne ponderee par les km", _
        "2026-01-01;E85;1000;15;|2026-01-08;E85;1100;10;|2026-01-15;E85;1400;18;", _
        "E85;10;100;10|E85;18;300;6"
    ChkMesures "plein sans kilometrage : ses litres restent comptes", _
        "2026-01-01;E85;1000;15;|2026-01-08;E85;0;10;|2026-01-15;E85;1400;18;", _
        "E85;28;400;7"
    ChkMesures "compteur en arriere puis reprise", _
        "2026-01-01;E85;5000;15;|2026-01-08;E85;100;14;|2026-01-15;E85;300;14;", _
        "E85;14;200;7"
    ChkMesures "mesure aberrante ecartee", _
        "2026-01-01;E85;1000;15;|2026-01-02;E85;1005;40;|2026-01-15;E85;1205;14;", _
        "E85;14;200;7"
    ChkMesures "partiel avant le premier plein complet, et partiel final : aucune mesure", _
        "2026-01-01;E85;900;5;Oui|2026-01-08;E85;1000;14;|2026-01-15;E85;1200;5;Oui", _
        ""
End Sub

Private Sub ChkMesures(ByVal nm As String, ByVal pleins As String, ByVal attendu As String)
    Dim l() As String: l = Split(pleins, "|")
    Dim n As Long: n = UBound(l) + 1
    Dim ve() As Variant, da() As Variant, ty() As Variant, k() As Variant
    Dim li() As Variant, pa() As Variant, pr() As Variant
    ReDim ve(1 To n, 1 To 1): ReDim da(1 To n, 1 To 1): ReDim ty(1 To n, 1 To 1)
    ReDim k(1 To n, 1 To 1): ReDim li(1 To n, 1 To 1)
    ReDim pa(1 To n, 1 To 1): ReDim pr(1 To n, 1 To 1)
    Dim i As Long, c() As String
    For i = 1 To n
        c = Split(l(i - 1), ";")
        ve(i, 1) = "Z900": ty(i, 1) = c(1): pa(i, 1) = c(4): pr(i, 1) = 1
        k(i, 1) = Val(c(2)): li(i, 1) = Val(c(3))
        da(i, 1) = DateSerial(CInt(Left$(c(0), 4)), CInt(Mid$(c(0), 6, 2)), CInt(Mid$(c(0), 9, 2)))
    Next i
    Dim m As Variant: m = modConso.MesuresConso(ve, da, ty, k, li, pa, pr)
    Dim got As String
    For i = 1 To n
        If m(i, modConso.MC_CONSO) > 0 Then
            If Len(got) > 0 Then got = got & "|"
            got = got & m(i, modConso.MC_CARB) & ";" & m(i, modConso.MC_LITRES) & ";" & _
                  m(i, modConso.MC_KM) & ";" & Trim$(Str$(Round(m(i, modConso.MC_CONSO), 6)))
        End If
    Next i
    ChkS "Mesures " & nm, got, attendu
End Sub
