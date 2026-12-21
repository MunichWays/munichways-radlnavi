# RadlNavi (radlnavi.munichways.de)

Radkarte und Routenplaner fürs Fahrrad, beruhend auf OpenStreetMap. RadlNavi
zeigt, wie angenehm sich Wege mit dem Rad fahren lassen, und plant Routen über
angenehme Wege. Es liefert Karte und Routen für die Website
[radlnavi.munichways.de](https://radlnavi.munichways.de) und für die
[MunichWays App](https://github.com/MunichWays/munich-ways-app).
Teil der [MunichWays-Übersicht](https://github.com/MunichWays).

*English: bike map and route planner based on OpenStreetMap. Worldwide basic
map colouring and BRouter routes; in Bavaria its own rating (OSM `class:bicycle`,
otherwise the MunichWays formula) and OSRM routing; in Munich extra details.
FastAPI backend, React frontend, Google Cloud Run. Quick start below.*

## Worum geht es

| Gebiet | Radkarte | Routing |
|---|---|---|
| **Weltweit** | Basis-Färbung nach Art und Oberfläche des Wegs (im Browser aus den Daten der Hintergrundkarte, `frontend/src/coarseRatingStyle.ts`) | [BRouter](https://brouter.de/brouter/) |
| **Bayern** | Level 1: OSM-Tag `class:bicycle`; Level 2: [MunichWays Formel](https://radlnavi.munichways.de/formel/) aus OSM-Daten. Wöchentlich als `cycling-rating.pmtiles` gebaut | eigenes OSRM-Routing in drei Varianten: *Standard*, *Direkt* (zügig, für Alltagswege), *Entdecken* (ruhiger) |
| **München** | zusätzlich Straßendetails aus der Masterliste (V20) | Geheimtipps aus der Masterliste bevorzugt das *Entdecken*-Routing |

Zu jeder Route gibt es den **Radl-Komfort**: wie viel der Strecke grün, gelb,
rot oder schwarz bewertet ist. Die Farben und Regeln erklärt die Seite
[So bewertet RadlNavi die Wege](https://radlnavi.munichways.de/formel/)
(Quelle: `frontend/public/formel/`).

## Bausteine

| Ordner | Was | Technik |
|---|---|---|
| [`frontend/`](frontend/) | Website mit Karte und Routenplanung | React, Leaflet, Node 20 |
| [`backend/`](backend/) | API: Routen-Proxy, Komfort-Analyse, geteilte Routen, Warm-up | Python, FastAPI, SQLite (`geo.db`) |
| [`routing/`](routing/) | Routing-Graph und Profile (`bike.lua`, `direct.lua`, `discovery.lua`) | [OSRM](https://project-osrm.org) |
| [`ops/`](ops/) | Kartenbau-Skripte, Monitoring, Nutzungs-Dashboard | Bash, PowerShell, Python |
| [`tools/`](tools/) | Hilfswerkzeuge, z. B. [Kreuzungs-Review](tools/junction-review/README.md) | Python |

## Lokal starten

Es gibt zwei Wege. Welcher passt, hängt davon ab, was du ändern willst.

### Nur das Frontend ändern

Das Frontend läuft lokal und nutzt für Routen die produktive MunichWays-API.
Docker und Backend sind nicht nötig. Voraussetzung: Node.js 20 und npm.

```sh
cd frontend
npm install --legacy-peer-deps   # nur beim ersten Mal oder nach Änderung der Abhängigkeiten
npm start
```

Dann <http://localhost:3000> öffnen. `--legacy-peer-deps` ist nötig, weil der
verwendete Leaflet-Fork die Peer-Abhängigkeit von `leaflet.vectorgrid` nicht
erfüllt. Die Weiterleitung zur API steht in `frontend/src/setupProxy.js` und
gilt nur für `npm start`.

### Alles lokal (Frontend, Backend, Routing)

Für Änderungen in `backend/` oder `routing/` oder für einen Test aller Dienste.
Voraussetzung: Docker mit Docker Compose.

```sh
docker compose up --build
```

| Dienst | Adresse |
|---|---|
| Frontend | <http://localhost> |
| Backend-API | <http://localhost:8000> (Version: `/version`) |
| Routing (OSRM) | <http://localhost:8080> |

Der erste Build lädt den Kartenausschnitt von Geofabrik und baut den
Routing-Graphen; das dauert. Für schnelle Tests mit winzigen Daten:
`--build-arg GEO_REGION=europe/monaco` (backend) bzw. `REGION=europe/monaco`
(routing). Beenden mit `Ctrl+C`, aufräumen mit `docker compose down`.

Varianten *Direkt* und *Entdecken* lokal:

```sh
docker compose -f compose.yaml -f compose.direct.yaml -f compose.discovery.yaml up --build
```

Dann im Browser `http://localhost/?variant=direct` bzw. `?variant=discovery`.

### Tests

- Frontend: `cd frontend && npm test`
- Routing-Profile und Backend: siehe Workflows `routing-tests.yaml` und
  `frontend-tests.yaml` in `.github/workflows/`.

## Wo läuft es

Alles läuft im Google-Cloud-Projekt `munichways-radlnavi-prod`, Region
`europe-west3` (Frankfurt), auf Cloud Run. Die Domains
`radlnavi.munichways.de` und `api.radlnavi.munichways.de` zeigen per Firebase
Hosting auf die Dienste. Die Bewertungskarte liegt im öffentlichen Bucket
`munichways-radlnavi-prod-tiles`. Ohne Anfragen laufen keine Instanzen
(Minimum 0), dadurch bleiben die Kosten niedrig.

| GitHub-Workflow | Wann | Was |
|---|---|---|
| Karten- und Routing-Build | sonntags (Karte, Standard-Routing, Bewertungskarte), am 1. des Monats (Direkt, Entdecken), manuell | neue OSM-Daten, Routing-Graphen |
| Deploy backend | manuell | neue API-Version |
| Deploy frontend | manuell; montags und dienstags automatisch, wenn neue V20-Daten da sind | neue Website-Version |
| Deploy discovery routing | manuell | Entdecken-Variante |

## Weiterführend

- [Betrieb: Builds, Kartenregionen, Deployment, Bayern](docs/betrieb-kartenbau.md)
- [Radl-Komfort API](docs/api-comfort.md)
- [Entdecken-Routing (Discovery)](docs/discovery.md)
- [Versionen und Releases](RELEASES.md)
- [Routing-Profile](routing/README.md), [Frontend](frontend/README.md), [Monitoring](ops/README.md)
- [Gehende Strecken an Start und Ziel](docs/endpoint-pushing-access.md),
  [Pilot große Kreuzungen](docs/big-junction-pilot-api.md),
  [Straßendetails V20 (#35)](docs/issue-35-v20-details/implementation.md)
- Weitere Analysen und Messungen: [`docs/`](docs/)
