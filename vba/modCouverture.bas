Attribute VB_Name = "modCouverture"
' ============================================================
'  modCouverture - Bilan de la conversion E85 et frais couverts (W116)
' ============================================================
'  Pendant Excel de js/couverture.js (W115), pour le vehicule analyse
'  ("Suivi Carburant"!B3) :
'    - bilan : economie brute, nette, reste a amortir, date d'amortissement ;
'    - couverture : economie E85 / (conversion + depenses courantes), hors
'      carburant, avec les deux rythmes mensuels depuis le 1er plein E85.
'  L'economie et le cout de conversion sont LUS dans les cellules B11 / N11 /
'  J11 : aucune regle de calcul n'est recopiee ici.
'
'  Fonction de feuille : AMORTI_LE (date ou km du plein qui a fini d'amortir).
' ============================================================
Option Explicit

Private Const WS_SUIVI As String = "Suivi Carburant"
Private Const JOURS_PAR_MOIS As Double = 30.44
Private Const RECUL_MIN_MOIS As Double = 2     ' en deca, un rythme mensuel n'a pas de sens

Public Type BilanE85
    vehicule   As String
    aE85       As Boolean   ' au moins un plein E85
    brute      As Double    ' economie E85 cumulee (B11)
    conversion As Double    ' cout total de conversion (N11)
    net        As Double
    reste      As Double    ' reste a amortir
    aDate      As Boolean
    dateAmorti As Date      ' constatee si reste = 0, estimee sinon
    courant    As Double    ' depenses courantes (hors categories E85)
    frais      As Double    ' conversion + courant
    solde      As Double    ' brute - frais
    pct        As Double    ' fraction couverte (peut depasser 1)
    aRythme    As Boolean
    ecoMois    As Double
    courantMois As Double
End Type

' ---------- lecture du classeur ----------

Public Sub LireBilan(ByRef b As BilanE85)
    Dim vide As BilanE85: b = vide
    Dim ws As Worksheet
    On Error Resume Next
    Set ws = ThisWorkbook.Worksheets(WS_SUIVI)
    On Error GoTo 0
    If ws Is Nothing Then Exit Sub

    b.vehicule = Trim$(CStr(ws.Range("B3").Value))
    b.brute = Nombre(ws.Range("B11").Value)
    b.conversion = Nombre(ws.Range("N11").Value)
    If IsDate(ws.Range("J11").Value) Then b.aDate = True: b.dateAmorti = CDate(ws.Range("J11").Value)

    Dim debut As Double: debut = PremierPleinE85(ws.ListObjects("Tableau2"), b.vehicule)
    b.aE85 = (debut > 0)
    If Not b.aE85 Then b.aDate = False

    Dim depuis As Double
    LireDepensesCourantes b.vehicule, debut, b.courant, depuis
    Dim mois As Double
    If debut > 0 Then mois = (CDbl(Date) - debut) / JOURS_PAR_MOIS
    CompleterBilan b, depuis, mois
End Sub

' Partie pure du calcul (testee par modTests.Test_Couverture).
'  courantDepuis : depenses courantes depuis le 1er plein E85 ; mois : recul E85.
Public Sub CompleterBilan(ByRef b As BilanE85, ByVal courantDepuis As Double, ByVal mois As Double)
    b.net = b.brute - b.conversion
    b.reste = IIf(b.net < 0, -b.net, 0)
    b.frais = b.conversion + b.courant
    b.solde = b.brute - b.frais
    If b.frais > 0 And b.brute > 0 Then b.pct = b.brute / b.frais
    b.aRythme = (mois >= RECUL_MIN_MOIS)
    If b.aRythme Then
        b.ecoMois = b.brute / mois
        b.courantMois = courantDepuis / mois
    End If
End Sub

' Mois avant que l'economie couvre tous les frais, les deux gardant leur rythme.
' 0 = deja couverts ; -1 = jamais a ce rythme, ou recul insuffisant.
Public Function MoisCouverture(ByRef b As BilanE85) As Double
    If b.solde >= 0 Then Exit Function
    MoisCouverture = -1
    If b.aRythme And b.ecoMois > b.courantMois Then MoisCouverture = -b.solde / (b.ecoMois - b.courantMois)
End Function

' Jour prevu de couverture des frais ; 0 si aucun, ou au-dela de 20 ans.
Public Function JourCouverture(ByRef b As BilanE85, ByVal aujourdhui As Double) As Double
    Dim m As Double: m = MoisCouverture(b)
    If m > 0 And m <= 240 Then JourCouverture = Int(aujourdhui + m * JOURS_PAR_MOIS)
End Function

Private Function PremierPleinE85(lo As ListObject, ByVal veh As String) As Double
    If lo.DataBodyRange Is Nothing Then Exit Function
    Dim t As Variant, d As Variant, v As Variant, i As Long
    t = Colonne(lo.ListColumns("Type").DataBodyRange)
    d = Colonne(lo.ListColumns("Date").DataBodyRange)
    v = Colonne(lo.ListColumns("V" & ChrW(233) & "hicule").DataBodyRange)
    For i = 1 To UBound(t, 1)
        If EstE85(t(i, 1)) And IsDate(d(i, 1)) Then
            If modDashboardKPI.VehInSel(CStr(v(i, 1)), veh) Then
                If PremierPleinE85 = 0 Or CDbl(CDate(d(i, 1))) < PremierPleinE85 Then _
                    PremierPleinE85 = CDbl(CDate(d(i, 1)))
            End If
        End If
    Next i
End Function

