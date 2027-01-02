# RadlNavi Frontend

This is the frontend for [radlnavi.de](https://www.radlnavi.de).

Beim Start erscheint ein kompaktes Infofenster (560 px, auf Mobilgeräten nahezu
bildschirmbreit). Drei zunächst eingeklappte Abschnitte erklären Farben,
RadlVorrang-Netz und Datenaktualisierungen. Schließen-Symbol, Escape oder
„Karte entdecken“ schließen es; unter „Mehr → Über RadlNavi“ lässt es sich
wieder öffnen. Der Inhalt scrollt innerhalb des Fensters, die Abschlussaktion
bleibt sichtbar. Die Farblegende steht nur im aufgeklappten Bewertungsabschnitt.
Im Hauptmenü und im Infofenster führt „Feedback“ per E-Mail zu `mail@munichways.de`.

## RadlVorrang-Strecken (munich-ways-app#343)

Im Kartenmenü sind „RadlVorrang: Hauptstrecken“ und „RadlVorrang: Bezirksstrecken“
getrennt schaltbar. In der Masterliste heißen sie weiter Premium und Standard;
die Übersetzung steht in `build_street_details.mjs` (`rvProperties`) und
`src/rvRoutes.ts`. Name und Nummer einer Strecke kommen aus
`munichways_route_link` und `munichways_id` der V20. Eine Bezirksstrecke kann
abschnittsweise gemeinsam mit einer Hauptstrecke laufen und bleibt trotzdem
Bezirksstrecke: Für die Klasse einer Strecke zählen nur die Abschnitte, die sie
mit keiner anderen teilt. Hat sie keine eigenen, zählt die ganze Länge.

„RadlVorrang-Strecke auswählen“ öffnet eine Leiste mit Suche nach Name oder
Nummer, hebt die ganze Strecke hervor und zeigt die Farbanteile. Streckennamen
stehen auf der Karte, solange „MunichWays Formel“ und „OSM-Bewertungs-Level“
ausgeschaltet sind (Hauptstrecken ab Zoom 11, Bezirksstrecken ab Zoom 13).

## Streckendetails (US #35, Version 2.3.8)

Die RadlNavi-Datenquelle ist `IST_RadlVorrangNetz_Oberbayern_V20.geojson` und
enthält auch Streckendetails außerhalb Münchens.

Rechtsklick oder langes Drücken auf die Karte öffnet das Kontextmenü. Ab Zoom 14
erscheint bei einem V20-Treffer **Details anzeigen**. Bei mehreren Treffern wird
der Abschnitt im Dialog ausgewählt und auf der Karte violett hervorgehoben.
Das Fenster lässt sich am blauen Titel verschieben, mit „Verkleinern“ minimieren
und an der unteren rechten Ecke in der Größe ändern. Die Karte bleibt bedienbar.
Unter „Mehr“ bilden „Alle Bewertungen“ (Standard), „RadlVorrang-Netz“
und „Keine Bewertungen“ ein kompaktes Dropdown.
„Stadtbezirke“ steht darunter
als unabhängiger Schalter. „Keine Bewertungen“ blendet die Bewertungslinien aus;
die Detailsuche bleibt für alle Strecken verfügbar. „RadlVorrang-Netz“ filtert
Kartenlinien und Detailsuche gemeinsam. Der Wechsel der Grundkarte erhält die
Bewertungsauswahl; Bewertungskacheln liegen immer über der Grundkarte. Das RadlVorrang-Netz
verwendet dieselbe V20-Regel wie die App: `munichways_mw_rv_route` fehlt nicht
und ist weder leer noch genau `-`.

„Alle Bewertungen“ ergänzt die OSM-Kacheln um die V20-Geometrien und deren
exportierte Bewertungen. Strecken ohne OSM-ID werden anhand ihrer MunichWays-ID
und Geometrie stabil unterschieden; mehrere Abschnitte derselben MunichWays-ID
bleiben erhalten. Sie erscheinen auch im RadlVorrang-Netz und in der Detailsuche.
Eine OSM-ID setzt kein `class:bicycle` voraus: Jahnstraße in Olching
(`8059921`) wird anhand von V20 `color: "red"` rot gezeichnet, auch ohne
OSM-Fahrradbewertung oder MunichWays-Details. Fehlende Details werden nicht aus
der Masterliste ergänzt. Eine eigene Auswahl für vermeintlich fehlende OSM-IDs
ist dafür nicht erforderlich. Die Importversion fließt in den Snapshot-Hash
ein, damit alte Browser-Caches keine neu unterstützten Strecken ausblenden.

OSM-Sachwerte werden auf Deutsch angezeigt (Straßenart, Oberfläche, Ebenheit,
Fahrradregelung, Zugang und Beleuchtung), auch bei Mehrfachwerten. Breiten nutzen
das deutsche Dezimalkomma. Eigennamen und IDs bleiben erhalten; unbekannte neue
OSM-Werte bleiben lesbar, statt Informationen zu verwerfen.

„Stadtbezirke“ unter „Mehr“ ist standardmäßig ausgeschaltet. Der feste lokale
GeoJSON-Bestand zeigt Grenzen sowie ab Zoom 12 die anklickbaren BA-Nummern.
Namen erscheinen beim Überfahren der Labels; Strecken-Rechtsklicks bleiben
erreichbar. [Import und Darstellung](../docs/stadtbezirke.md).

Für den ersten lokalen Test die Daten erzeugen, dann den Entwicklungsserver starten:

```powershell
npm run prepare:street-details
npm start
```

Der Build lädt drei Dateien, die Adressen stehen in `street-details-source.json`:
die V20 (Streckendetails und Bewertung) sowie `MunichWays_V21.geojson` und
`Hauptstrecken.geojson` aus dem neuesten Release von
[munichways-daten](https://github.com/MunichWays/munichways-daten) (RadlVorrang-Netz:
Klasse, Namen, Nummern, Verlauf). Fehlt eine davon, bricht er ab und der
veröffentlichte Stand bleibt. Mit
`npm run prepare:street-details -- --v20 PFAD --v21 PFAD --routes PFAD` kann ein
Snapshot lokal eingelesen werden. Erzeugte Dateien liegen unter
`public/street-details/` und werden nicht eingecheckt. Der Docker-Build erstellt
sie in einer eigenen Stage. Ohne lokale Daten verwendet `npm start` den
Produktionsproxy; dafür muss diese Version bereits veröffentlicht sein.
Mit `$env:RADLNAVI_API='http://localhost:8000'` vor `npm start` gehen die
API-Anfragen an ein lokal gestartetes Backend statt an die Produktion.

`?strecke=<name>` öffnet eine Hauptstrecke, zum Beispiel
`/?strecke=isartalbahnweg-sauerlach`. Der Docker-Build kopiert dafür die GPX-Dateien
aus dem neuesten Release von munichways-daten nach `/strecken/`; eine Strecke ohne
Datei wird übersprungen. Lokal erzeugt `npm run prepare:routes` sie unter
`public/strecken/` (nicht eingecheckt).

Automatisierte Prüfungen:

```powershell
npm run test:street-details-build
npm run lint:street-details
$env:CI='true'
npm test -- --watchAll=false --runInBand
npx tsc --noEmit
npm run build
```

Der optionale Browsertest prüft das Produktionsbundle mit echten V20-Daten,
Web Worker und Desktop-/Touch-Ereignissen in einer separaten Headless-Edge-Instanz:

```powershell
npm install --prefix .cache/browser --no-save --package-lock=false playwright@1.56.1
node tests/street_details.browser.mjs
```

Mit `$env:STREET_TEST_MAPILLARY='1'` vor dem Browsertest wird zusätzlich die
echte Mapillary-Einbettung mit Internetzugriff geladen und geprüft.

Dafür müssen Microsoft Edge installiert und die Daten vor `npm run build`
erzeugt worden sein. Mit `STREET_TEST_BROWSER_CHANNEL=chrome` lässt sich ein
installierter Chrome verwenden. Screenshots liegen im ignorierten `.cache`.
Externe Kartentiles sind im Test ausgespart; Routing und Produktionsdaten
werden dabei nicht verändert. Test auf echter Hardware bleibt zusätzlich sinnvoll.

Technische Einzelheiten: [Umsetzung zu US #35](../docs/issue-35-v20-details/implementation.md).

## Hinweise und Ansagen am Rechner prüfen

Frontend mit `npm start` starten und `http://localhost:3000` öffnen.
Im Seitenmenü **Hinweise prüfen** wählen. GPS und eine laufende Navigation
sind dafür nicht erforderlich.

1. Start und Ziel in der Kartensuche eingeben und **Hinweise prüfen** öffnen.
   Die Liste verwendet automatisch die angezeigte Kartenroute, auch nach
   dem Verschieben von Start, Ziel oder Zwischenstopps.
2. Alle Manöver der Reihe nach lesen oder einzeln/gesamt vorlesen lassen.
   Die Meterangabe ist die Position des Manövers ab Routenstart, die Distanz
   danach gehört zum anschließenden Wegstück. Auch nahe Doppelabbiegungen,
   Start/Ziel und sämtliche gelieferten Legs bleiben sichtbar.
3. **Hinweis … auf Karte** markiert den Manöverort und das folgende Wegstück
   orange. Das Prüffenster bleibt dabei geöffnet, die Karte bleibt bedienbar.
   Am Titel lässt sich das Fenster verschieben (auch per Pfeiltasten nach
   Fokussieren des Titels). Der Griff unten rechts ändert die Größe durch Ziehen
   oder, nach Fokussieren des Griffs, mit Pfeiltasten. Die Größe bleibt beim
   Verkleinern und Wiederöffnen erhalten.
   **Verkleinern** reduziert es auf die Titelleiste; **Öffnen** zeigt den Inhalt wieder.
4. **Rohantwort herunterladen** sichert die bereits gelieferte Kartenroute
   mit Übernahmezeit. Unter **Abfrage und Zeitpunkt** steht die Quelle;
   darunter öffnet **Kreuzungsprüfung** die öffentliche Karte unter
   `https://radlnavi.munichways.de/kreuzungspruefung/` in einem neuen Browsertab.
   Die mobile Nur-Lese-Ansicht zeigt den veröffentlichten Projektstand, Flächen,
   Entry-/Exit-Punkte und Prüfstatus. Bearbeitung bleibt in der lokalen Kreuzungsapp.
   Neue lokale Änderungen erscheinen nach erneutem `publish-map` und Frontend-Deployment.

Die Prüfansicht stellt keine eigene Routenabfrage. Standard, Direkt und
Entdeckertour verwenden genau die Antwort der Kartenberechnung.
Jeder Eintrag beginnt mit der **App-Ansage in Fett**, darunter stehen der
App-Hinweis in normaler Schrift und anschließend der RadlNavi-Text samt Details.

Die App-Vorschau verbindet aufeinanderfolgende Abbiegungen bis 35 m mit
„danach sofort“, bis 75 m mit „danach“. Eine folgende große Kreuzung wird
ausdrücklich benannt. Die tatsächliche GPS-Zuordnung und Ansagezeitpunkte
werden weiterhin nur in der App bestimmt.

Die API liefert strukturierte Manöver. Deutsche Texte erzeugt wie im
Webfrontend `osrm-text-instructions`; vorgelesen wird mit der Browserstimme.
Das ist keine Simulation der Flutter-Filter, Verkettung, GPS-Fortschrittslogik
oder tatsächlichen Ansagezeitpunkte. Die App-Zeile ist eine Textvorschau und
kein Replay der App. Roh-Typ und Modifier stehen deshalb neben
jedem übersetzten Hinweis; die vollständigen Step-Daten lassen sich aufklappen.

## Kartenansicht (Issue #281 der MunichWays-App)

Rechts oben steht zwischen Zoom und Legende ein Kartenlayer-Symbol. Es bietet
**Standard** (bisherige OSM-Karte), **Dezent** (dieselbe Grundkarte
entsättigt und abgedunkelt für besseren Kontrast gelber Bewertungen) und **Luftbild Bayern**. Bewertungen, Route, Haltepunkte und andere
Überlagerungen behalten ihre Farben. Die Auswahl bleibt beim nächsten Besuch
erhalten; bei gesperrtem Browserspeicher funktioniert sie für den aktuellen Besuch.

Dezent ist keine neue detailärmere Datenquelle: Beschriftungen werden nicht
entfernt. Es gibt keine zusätzlichen Kachelabfragen, Anbieter, Kontingente oder
Abhängigkeiten für diese Ansicht. Leaflet und seine Drehfunktion bleiben bestehen.

Luftbild Bayern nutzt den offiziellen OpenData-WMTS der Bayerischen
Vermessungsverwaltung (`by_dop`, Web Mercator `smerc`, Zoomstufen 0–19).
Die Luftbildkacheln werden direkt von `wmtsod1.bayernwolke.de` geladen;
der erforderliche Quellenhinweis erscheint am Kartenrand.
Dienstbeschreibung: https://geodatenonline.bayern.de/geodatenonline/seiten/wmts_ba

Lokal prüfen: zwischen allen drei Ansichten wechseln, Karte verschieben/zoomen/drehen,
Bewertungen und RadVorrang-Netz vergleichen, eine Route mit Zwischenzielen planen
und laden, Seite neu laden und die gespeicherte Wahl kontrollieren. Menü auch mit
Tastatur öffnen, mit Escape schließen; kleine Fenster und Browserzoom prüfen.
Die Auswahl darf Ausschnitt, Route, Netzmodus oder Navigation nicht verändern.
