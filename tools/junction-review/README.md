# Lokale Kreuzungsprüfung

**Neu hier?** Die Seite [Große Kreuzungen: eine Ansage statt drei](https://radlnavi.munichways.de/kreuzungsansagen/)
erklärt, worum es geht. Schnellstart mit Python ab 3.10, ohne weitere Installation:

```sh
git clone --depth 1 https://github.com/MunichWays/munichways-radlnavi.git
cd munichways-radlnavi
python tools/junction-review/run.py start
```

Dann <http://127.0.0.1:8765> öffnen. Beim ersten Start wird ein Beispielprojekt mit vier Münchner
Kreuzungen (K47–K50) angelegt. Eigene Gebiete, auch in anderen Städten:
[Neue Stadt, Stadtteil oder gezeichnete Fläche](#neue-stadt-stadtteil-oder-gezeichnete-fläche).
Die technische Prüfung nutzt das RadlNavi-Routing und geht deshalb nur in Bayern.

## Regeln der Gebietsvorbereitung

Neue Gebietsvorbereitungen überspringen Kreuzungen, deren OSM-Knoten bereits in
einem gespeicherten Projekt enthalten sind. Das gilt auch für ausgeschlossene
oder zurückgestellte Fälle und ältere `lane-candidate`-Importe. Der Abschluss
nennt die Anzahl; Verweise auf die ursprünglichen Projekte stehen im Datenstand
unter `source.existingJunctions`. Bloße räumliche Nähe gilt nicht als Duplikat,
damit benachbarte oder getrennte Kreuzungsflächen erhalten bleiben.

Ausnahme: Liegt ein Kandidatenknoten innerhalb einer bereits **bestätigten, zurückgestellten,
ausgeschlossenen oder von Hand bearbeiteten** Kreuzungsfläche, gehört er zu dieser Kreuzung und wird
übersprungen (`reason: inReviewedArea`). Das fängt Teilknoten getrennter
Richtungsfahrbahnen ab, auch bei älteren Importen ohne OSM-Knoten-ID (BA10:
P6/P9/P10/P11 in K38, P14/P15 in K11). Automatische, ungeprüfte Entwurfskreise
zählen dafür nicht.

Kandidaten ohne Ampel (`highway=traffic_signals`, `crossing=traffic_signals`
oder `crossing:signals=yes`) in der Entwurfsfläche werden mit Grund „Ohne Ampel“
aussortiert (BA10 P12). Gegenprobe 28.11.2026: Alle bestätigten Kreuzungen haben
mindestens eine Ampel in ihrer Fläche.

Die „Technische Prüfung“ wendet die K24-Regel für Zweirichtungsradwege an
(`docs/large-junction-analysis/two_way_guidance.py`): Ein Ausgang auf einem
Zweirichtungsradweg links der Fahrbahn gegen deren Verkehr erhält „vorne links“
bzw. „gegenüber geradeaus“; rechtsseitige Zweirichtungswege bleiben Standard.
Hat ein Arm genau zwei Ausgänge, davon einer ein solcher Sonderausgang, sind die
Ansagen unterscheidbar und werden nicht mehr als mehrdeutig ausgeschlossen. Die
Vorlagen werden mit den echten Routen in Protokoll v3 und für ältere Apps (ohne
Makro) nachgespielt. Von Thomas abgelehnte Fälle stehen in `DECLINED` (K59, K13, K66, K101, K106).

## Öffentliche mobile Karte

Die Nur-Lese-Karte wird mit dem RadlNavi-Frontend unter `/kreuzungspruefung/`
veröffentlicht. Lokale Bearbeitungen werden ausdrücklich als neuer Stand exportiert:

```powershell
$env:PYTHONPATH='tools/junction-review'
$projects = Get-ChildItem .local/junction-review -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'project.json') } | ForEach-Object { '--project'; $_.FullName }
python -m junction_review publish-map --name München @projects --output docs/large-junction-analysis/public-junction-review.json
```

### Kreuzungen den Stadtbezirken zuordnen

Seit 18.12.2026 liegt jede Kreuzung im Projekt ihres Stadtbezirks (BA01–BA25, Mittelpunkt im
Bezirk). Die ersten 100 Kreuzungen des früheren Gesamtprojekts „München Initial Teil 1“ wurden mit

```powershell
python -m junction_review regroup-districts --project .local/junction-review/munich --reason "…" --rename "München Initial Teil 1 (aufgelöst, Kreuzungen in BA01–BA25)"
```

verschoben: Basisdaten, Bearbeitungen, Entscheidungen, technische Evidenz und Prüfordner gehen ins
Bezirksprojekt, das alte Projekt behält seinen eingefrorenen Import und vermerkt das Ziel. Jede
verschobene Kreuzung muss im Ziel exakt gleich aussehen, sonst wird nichts übernommen. Das leere
Projekt bleibt als Startprojekt der App erhalten.

`--project` mehrfach angeben, um das Gesamtprojekt und die Bezirksprojekte gemeinsam zu
veröffentlichen. Veröffentlicht werden nur Kreuzungen mit K-Nummer; lokale P-Nummern
unnummerierter Kandidaten würden sich zwischen Bezirksprojekten überschneiden. Jede Kreuzung
erhält Stadt und Münchner Stadtbezirk über ihren Mittelpunkt (gebündelte `stadtbezirke.geojson`);
Kreuzungen auf einer Bezirksgrenze erscheinen in genau einem Bezirk. Die Karte gruppiert die Liste
nach Stadt und Stadtbezirk und blendet die Bezirksgrenzen wie die RadlNavi-Karte ein.

Den Export committen und das Frontend deployen. Der Export enthält ausgewählte
öffentliche Geometrie- und Prüfdaten, keine lokale Projektdatenbank oder Schreib-API.
Die Karte zeigt den Exportzeitpunkt; lokale Änderungen werden nicht automatisch synchronisiert.

Eigenständige Basis für die Sichtprüfung großer Radverkehrskreuzungen. Python ab 3.10, moderner Browser, keine Paketinstallation, kein Docker und kein Routingserver erforderlich.

## Starten

Im Repository-Hauptverzeichnis:

```powershell
python tools/junction-review/run.py start
```

Anschließend **http://127.0.0.1:8765** öffnen. `Strg+C` beendet den Server. Das Gesamtprojekt übernimmt den Stand der bisherigen Übersicht: 98 Fälle, davon 42 bestätigt, 41 offen und 15 ausgeschlossen/zurückgestellt (Übernahmestand 20.11.2026). Es erfolgt kein automatischer OSM-Abruf oder neuer Live-Abgleich.

Arbeitsdaten des Gesamtprojekts liegen in `.local/junction-review/munich/` und erscheinen nicht in Git. Diesen Ordner für eine Sicherung vollständig kopieren. Die bisherige Bildprüfung bleibt Referenz; neue Entscheidungen werden im Gesamtprojekt gespeichert. RadlNavi-Laufzeitdaten werden nicht verändert.

Statt des Beispielprojekts lässt sich nach einem frischen Checkout, vor dem ersten `start`, der ältere Münchner Gesamtstand übernehmen:

```powershell
python tools/junction-review/run.py migrate-overview
```

Falls bereits lokale Prüfentscheidungen im früheren K47–K50-Projekt liegen: `--carry-project .local/junction-review/munich-nine-lanes` hinzufügen. Entscheidungen werden nur bei übereinstimmenden Quellen übernommen; Konflikte werden nicht überschrieben. Die kleine ursprüngliche Demo bleibt mit `python tools/junction-review/run.py demo` verfügbar.

## Bedienung

### Entry-/Exit-Punkte bearbeiten

Ein **Straßenarm** bezeichnet eine Straße in einer Richtung ab der Kreuzung samt ihren Radwegen,
zum Beispiel „Marsstraße nach Nordost“. Entry und Exit auf gegenüberliegenden Straßenseiten können
zum selben Arm gehören. Umgekehrt kann ein durchgehender OSM-Radweg um eine Ecke führen und damit
Punkte verschiedener Arme enthalten. Bei OSM-Projekten zeigt die Auswahl Straßenname, Himmelsrichtung
und zugeordnete Punkte; die Beschreibung bleibt beim Verschieben von Punkten an die ursprüngliche
Straßenrichtung gebunden. Ein ausdrücklich ausgewählter Zielweg wird orange markiert. Endet ein
OSM-Weg direkt an der Grenze, für einen weiter außen liegenden Punkt seine belegte Fortsetzung wählen.

In einer Kreuzung **„Entry/Exit bearbeiten“** einschalten. Einen Anschluss in der Liste auswählen oder auf seinen Punkt klicken. Zum Verschieben den Punkt ziehen oder **„Ziel auf Karte wählen“** und dann auf den gewünschten Radweg klicken. Die Flächengrenze folgt dem verschobenen Punkt; andere Anschlüsse werden auf ihren belegten Wegen an die neue Grenze angepasst.

Für einen gemeinsamen Entry in P3: **Entry-2** wählen, unter **„Zusammenlegen“ → „Mit Entry-3 zusammenlegen“** einstellen und das Ziel auf dem gemeinsamen südlichen Radweg setzen. Bei überlappenden Wegen lässt sich der Zielweg ausdrücklich auswählen (`OSM 421302932`, gemeinsamer Radweg vor der Verzweigung). Entry-2 behält seine Nummer, Entry-3 entfällt; die übrigen Anschlüsse werden nicht umnummeriert. Zwei Entry-Punkte bzw. zwei Exit-Punkte desselben Straßenarms können zusammengelegt werden.

**„Gewählten Punkt löschen“** entfernt den Punkt auch aus seiner Straßenarmzuordnung. Alle Bearbeitungen sind zunächst ein Entwurf. Mit **„Änderungen verwerfen“** zurück zum gespeicherten Stand oder mit **„Geometrie speichern“** Fläche, Anschlüsse und Zuordnungen gemeinsam speichern. Eine bestehende Bestätigung und technische Evidenz werden bei geänderter Geometrie ungültig. Neue Anschlüsse und Änderungen der Straßenarmdefinition sind noch kein Bestandteil dieses Editors.

### Münchner Stadtbezirke

Alle 25 Stadtbezirke sind unter **„Münchner Stadtbezirk“** fest auswählbar,
zum Beispiel **BA04 Schwabing-West**. Die Auswahl und Grenzen werden lokal geladen;
ein OSM-Abruf ist erst für **„Sichtprüfung vorbereiten“** nötig. Die vollständigen
Teilflächen von BA18 und BA19 bleiben erhalten.

Die Checkbox **„Stadtbezirke München“** über dem OSM-Hinweis blendet violette,
gestrichelte Grenzen und Bezirksnamen in Übersicht, Detail und Gebietsauswahl ein.
Die Einstellung gilt gemeinsam für alle Karten und bleibt im Browser gespeichert.
Die gebündelte Datei `junction_review/web/stadtbezirke.geojson` ist eine unveränderte
Kopie von `frontend/public/data/stadtbezirke.geojson`, dem RadlNavi-Datenstand.
Bestehende Projekte und Freigaben werden durch Auswahl oder Einblenden nicht verändert.

### Neue Stadt, Stadtteil oder gezeichnete Fläche

In der Übersicht **„Gebiet auswählen und Sichtprüfung vorbereiten“** aufklappen.

1. **„Stadtteil auf Karte wählen“** anklicken und in den gewünschten Bezirk klicken. Aus den gefundenen Verwaltungsgebieten den Bezirk wählen. Alternativ Stadt oder Stadtteil mit genauem OSM-Namen suchen (zum Beispiel `Neuhausen-Nymphenburg`). Einen Treffer auswählen; die Verwaltungsgrenze erscheint lila. Die OSM-Relationsnummer und Verwaltungsebene helfen bei gleichnamigen Orten.
2. Alternativ die Karte verschieben/zoomen und **„Fläche einzeichnen“** wählen. Mindestens drei verschiedene Eckpunkte setzen; vier oder mehr sind ebenfalls möglich. Abschließen per Startpunkt-Klick, Doppelklick, Eingabetaste oder **„Fläche schließen“**. **„Letzten Punkt entfernen“** korrigiert den letzten Klick; Escape beendet das Zeichnen. Selbstüberschneidungen werden vor dem OSM-Abruf angezeigt. Eine gesuchte Stadt kann auch als Kartenausschnitt für eine kleinere gezeichnete Fläche dienen.
3. **„Sichtprüfung vorbereiten“** startet einen Hintergrundauftrag und lädt einmalig OSM-Daten. Spinner und Laufzeit zeigen den laufenden Vorgang. **„Abbrechen“** verhindert den Import eines noch nicht abgeschlossenen Auftrags; der laufende Netzabruf kann noch auslaufen. Nach Neuladen lässt sich ein laufender Auftrag wieder aufnehmen. Je nach Gebiet/Overpass-Auslastung dauert das einige Minuten. Es erfolgt kein neuer OSM-Abruf beim bloßen Öffnen der App oder beim Kartenverschieben.
4. Die neue Prüfliste und Karte öffnen sich automatisch. `P1`, `P2`, … bezeichnet die Priorität im neuen Projekt, keine Münchner K-Nummer. Bekannte ausgehende Fahrspuren absteigend, danach einfache Geometrien; unbekannte Spurzahlen folgen zuletzt.
5. Kreuzung öffnen, Fläche, Radverkehrsanschlüsse und Richtungen prüfen. **„Prüfbild als SVG herunterladen“** liefert ein eigenständiges Vektorbild mit Pfeilen und Beschriftungen ohne Hintergrundkarten-Abhängigkeit.

### Lokaler OSM-Auszug statt Overpass

Die Vorbereitung liest OSM-Daten bevorzugt aus einem lokalen Auszug, nicht vom öffentlichen
Overpass-Dienst (der zeitweise überlastet ist). Einmalig und bei Bedarf erneut, etwa wöchentlich:

```powershell
python tools/junction-review/run.py osm-import
```

Lädt `oberbayern-latest.osm.pbf` von Geofabrik (rund 260 MB, täglich aktualisiert) nach
`.local/junction-review/osm/` und liest Straßen, deren Knoten mit Tags und Abbiegeverbote für
München und Umgebung in `osm.sqlite` ein. Mit `--file datei.osm.pbf` wird eine vorhandene Datei
verwendet. Nur Python-Standardbibliothek; das Einlesen nutzt alle Prozessorkerne und dauert
einige Minuten. Wege, die über den Rand des Auszugs hinausgehen, werden verworfen statt
abgeschnitten.

Die Abfrage bildet die bisherige Overpass-Abfrage nach (Straßen im Gebiet, Straßen im
130-m-Umkreis, deren Knoten und Abbiegeverbote) und liefert dasselbe Datenformat; die
Kreuzungserkennung bleibt unverändert. Die Gebietsauswahl zeigt Quelle und OSM-Stand.
Stadtbezirke und gezeichnete Flächen in München nutzen den Auszug; gesuchte
Verwaltungsgebiete, Flächen außerhalb und die Option „Stattdessen tagesaktuell über Overpass
laden“ nutzen Overpass. Das Projekt speichert unter `source.osmSource`, welche Quelle verwendet
wurde, und unter `osmRetrievedAt` den OSM-Stand.

Bei vorübergehenden HTTP-Fehlern (zum Beispiel 502), Zeitüberschreitungen oder
abgebrochenen Antworten wechselt der Abruf zwischen `overpass-api.de` und
`overpass.private.coffee`. Insgesamt bleiben es höchstens drei Versuche; der
zuletzt erfolgreiche Dienst wird für folgende Abrufe weiterverwendet. Beide
öffentlichen Dienste können gleichzeitig überlastet oder nicht erreichbar sein.
Die Fehlermeldung nennt dann die betroffenen Dienste und Fehlerarten. Unvollständige
Antworten werden weder importiert noch zwischengespeichert; vorhandene Projekte
und Freigaben bleiben erhalten. Der Serverstart selbst löst keinen Abruf aus.

Jede Auswahl erhält ein separates Projekt unter `.local/junction-review/area-<hash>/`. Das vorhandene München-Projekt wird nicht überschrieben. Unter **„Gespeichertes Projekt“ → „Öffnen“** wechseln. Dieselbe Auswahl öffnet ihren gespeicherten Stand ohne erneuten OSM-Abruf; Entscheidungen bleiben erhalten. `osm-snapshot.json` enthält die vollständige Abfrageantwort einschließlich Knotentags und Restriktionsrelationen, die Importdatei zusätzlich Abfrage und Algorithmusversion. Den ganzen Projektordner sichern.

Neue Gebiete lassen bereits vorhandene Kreuzungen projektübergreifend aus, unabhängig vom Prüfstatus. Vorrang haben identische IDs und gemeinsame OSM-Kandidatenknoten. Bei älteren RadlNavi-Importen ohne diese Knoten wird zusätzlich die vollständige Menge der Straßennamen (unabhängig von ihrer Reihenfolge) mit höchstens 15 m Abstand der Mittelpunkte verglichen. Nähe allein genügt nicht; widersprüchliche OSM-IDs und mehrdeutige Zuordnungen werden nicht zusammengeführt. Bestehende Projekte werden beim Öffnen nicht automatisch bereinigt. Dokumentierte Duplikatentfernungen erhalten den eingefrorenen Import und frühere Entscheidungen.

Die Programmlogik in `discovery.py` braucht kein LLM. Sie sucht Straßen ab `tertiary`, gruppiert nahe gemeinsame Straßenknoten ohne unbegrenzte Kettenbildung, ermittelt Straßenarme an einer vorgeschlagenen Fläche und sortiert T-Kreuzungen und Kreisverkehre aus. Straßen auf getrennten Ebenen werden nicht allein wegen einer geometrischen Überschneidung verbunden. Das Auswahlgebiet begrenzt die Kandidaten, nicht deren Kreuzungsflächen.

Fahrspuren werden nach Möglichkeit auf der ausgehenden Fortsetzung mindestens 80 m vom Mittelpunkt abgelesen. Explizite Richtungswerte haben Vorrang; ungerade/fehlende Spurzahlen und mehrdeutige Fortsetzungen bleiben unbekannt. Separate Radwege, erlaubte Zweirichtungswege, Radfahrstreifen und erlaubte Straßenabschnitte erzeugen Grenzanschlüsse. `oneway:bicycle` hat Vorrang vor `oneway`. Radfahrstreifen bleiben auf OSM-Straßenmittellinien schematisch; ihre reale Seitenlage wird nicht erfunden.

**Entry vor Radweg-Abzweig auf der Fahrbahn:** Fährt man auf der Straße und wechselt erst kurz vor
der Kreuzung über ein schräges Radwegstück auf einen Radweg neben der Straße, gehört der Entry auf die
Fahrbahn einige Meter vor dem Abzweig (Fälle K108 Hohenzollernstraße, BA05 P4 Ohlmüllerstraße). Die
Vorbereitung (Algorithmus `osm-four-arm-v2`) legt solche Entries automatisch 5 m vor dem Abzweig auf
die Fahrbahn und fasst Entries desselben Arms ab diesem Knoten zusammen. Nur wenn der Radweg höchstens
25 m vor dem Anschluss an der Fahrbahn beginnt, genau eine legal befahrbare Fahrbahn und kein anderer
Radweg dort ankommt und alle übrigen Anschlüsse unverändert bleiben. Die Korrektur steht im Hinweis der
Kreuzung. Bestehende Projekte ändern sich dadurch nicht. Beim manuellen Verschieben eines Anschlusses
nach außen ersetzt der Editor eine Grenzspitze, die die Straße nicht sauber quert, durch eine kurze Kante
quer zur Straße.

**Entwürfe bleiben offen.** Die Fläche ist ein konservativer geometrischer Startvorschlag, keine automatisch bestätigte Wartefläche. Versetzte Knoten, viele Anschlüsse, benachbarte Kreuzungen, Zweirichtungswege, Straßenführung und fehlende Evidenz erscheinen als Prüfpunkte. Restriktionsrelationen werden archiviert, hier jedoch noch nicht als vollständige technische Fahrbeziehungsprüfung ausgewertet. Bestätigen, technische RadlNavi-Prüfung und Aktivieren bleiben getrennte Schritte. Es gibt keine automatische Änderung am Backend.

- **Gesamtübersicht** (oben auf der Startseite): alle noch nicht erledigten Kreuzungen aller gespeicherten Projekte, nach Bezirk gruppiert und anklickbar; Zurückgestellte mit künftigem Termin stehen blass als wartend. „Zahlen je Bezirk“ zeigt den Stand aller Projekte.
- Übersicht: neueste Nummern oben, Gruppen einklappbar, Namenssuche und anklickbare Kartenpunkte.
- Die Kreuzungsliste links lässt sich über ☰ im kompakten Kopfbereich einklappen. Die Einstellung bleibt im Browser gespeichert. Die Karte nutzt die verfügbare Fensterhöhe und passt sich beim Ein-/Ausklappen ohne Verlust des Ausschnittmittelpunkts an.
- Karte: Mausrad oder Plus/Minus zum Zoomen, Hintergrund ziehen zum Verschieben. Standardmäßig wird die OSM-Standardkarte aus dem Internet geladen. Mit „OSM“ ausschalten, um nur die importierten Offline-Wege anzuzeigen; die Auswahl bleibt im Browser gespeichert.
- Detail: Fläche, Entry-/Exit-Punkte, Straßenarme und bisherige Prüfentscheidungen.
- Die Karte startet mit den offenen Fällen. Über die Auswahl oben rechts sind auch alle, bestätigte oder ausgeschlossene Fälle sichtbar. Hohle Punkte sind noch ohne vorbereitete Geometrie; sie können kommentiert, zurückgestellt oder ausgeschlossen, aber nicht geometrisch freigegeben werden. K47–K50 sind bereits zur Sichtprüfung vorbereitet.
- Gelbe Merker führen zu einzelnen Wiedervorlagen. Technischer Stand, bewusst ausgenommene Fahrbeziehungen und zuletzt dokumentierter Live-Abgleich stehen je Kreuzung unter der Karte. Eine geänderte Fläche macht diese Belege historisch und hebt die eigene Geometriefreigabe auf.
- „Fläche bearbeiten“: Eckpunkte ziehen. Die bestehenden Anschlüsse werden an den Schnittpunkten ihrer OSM-Wege neu berechnet. Nicht eindeutige Schnittpunkte werden abgelehnt. Neue Anschlüsse und Straßenarme ergänzen ist ein späterer Schritt.
- „Nur Fläche speichern“: neue Geometrierevision. Eine bisherige Bestätigung gilt anschließend nicht mehr.
- „Entscheidung speichern“: offen, bestätigt, zurückgestellt oder ausgeschlossen; Zurückstellung/Ausschluss brauchen einen Grund. Eine Wiedervorlage kann datiert werden.
- Export: ausschließlich aktuell bestätigte Geometrien; keine automatische technische Prüfung oder Aktivierung.

Die Kreuzungsnotiz stammt aus dem importierten Entwurf. Eigene Entscheidungen stehen separat darunter. Der Gesamtimport übernimmt vorhandene Freigaben mit ihrer ursprünglichen Evidenz und kontrolliert deren Geometrie-Hash. Der einfache Einzelrundenimport hingegen startet als neue Prüfung. Neue Entscheidungen werden noch nicht in die bisherige RadlNavi-Prüfungsübersicht zurückgeschrieben und aktivieren keine Ansagen.

## Andere Bildrunden und Städte

```powershell
python tools/junction-review/run.py import-radlnavi --source docs/large-junction-analysis/review-batch-09-nine-lanes-images/review-data.json --project .local/junction-review/mein-projekt --id mein-projekt --city München --district "Auswahl neun Fahrspuren"
python tools/junction-review/run.py serve --project .local/junction-review/mein-projekt --port 8766
```

Optional: `--numbers 47 49` oder `--area gebiet.geojson`. Die Gebietsauswahl akzeptiert eine GeoJSON-Polygongeometrie ohne Löcher und filtert nach Kreuzungsmittelpunkten. Stadt und Stadtteil sind frei wählbar; die Basis ermittelt noch keine Kandidaten allein aus einem Ortsnamen.

Für einen anderen Datenlieferanten steht `import --source projekt.json --project ...` bereit. Es erwartet das allgemeine Datenformat aus [ARCHITECTURE.md](ARCHITECTURE.md), ohne RadlNavi-Abhängigkeit.

Ein identischer Import bleibt unverändert. Geänderte Importdaten brauchen ausdrücklich `--refresh`. Frühere Imports und Entscheidungen bleiben archiviert; Entscheidungen betroffener Kreuzungen werden ungültig. Entfernen vorhandener Kreuzungen beim Refresh wird verweigert; für Teilmengen ein eigenes Projekt anlegen. Geometriekorrekturen werden bei geändertem Quelldatensatz archiviert und müssen am neuen Vorschlag geprüft werden.

Nur einen Server pro Projekt starten und den Import/Refresh bei beendetem Server ausführen. Verschiedene Projekte können auf verschiedenen Ports laufen. Gleichzeitige Browseransichten desselben Servers sind durch Versionsprüfungen geschützt.

```powershell
python tools/junction-review/run.py export --project .local/junction-review/munich --output .local/junction-review/geometrien.json
```

## Prüfen

### Technische Prüfung in der App

Nach **„Geometrie bestätigt“ → „Entscheidung speichern“** startet **„Technische Prüfung“**
(neben „Geometrie speichern“) die bisherige technische Prüfkette für genau diese Kreuzung als
Hintergrundauftrag: Freigabe einfrieren, echte Standardrouten von `api.radlnavi.munichways.de`
abrufen, gerichtete OSM-Korridore, Produktionsklassifikation, Rechts- und Schiebekontrollen.
Spinner und Abbrechen wie bei der Gebietsvorbereitung. Routen und Bericht liegen im Projektordner
unter `technical/<kreuzung>-v<revision>-<zeit>/`, nicht in Git. Das Ergebnis wird nur übernommen,
wenn Freigabe und Geometrie während der Prüfung unverändert blieben; ein bestehender Live-Stand
bleibt erhalten. Die Prüfung aktiviert oder deployt nichts.

- **Standardfall – fertig geprüft:** alle Links-/Geradeaus- und Rechtsbeziehungen bestanden oder
  ausdrücklich ausgeschlossen. Danach folgt nur noch die gesonderte Aktivierung.
- **Sonderfall – Nachbearbeitung nötig:** jede offene Beziehung mit Ursache (z. B. Straßenarme
  nicht automatisch zuordenbar, Route führt nicht durch die Fläche, innerer Weg nicht belegt).
- **Innere Straßenverbinder** werden nur nach strengen Regeln automatisch zugelassen: Die echte Route
  liegt höchstens 1,25 m auf einem legal befahrbaren Weg ohne Rad-/Zugangsverbot, nur dessen
  Abschnitte vollständig innerhalb der Fläche zählen, die Einbahnrichtung bleibt gerichtet geprüft.
  Bei parallelen gleich nahen Wegen wird nicht geraten. Zugelassene OSM-IDs stehen im Ergebnis.
- **Radweg/Fahrbahn gleichwertig** (Arcisstraße, BA05 P8 Balanstraße): Liegen in einem Arm genau
  zwei Exits (bzw. Entries) nebeneinander – einer auf einer legal befahrbaren Straße ohne
  `bicycle=use_sidepath`, einer auf einem Radweg, höchstens 15 m entfernt, gleiche Richtung ±45° –,
  ist der Radweg nicht benutzungspflichtig. Beide erhalten dieselbe Ansage statt eines Ausschlusses
  „Mehrere Ausfahrten“. Ein als „normale Hinweise“ markierter Anschluss (z. B. Maximilianstraße
  Exit-1) wird nie gepaart.
- **Route umfährt die Kreuzung:** Eine Rechtskontrolle, deren echte Standardroute die Fläche gar
  nicht berührt, gilt als bestanden (kein Makro möglich). Links/geradeaus nur, wenn die gleichwertige
  Ausfahrt vom selben Entry bestanden hat; die Beziehung bleibt dann bei normalen Hinweisen.

**Ausdrücklich ausschließen:** Im Bereich „Technische Prüfung in der App“ eine Fahrbeziehung wählen,
Grund eintragen, „Ausschließen“. Der Ausschluss ist eine Ansageentscheidung, ändert die
Geometriefreigabe nicht, steht im Änderungsverlauf und gilt ab der nächsten technischen Prüfung
(dort bleiben normale Ansagen). „Aufheben“ entfernt ihn wieder.

Die Schaltfläche ist nur im RadlNavi-Repository verfügbar (Backend und Prüfskripte nötig).
Prüfskript für einen Fall auch direkt:
`python docs/large-junction-analysis/verify_app_site.py --project <projekt> --site <id> --out <ordner>`.

**Status in der Liste:** Bestätigt (Technik ausstehend) → Technisch geprüft (noch nicht live;
„aktiviert, Deployment ausstehend“ nach der Branch-Aktivierung) → **Live** (magenta, nur für den
live verifizierten aktuellen Geometriestand). Die öffentliche Karte zeigt dieselben Stufen.

**Aktivieren** aller App-geprüften Standardfälle eines Projekts (nur Branch, kein Deployment):
`python docs/large-junction-analysis/activate_app_checks.py --project <projekt-id> --batch batch-NN
--prefix review-batch-NN-<name> --version <backend> --catalog-version munich-big-junctions-vNN
--authorization "<Freigabe>"`. Vergibt K-Nummern, spielt alle echten Routen gegen den
zusammengeführten Katalog ab und kopiert Bericht und Routen ins Repository (Beispiel Batch 15, BA05).
Wird eine bereits aktive Kreuzung nachträglich geändert, neu bestätigt und in der App geprüft,
ersetzt `--replace <site-id>` ihren Katalogeintrag an derselben Stelle; die K-Nummer bleibt
(Beispiel Batch 16: K110 mit Fahrbahn-Gates Exit-5/Entry-6).
Wird eine bisher geteilte Kreuzung als eine gesamte Kreuzung neu geprüft (neue Site-ID), steht
die Ersetzung ausdrücklich in `docs/large-junction-analysis/junction-supersessions.json`. Die
technische Prüfung nimmt die ersetzten Live-Kreuzungen dann aus dem Vergleichskatalog; die
Aktivierung entfernt sie aus dem Katalog und setzt ihre Sites auf „ausgeschlossen“ mit der neuen
K-Nummer. Nach dem Deployment trägt `mark_deployed_live.py` sie als „ersetzt“ ein (Beispiel
Batch 24: BA08 P1 als K146 ersetzt K35/K37 Landsberger Straße / Trappentreustraße).
Ein Sonderfall, den Thomas mit seinen einzelnen Fehlern freigibt, wird mit
`--accept-special <site-id>` aktiviert: Jeder Prüfpunkt muss eine deaktivierte Beziehung
betreffen (dort normale Ansagen). Beim Abspielen darf eine deaktivierte Route nur dann eine
Ansage dieser Kreuzung bekommen, wenn sie tatsächlich durch die Anschlüsse einer aktiven,
geprüften Beziehung gleicher Art fährt (Beispiel Batch 17: K117 Elsenheimerstraße).

Nach jedem erfolgreichen Backend-Deployment werden alle ausgelieferten Kreuzungen auf „Live“
gesetzt: `python docs/large-junction-analysis/mark_deployed_live.py --run-id <run>`. Das Skript
liest den Katalog aus dem Produktions-Commit und setzt nur Kreuzungen, die dort exakt so wie im
Branch aktiviert ausgeliefert werden; danach Karte neu veröffentlichen (`publish-map`).

### Batch-Prüfungen und Nachbearbeitung

Technische RadlNavi-Ergebnisse in die Karte zurückübernehmen:

Die zehn Fälle der Bezirksrunde BA01–BA03 einschließlich K89 und der Wiedervorlagen
K44/K46 sind als Batch 12 eingefroren. Offline reproduzieren mit
`python docs/large-junction-analysis/verify_ba01_ba03_project.py`; `--import-results`
übernimmt die Ergebnisse fingerprintgebunden in ihre jeweiligen Projekte. Bestehende
Live-Beziehungen bleiben als live dokumentiert; bestandene Wiedervorlagen bleiben bis
zur gesonderten Aktivierung deaktiviert. Die internen Prüfnummern ab 101 vergeben keine
neuen K-Nummern. Stachus nutzt für die ausdrücklich freigegebene Geradeausbeziehung
die vorhandene Winkelprüfung, ohne einen fehlenden vierten Arm zu erfinden.

Die nachfolgenden Ansageentscheidungen zu P2/P7 und die Lachnerstraßen-Prüfung K06
stehen in Batch 13: `python docs/large-junction-analysis/verify_guidance_followups.py`
(offline), optional `--import-results`. Die erste Regelversion bleibt archiviert;
`approved-v2.json` enthält zusätzlich die bestätigte südliche Gleichwertigkeit bei P7.
Gleichwertige Straße-/Radweg-Ausgänge brauchen eine ausdrückliche Zuordnung zum selben
Straßenarm; die Straßenklasse allein erteilt keine Ausnahme. Wechselt das Routing auf
einen ausdrücklich gleichwertigen Entry, wird die tatsächlich nachgewiesene Beziehung
verwendet und als abgedeckt dokumentiert, ohne doppelte überlappende Makros anzulegen.

```powershell
python tools/junction-review/run.py import-technical --report docs/large-junction-analysis/review-batch-09-nine-lanes-routes.json
```

Der Bericht braucht eine Bindung an die exakt bestätigten Geometrie- und Quellfingerprints. Abweichende oder inzwischen geänderte Fälle werden abgelehnt. Ein erneuter identischer Import bleibt unverändert. Prüfentscheidung und Aktivierungsstand werden nicht geändert. Nach Änderungen am Python-Werkzeug einen laufenden Server mit `Strg+C` beenden und wieder mit `start` starten.

Kurzer Arbeitsstand für weitere Aufgaben, ohne große Geometriedateien zu lesen:

```powershell
python tools/junction-review/run.py status --project .local/junction-review/munich
```

Mit `--json` entsteht ein kompakter Maschinenbericht mit Status, Revision, veralteten Entscheidungen, fehlenden Straßenarmzuordnungen und Wiedervorlagen.

```powershell
python -m unittest discover -s tools/junction-review/tests -p 'test_*.py'
node --test tools/junction-review/tests/test_map.mjs tools/junction-review/tests/test_area_ui.mjs tools/junction-review/tests/test_gate_ui.mjs
```

Die Python-Tests verwenden K47–K50 als echte Importreferenz und temporäre Projekte. Dazu kommen eingefrorene OSM-Topologien, simulierte 502-/HTML-Fehler, Cache, Auftragsabbruch und getrennte Projektzugriffe. JavaScript-Tests prüfen echte UI-Ereignisbehandlungen für Fehlerversuch/Wiederholung, sichtbare Suchtreffer, Spinner/Abbruch, Doppelklick, Vierpunktflächen und korrigierbare Selbstüberschneidungen. Diese Tests ersetzen keine visuelle Browserprüfung. Sie verändern keine Freigaben. Ein eigener GitHub-Workflow führt beide Prüfungen aus.

## Weitere Ausbaustufen

Die technische Kartenrunde vom 21.11.2026 (26 neue bestätigte Münchner Fälle) lässt sich
ohne Netzabruf reproduzieren:

```powershell
python docs/large-junction-analysis/verify_munich_project.py
```

`--collect` ergänzt fehlende echte Standardrouten, `--import-results` übernimmt passende Ergebnisse
in das lokale München-Projekt. Der eingefrorene Freigabestand bleibt unverändert; Import nur bei
übereinstimmenden Geometrie- und Quellfingerprints. Mehrdeutige Ausfahrten und nicht nachgewiesene
Beziehungen bleiben deaktiviert. Das Kommando ändert weder Laufzeitkatalog noch Deployment.

Gespeicherte Projekte lassen sich im Bereich „Kreuzungen“ auswählen und mit „Umbenennen“ benennen.
Der Anzeigename wird separat im lokalen Projekt gespeichert; ID, Gebiet, Geometrien und Prüfentscheidungen
bleiben unverändert. Der Name bleibt auch nach Neustart und Quelldatenaktualisierung erhalten.

Fehlende Geometrien im bestehenden Projekt ohne LLM vorbereiten:

```powershell
python tools/junction-review/run.py prepare-open --project .local/junction-review/munich
```

Nur offene Fälle ohne Geometrie werden ergänzt. Kleine OSM-Kartenabfragen landen im lokalen
`preparation-cache`; erfolgreiche Entwürfe werden bei Wiederholung übersprungen.
Freigegebene Geometrien, Ausschlüsse, IDs und Nummern bleiben erhalten. Entscheidungen in anderen
lokalen Projekten werden als Hinweis markiert, damit sie nicht nochmals geprüft werden müssen.
Eine räumliche Zuordnung ist kein automatischer Freigabetransfer. Unklare Fälle bleiben offen.
`preparation-report.json` enthält vorbereitete, verknüpfte, unklare und fehlgeschlagene Fälle.
Die Vorschläge benötigen weiterhin eine Sichtprüfung; technische Prüfung und Aktivierung folgen separat.

1. Vorschlagsqualität mit weiteren echten Geometrien prüfen; die automatischen Flächen bleiben unbestätigte Heuristiken.
2. Strassenarmdefinitionen bearbeiten; Hinzufuegen, Verschieben, Loeschen und Zusammenlegen von Anschluessen sind implementiert.
3. RadlNavi-Adapter für technische Fahrbeziehungsprüfung und Rückmeldung in die bestehende Übersicht.

Standardfälle sollen durch wiederholbare Regeln bearbeitet werden. LLM-Unterstützung ist für benannte Sonderfälle vorgesehen und wird von dieser Basis nicht aufgerufen.

## Hintergrundkarte

Die [OSM-Standardkacheln](https://operations.osmfoundation.org/policies/tiles/) werden direkt vom Browser geladen, mit sichtbarer Attribution, Browser-Cache und Referer. Nur Kacheln im sichtbaren Ausschnitt werden angefordert; kein Vorabdownload. Die Datenprüfung funktioniert auch ohne Hintergrundkarte. Flächen, Wege und Tiles verwenden dieselbe Web-Mercator-Projektion; gespeicherte Geokoordinaten bleiben WGS84.

### Entry/Exit hinzufügen

Im Anschlusseditor Typ (Entry/Exit), vorhandenen Straßenarm und bei parallelen Wegen den OSM-Zielweg auswählen. "Punkt hinzufügen: auf Karte setzen" wählen und auf den Weg nahe der Flächengrenze klicken. Die Grenze folgt dem Punkt; bei mehr als 12 m Abstand zuerst die Fläche erweitern. Fahrtrichtung und OSM-Zulässigkeit werden geprüft. Neue Punkte erhalten fortlaufende Nummern, bestehende bleiben unverändert. Erst "Geometrie speichern" übernimmt den Entwurf.

P5-Test: Der südliche parallele Straßenabschnitt ist OSM-Weg **3302001**, `highway=residential`. Als **Exit** dem Straßenarm **Arm-3 (Entry-1)** zuordnen und nahe der südöstlichen Flächengrenze setzen. P5 wird durch die Implementierung nicht verändert.