Private Sub LireDepensesCourantes(ByVal veh As String, ByVal debut As Double, _
                                  ByRef total As Double, ByRef depuis As Double)
    total = 0: depuis = 0
    Dim lo As ListObject
    On Error Resume Next
    Set lo = ThisWorkbook.Worksheets("_Depenses").ListObjects("tblDepenses")
    On Error GoTo 0
    If lo Is Nothing Then Exit Sub
    If lo.DataBodyRange Is Nothing Then Exit Sub
    Dim v As Variant, c As Variant, m As Variant, s As Variant, d As Variant, i As Long
    v = Colonne(lo.ListColumns("vehicule").DataBodyRange)
    c = Colonne(lo.ListColumns("categorie").DataBodyRange)
    m = Colonne(lo.ListColumns("montant").DataBodyRange)
    s = Colonne(lo.ListColumns("supprime").DataBodyRange)
    d = Colonne(lo.ListColumns("date").DataBodyRange)
    For i = 1 To UBound(v, 1)
        If Nombre(s(i, 1)) = 0 And Not EstDepenseE85(CStr(c(i, 1))) Then
            If modDashboardKPI.VehInSel(CStr(v(i, 1)), veh) Then
                total = total + Nombre(m(i, 1))
                If debut > 0 And JourDepense(d(i, 1)) >= Int(debut) Then depuis = depuis + Nombre(m(i, 1))
            End If
        End If
    Next i
End Sub

' Memes categories que la formule de N11 (modSyncDepenses.CATEGORIES_E85).
Public Function EstDepenseE85(ByVal categorie As String) As Boolean
    EstDepenseE85 = InStr(1, modSyncDepenses.CATEGORIES_E85, """" & Trim$(categorie) & """", vbTextCompare) > 0
End Function

' ---------- fonction de feuille ----------

' Date (quoi = "date") ou compteur ("km") du plein E85 a partir duquel l'economie
' cumulee couvre coutTotal ; "" si elle ne le couvre pas.
Public Function AMORTI_LE(ByVal quoi As String, typ As Variant, veh As Variant, dat As Variant, _
                          km As Variant, equiv As Variant, cout As Variant, _
                          ByVal vehicule As String, ByVal coutTotal As Double) As Variant
    AMORTI_LE = ""
    Dim aT As Variant, aV As Variant, aD As Variant, aK As Variant, aE As Variant, aC As Variant
    aT = Colonne(typ): aV = Colonne(veh): aD = Colonne(dat)
    aK = Colonne(km): aE = Colonne(equiv): aC = Colonne(cout)

    ' Pleins E85 valorises du vehicule, tries par date puis km
    Dim n As Long, i As Long, j As Long
    Dim ordre() As Long: ReDim ordre(1 To UBound(aT, 1))
    For i = 1 To UBound(aT, 1)
        If EstE85(aT(i, 1)) And IsDate(aD(i, 1)) And Nombre(aE(i, 1)) > 0 Then
            If modDashboardKPI.VehInSel(CStr(aV(i, 1)), vehicule) Then
                j = n
                Do While j >= 1
                    If Not Avant(aD, aK, i, ordre(j)) Then Exit Do
                    ordre(j + 1) = ordre(j): j = j - 1
                Loop
                ordre(j + 1) = i: n = n + 1
            End If
        End If
    Next i

    Dim cumul As Double, trouve As Long
    For i = 1 To n
        cumul = cumul + Nombre(aE(ordre(i), 1)) - Nombre(aC(ordre(i), 1))
        If cumul < coutTotal - 0.005 Then
            trouve = 0
        ElseIf trouve = 0 Then
            trouve = ordre(i)
        End If
    Next i
    If trouve = 0 Then Exit Function
    If LCase$(quoi) = "km" Then
        AMORTI_LE = Nombre(aK(trouve, 1))
    Else
        AMORTI_LE = CDbl(CDate(aD(trouve, 1)))
    End If
End Function

' ---------- utilitaires ----------

Private Function Avant(aD As Variant, aK As Variant, ByVal a As Long, ByVal b As Long) As Boolean
    Dim da As Double, db As Double
    da = CDbl(CDate(aD(a, 1))): db = CDbl(CDate(aD(b, 1)))
    If da <> db Then Avant = (da < db) Else Avant = (Nombre(aK(a, 1)) < Nombre(aK(b, 1)))
End Function

Private Function EstE85(ByVal t As Variant) As Boolean
    If IsError(t) Then Exit Function
    EstE85 = (modConso.CarburantCle(CStr(t)) = "E85")
End Function

' "yyyy-mm-dd" (texte de la synchro) ou vraie date -> jour ; 0 si illisible.
Private Function JourDepense(ByVal v As Variant) As Double
    If IsError(v) Then Exit Function
    Dim s As String: s = CStr(v)
    If VarType(v) <> vbDate And s Like "####-##-##*" Then
        JourDepense = CDbl(DateSerial(CInt(Left$(s, 4)), CInt(Mid$(s, 6, 2)), CInt(Mid$(s, 9, 2))))
    ElseIf IsDate(v) Then
        JourDepense = Int(CDbl(CDate(v)))
    ElseIf IsNumeric(v) Then
        JourDepense = Int(CDbl(v))
    End If
End Function

Private Function Nombre(ByVal v As Variant) As Double
    If IsError(v) Then Exit Function
    If IsNumeric(v) Then Nombre = CDbl(v)
End Function

' Range ou tableau -> tableau 2D (1 To n, 1 To 1), meme pour une seule cellule.
Private Function Colonne(ByVal v As Variant) As Variant
    Dim t As Variant
    If IsObject(v) Then t = v.Value Else t = v
    If IsArray(t) Then
        Colonne = t
    Else
        Dim u(1 To 1, 1 To 1) As Variant
        u(1, 1) = t
        Colonne = u
    End If
End Function
