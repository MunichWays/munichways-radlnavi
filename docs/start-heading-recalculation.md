# Neuberechnung in Fahrtrichtung (Issue #51)

Bei einer automatischen Neuberechnung kann die App die Fahrtrichtung als
OSRM-Parameter `bearings` für den Startpunkt mitsenden, zum Beispiel
`bearings=270,45;` (Richtung 270°, Toleranz ±45°, kein Wert für das Ziel).
Das gilt für `/route/v1/bike/…` in allen Varianten (Standard, Direkt, Entdecken).
Ohne `bearings` bleibt alles wie bisher.

## Ursache des Feldtests

Auf normalen Straßen hat OSRM `bearings` schon in 2.4.28 ausgewertet
(Augustenstraße, Start 48.1480/11.5622: 0° fährt nach Norden, 180° nach Süden).
Ignoriert wurde die Richtung, wenn der Start näher an einem Schiebeweg als an
einem fahrbaren Weg liegt ([Schiebeanbindung, Issue #19](endpoint-pushing-access.md)).
Dann hat das Backend die Startrichtung verworfen und den Fußweg in beide
Richtungen verlassen. Im Arnulfpark bei der Donnersberger Brücke trifft das auf
viele Punkte zu: An drei geprüften Punkten kamen mit `90,45`, `270,45` und ohne
Parameter dieselben Routen.

## Ablauf im Backend

1. Zuerst wird die Route **ohne** Startrichtung berechnet. Verlässt sie den
   Start bereits innerhalb der Toleranz (`bearing_after` des ersten Steps,
   ersatzweise der Anfang der GeoJSON-Geometrie), wird sie unverändert
   geliefert. Dann bleibt es bei einer Routenberechnung.
2. Sonst wird die Route **mit** Startrichtung berechnet. Ohne eigene
   `radiuses` sucht OSRM eine passende Kante nur bis 25 m um den Startpunkt
   (`radiuses=25;unlimited`), damit kein weiter entfernter Parallelweg gewählt wird.
3. Die Route in Fahrtrichtung wird verwendet, wenn sie den Start tatsächlich
   innerhalb der Toleranz verlässt (eine kurze passende Kante in der Nähe
   genügt nicht; Augustenstraße mit 90° ergab sonst 204° und zwei
   Zusatzmanöver) und wenn sie höchstens
   max(60 s, 20 %) länger dauert als die Route ohne Richtung. Umdrehen kostet
   auf dem Rad selbst Zeit, ein deutlich längerer Weg nach vorn ist aber
   schlechter als einmal zu wenden.
4. Wendet die Route in Fahrtrichtung in den ersten 150 m (Step mit
   `modifier: uturn`), gilt die Route ohne Fahrtrichtung (Issue #53). OSRM
   kostet Wenden nur 20 s und wendet sonst an der nächsten Kreuzung oder in
   einer Wendeschleife. Die App sagte dann „Hier rechts, danach sofort wenden.“
   (01.12.2026, Bernhard-Wicki-Straße unter der Hackerbrücke). So wird das
   Wenden offen am Start angesagt. Wendet die Route erst später, bleibt sie.
5. Gibt es in Fahrtrichtung keine passende Kante (`NoSegment`), keine Route,
   eine Zeitüberschreitung oder ist der Weg deutlich länger, antwortet RadlNavi
   wie ohne `bearings`. Ungültige Angaben werden ignoriert. Eine Neuberechnung
   scheitert also nie an der Fahrtrichtung.

Eigene `radiuses` und `bearings` für weitere Wegpunkte werden unverändert
weitergegeben; die Route ohne Startrichtung behält die übrigen Einträge.
Die Konstanten stehen in `backend/src/app.py` (`HEADING_*`).

## Start auf einem Schiebeweg

Liegt der Start auf einem Schiebeweg, bestimmt die Fahrtrichtung, in welche
Richtung das Startsegment verlassen wird. Zurück über das Startsegment wird
nicht gesucht, damit kein verstecktes Wenden entsteht. Liegt keine Richtung des
Startsegments in der Toleranz (quer liegender Weg, Fußweg-Einbahn entgegen),
gelten wie bisher beide Richtungen. Das gilt auch für vollständig geschobene
Routen. Die anschließende Fahrradroute beginnt am Übergang ohne
Richtungsvorgabe, damit dort normal abgebogen werden kann. Das Ziel ist von der
Startrichtung nie betroffen.

## Aufwand

Nur wenn die Route ohne Richtung entgegen der Fahrt beginnt, rechnet das
Backend ein zweites Mal (nacheinander, live etwa 0,2–0,9 s je Berechnung).

## Tests und Prüfung nach Deployment

`backend/tests/test_start_heading.py` prüft Parser, Richtungswahl am
Schiebeweg (inkl. Einbahn und Ziel), vollständig geschobene Routen, Auswahl
und Rückfall sowie den Weg durch die öffentliche API.

Nach dem Deployment von API, Direkt- und Entdecken-API (dasselbe Backend-Image)
sollten sich im Arnulfpark die Startrichtungen unterscheiden:

```shell
API=https://munichways-radlnavi-api-melvpv5saa-ey.a.run.app
for b in "" "&bearings=90,45;" "&bearings=270,45;"; do
  curl -s "$API/route/v1/bike/11.5362,48.1437;11.5450,48.1440?overview=false&steps=true$b" |
    python -c "import sys,json; s=json.load(sys.stdin)['routes'][0]['legs'][0]['steps'][0]; print(s['mode'], s['maneuver']['bearing_after'])"
done
```

Danach sendet die MunichWays-App bei automatischer Neuberechnung die
Fahrtrichtung mit (eigene Änderung in der App, MunichWays-App #312).
