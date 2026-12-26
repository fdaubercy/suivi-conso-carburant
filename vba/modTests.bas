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
'    modDashboardKPI.VehInSel / DansPeriode, modCouverture (W116)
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
    Test_Selection
    Test_Amorti
    Test_Couverture
    Test_Courbe
    Test_Durees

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

' ---------- W116 ----------
Private Sub Test_Selection()
    ChkB "VehInSel tous", modDashboardKPI.VehInSel("Z900", "(tous)"), True
    ChkB "VehInSel liste", modDashboardKPI.VehInSel("Z900", "Clio, Z900"), True
    ChkB "VehInSel autre", modDashboardKPI.VehInSel("Z900", "Clio"), False
    ChkB "DansPeriode non bornee", modDashboardKPI.DansPeriode(100, 0, 0), True
    ChkB "DansPeriode bornes incluses", modDashboardKPI.DansPeriode(100, 100, 100.5), True
    ChkB "DansPeriode avant", modDashboardKPI.DansPeriode(99, 100, 0), False
    ChkB "DansPeriode apres", modDashboardKPI.DansPeriode(101, 0, 100), False
End Sub

' Trois pleins E85 a 10 EUR d'economie (lignes dans le desordre), un SP98 au milieu.
Private Sub Test_Amorti()
    ChkS "Amorti au 2e plein", AmortiCas("date", "Z900", 20), CStr(CDbl(DateSerial(2026, 1, 15)))
    ChkS "Amorti km", AmortiCas("km", "Z900", 20), "1200"
    ChkS "Amorti cout nul : 1er plein", AmortiCas("km", "Z900", 0), "1000"
    ChkS "Amorti pas encore", AmortiCas("date", "Z900", 31), ""
    ChkS "Amorti autre vehicule", AmortiCas("date", "Clio", 0), ""
End Sub

Private Function AmortiCas(ByVal quoi As String, ByVal vehicule As String, ByVal coutTotal As Double) As String
    Dim t(1 To 4, 1 To 1) As Variant, v(1 To 4, 1 To 1) As Variant, d(1 To 4, 1 To 1) As Variant
    Dim k(1 To 4, 1 To 1) As Variant, e(1 To 4, 1 To 1) As Variant, c(1 To 4, 1 To 1) As Variant
    Dim i As Long
    For i = 1 To 4
        t(i, 1) = "SuperEthanol E85": v(i, 1) = "Z900": e(i, 1) = 25: c(i, 1) = 15
    Next i
    d(1, 1) = DateSerial(2026, 1, 1): k(1, 1) = 1000
    d(2, 1) = DateSerial(2026, 1, 22): k(2, 1) = 1400
    d(3, 1) = DateSerial(2026, 1, 15): k(3, 1) = 1200
    d(4, 1) = DateSerial(2026, 1, 8): k(4, 1) = 1100
    t(4, 1) = "Super 98": e(4, 1) = ""
    AmortiCas = CStr(modCouverture.AMORTI_LE(quoi, t, v, d, k, e, c, vehicule, coutTotal))
End Function

' Memes regles que tests/couverture.test.js.
Private Sub Test_Couverture()
    Dim b As BilanE85
    b.brute = 400: b.conversion = 500: b.courant = 300
    modCouverture.CompleterBilan b, 100, 10
    ChkD "Couverture frais", b.frais, 800
    ChkD "Couverture pct", b.pct, 0.5
    ChkD "Couverture solde", b.solde, -400
    ChkD "Bilan reste a amortir", b.reste, 100
    ChkD "Rythme economie", b.ecoMois, 40
    ChkD "Rythme depenses", b.courantMois, 10

    Dim n As BilanE85
    n.brute = -50: n.conversion = 500
    modCouverture.CompleterBilan n, 0, 1
    ChkD "Economie negative : 0 %", n.pct, 0
    ChkD "Economie negative : reste", n.reste, 550
    ChkB "Recul insuffisant : pas de rythme", n.aRythme, False

    ChkB "Categorie Entretien E85", modCouverture.EstDepenseE85("Entretien E85"), True
    ChkB "Categorie Entretien", modCouverture.EstDepenseE85("Entretien"), False
End Sub

