# Antwortzeit mit Kreuzungsansagen (Issue #54)

Automatische Neuberechnungen mit `junction_guidance=true` brauchten im Feldtest
am 02.12.2026 10,6–13,2 s (Restroute ~12 km). Die App fiel dann auf BRouter
zurück, ohne Ansagen an großen Kreuzungen.

## Ursache

Die OSRM-Aufrufe brauchten nur Millisekunden. Die Zeit ging fast vollständig in
`add_guidance` (`backend/src/big_junctions.py`). Für jede der damals 807
freigegebenen Fahrbeziehungen wurde

- die ganze Route neu vermessen (Länge, Bounding-Box) und
- jedes Routensegment mit jeder Kante der Kreuzungsfläche geschnitten.

Die Grobauswahl per Bounding-Box half bei langen Routen kaum, weil deren Box
große Teile Münchens überdeckt. Lokal gemessen (Entwickler-Laptop):

| Route | Länge | vorher | nachher |
| --- | --- | --- | --- |
| Feldtest 18:10 | 12,9 km | 4,4 s | 0,05 s |
| Feldtest 18:02 | 15,6 km | 5,6 s | 0,06 s |
| Hauptbahnhof → Messestadt West | 12,3 km | 1,06 s | 0,03 s |

Auf Cloud Run (1 CPU, gedrosselt) dauerte es etwa doppelt so lange wie lokal.

## Lösung

`LegIndex` rechnet je Leg einmal vor:

- Segmentlängen und kumulierte Distanzen (in derselben Reihenfolge summiert wie vorher),
- Bounding-Box der Route,
- ein Raster der Segmente (Zellen 0,002°, etwa 150 × 220 m).

Schnittpunkte werden nur noch auf Segmenten nahe der Kreuzungsfläche gesucht und
je Fläche einmal berechnet; jede Fahrbeziehung erhält eine Kopie. Die Ergebnisse
sind bitgenau gleich: Die gespeicherten Ausgaben der drei Routen und alle
Release-Tests mit echten Routen stimmen überein.

## Messen

Jede Antwort von `/route/v1/…` enthält den koordinatenfreien Header
`Server-Timing: routing;dur=…, junctions;dur=…` (Millisekunden). Braucht eine
Antwort mehr als 2 s, schreibt das Backend eine Warnung „Slow route“ mit diesen
Zeiten ins Log, ebenfalls ohne Koordinaten.

```shell
curl -s -o /dev/null -D - "$API/route/v1/bike/11.5591,48.1399;11.6755,48.1338?geometries=geojson&overview=full&steps=true&junction_guidance=true" \
  -H "x-junction-guidance-version: 3" | grep -i server-timing
```

## Neuberechnung mit Fahrtrichtung

Passt die freie Route nicht zur Fahrtrichtung, rechnet das Backend ein zweites
Mal (#51). Jeder Durchlauf kann bis zu 8 s für die Schiebeanbindung brauchen.
Hat schon der erste Durchlauf über 3 s gedauert, gilt jetzt dessen Route
(`HEADING_SECOND_PASS_BUDGET_MS`).

## Cloud Run (geprüft, nicht geändert)

Die API läuft mit 1 CPU (nur während Anfragen), ohne Mindestinstanz, höchstens
2 Instanzen und bis zu 20 parallelen Anfragen je Instanz. uvicorn hat einen
Worker, und der Routen-Endpunkt rechnet blockierend. Parallele Anfragen auf
einer Instanz laufen deshalb nacheinander, und eine langsame Anfrage bremst die
anderen aus. Mit den schnellen Kreuzungsansagen fällt das kaum noch ins Gewicht.
Offen, falls nötig:

- Kaltstarts: eine Mindestinstanz tagsüber (wie bei Entdecken), kostet Geld.
- Parallelität: Routing in einen Thread-Pool auslagern; dafür muss der
  SQLite-Zugriff threadfest werden.