' W125 : courbe monotone (passe par les releves, ne depasse jamais).
Private Sub Test_Courbe()
    Dim x(1 To 5) As Double, y(1 To 5) As Double, m() As Double
    x(1) = 0: x(2) = 2: x(3) = 3: x(4) = 7: x(5) = 10
    y(1) = 5: y(2) = 9: y(3) = 9: y(4) = 6: y(5) = 20
    modTableauPro.PentesMonotones x, y, 5, m
    Dim i As Long, q As Double, v As Double, ok As Boolean, sage As Boolean
    ok = True: sage = True
    For i = 1 To 5
        If Abs(modTableauPro.EvalCourbe(x, y, m, 5, x(i), True) - y(i)) > 0.000001 Then ok = False
    Next i
    For i = 1 To 4
        For q = 0.1 To 0.95 Step 0.1
            v = modTableauPro.EvalCourbe(x, y, m, 5, x(i) + q * (x(i + 1) - x(i)), True)
            If v < Application.Min(y(i), y(i + 1)) - 0.000001 Or v > Application.Max(y(i), y(i + 1)) + 0.000001 Then sage = False
        Next q
    Next i
    ChkB "Courbe : passe par les releves", ok, True
    ChkB "Courbe : ne depasse jamais", sage, True
    ChkD "Courbe brute : droite", modTableauPro.EvalCourbe(x, y, m, 5, 1, False), 7
    ChkD "Un seul releve", modTableauPro.EvalCourbe(x, y, m, 1, 4, True), 5
End Sub

' W125 : durees, regroupements, axes et date de couverture des frais.
Private Sub Test_Durees()
    Dim d1 As Double, d2 As Double, a As Double, z As Double
    a = CDbl(DateSerial(2026, 1, 10)): z = CDbl(DateSerial(2026, 12, 26))
    modTableauPro.BornesDuree "3", a, z, d1, d2
    ChkDate "Duree 3 mois : debut", CDate(d1), DateSerial(2026, 9, 26)
    ChkDate "Duree 3 mois : fin", CDate(d2), DateSerial(2026, 12, 26)
    modTableauPro.BornesDuree "12", a, z, d1, d2
    ChkDate "Duree 12 mois : pas avant le 1er plein", CDate(d1), DateSerial(2026, 1, 10)
    modTableauPro.BornesDuree "0", a, z, d1, d2
    ChkDate "Duree Tout", CDate(d1), DateSerial(2026, 1, 10)

    ChkDate "Semaine : lundi", CDate(modTableauPro.DebutGroupe(z, "S")), DateSerial(2026, 12, 21)
    ChkDate "Mois : le 1er", CDate(modTableauPro.DebutGroupe(z, "M")), DateSerial(2026, 12, 1)
    ChkDate "Annee : 1er janvier", CDate(modTableauPro.DebutGroupe(z, "A")), DateSerial(2026, 1, 1)

    Dim p1 As Double, p2 As Double
    ChkB "Periode precedente : couverte", modTableauPro.CalculerPeriodes("3", a, z, 0, 0, d1, d2, p1, p2), True
    ChkDate "Periode precedente : debut", CDate(p1), DateSerial(2026, 6, 25)
    ChkDate "Periode precedente : fin", CDate(p2), DateSerial(2026, 9, 25)
    ChkB "Periode precedente : absente", modTableauPro.CalculerPeriodes("6", a, z, 0, 0, d1, d2, p1, p2), False
    modTableauPro.CalculerPeriodes "X", a, z, a + 100, a + 109, d1, d2, p1, p2
    ChkD "Periode libre : meme longueur", p2 - p1, 9

    modTableauPro.BornesAxe 0.717, 0.849, 0.05, d1, d2
    ChkD "Axe prix bas", d1, 0.7
    ChkD "Axe prix haut", d2, 0.9

    Dim b As BilanE85
    b.brute = 600: b.conversion = 500: b.courant = 300
    modCouverture.CompleterBilan b, 100, 6
    ChkD "Couverture : 200 / (100 - 16,67) mois", modCouverture.MoisCouverture(b), 2.4
    b.courantMois = 120
    ChkD "Couverture : jamais a ce rythme", modCouverture.MoisCouverture(b), -1
    b.solde = 10
    ChkD "Couverture : deja faite", modCouverture.MoisCouverture(b), 0
End Sub
