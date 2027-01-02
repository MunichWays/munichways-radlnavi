# Module versions and releases

RadlNavi versions its independently deployable modules separately:

- `frontend/VERSION`
- `backend/VERSION`
- `routing/VERSION`

The files contain semantic versions (`MAJOR.MINOR.PATCH`) and are the source
for the versions displayed in the frontend. Docker images continue to use the
Git commit as their immutable image tag, so every deployed build remains
traceable.

Before deploying a changed module, update its `VERSION` file:

- `PATCH` for compatible fixes and small improvements
- `MINOR` for compatible new behavior
- `MAJOR` for incompatible changes or a substantial migration

## No Git tags

Releases are not tagged in Git. No workflow or build reads tags:

- The builds take the module's `VERSION` file and the commit
  (`COMMIT_SHA`) and tag the Docker image with the commit.
- Automatic runs decide by schedule and data, not by tags or versions.
  The frontend deploy (`manual-frontend-deploy.yaml`) checks on Monday and
  Tuesday after the weekly V20 publication and builds only when the
  published V20 snapshot differs from the deployed one. The weekly and
  monthly routing build (`weekly-routing-build.yaml`) runs on its schedule.
  Both build `main`.

Older tags (`frontend-v1`, `backend-v1`, `V13`, `V34`, `v2` to `v156`) remain
only as history.

## Release from the branch

A release is deployed from its feature branch first, with the manual workflow
and `--ref <branch>`, for example:

```powershell
gh workflow run manual-frontend-deploy.yaml -R MunichWays/munichways-radlnavi --ref <branch>
```

After the live test the branch is merged to `main`. Merge soon: the next
automatic run builds `main` and would otherwise replace the deployed branch
version.

## Releases

### 2.13.1 (frontend)

- Street details: HTML in the text fields of the Masterliste (for example the
  description of Zwergerstraße) is shown as text with links, not as code.

### 2.13.0 (frontend)

- `?strecke=<name>` opens a Hauptstrecke (munich-ways-app#343), for example
  `https://radlnavi.munichways.de/?strecke=isartalbahnweg-sauerlach`. The names
  are the GPX files of the munichways-daten release, copied into the build.
- A linked or shared route keeps its own start instead of the current position.
- Radl-Komfort also for imported GPX files of RadlNavi.
- The Radl-Komfort panel over the map is smaller on wide screens and folds down
  to one line.
- Street details: the Status-Umsetzung links to the map of the implementation.

### 2.12.0 (frontend)

- RadlVorrang-Netz 2.0 (munich-ways-app#343): the network comes from the V21
  release (`MunichWays_V21.geojson`, `Hauptstrecken.geojson`). Hauptstrecken
  with name and number, Bezirksnetz without names, both switched separately.
- A single Hauptstrecke can be selected; its bar shows the Radl-Komfort, the
  same value as for routes.
- Street details: "Bezirksstrecke" links to the page of the RadlVorrang-Strecken.
- Markers as in the app: start as a blue S, destination as a flag. The cross
  removes a stop completely, empty stops are ignored.
- Legend: show or hide all ratings at once.

### 2.11.1 (backend, then frontend)

- Junctions (backend, catalog v37): K94, K95 and K161–K165; 136 junctions with
  1165 movements. Open: K86, deferred until 2027-02-01.
- New page `/kreuzungsansagen/`: how the junction announcements work and how to
  try the review tool locally; linked from the public junction map.
- Public junction map: current live state, coloured legend on the map, large map
  view, review notes collapsed, no bare OSM ids in names.
- Review tool: the first `start` in a fresh checkout creates an example project.

### 2.10.0 (frontend and backend, together)

Frontend:

- Start window: checkbox "Beim Start nicht mehr anzeigen (30 Tage)" hides it
  for 30 days (browser storage); main menu → Über RadlNavi still opens it and
  can undo the choice.
- Address search: if Nominatim finds nothing, a typo in a Munich street name
  is corrected with the city's street directory and searched again, as in the
  app ("Ruppert-Meyer-str" finds Rupert-Mayer-Straße). The list is
  `frontend/public/search/munich_streets.txt`; check and update it with
  `node frontend/update_munich_streets.mjs [--write]`.
- Search suggestions outside Bavaria no longer carry the note "außerhalb
  Bayerns – Route mit BRouter".
- Sources: a © at the left of the map's attribution line opens all sources
  (incl. the street directory, dl-de/by-2-0).

Junctions (backend 2.10.0, catalog v36):

- K147–K160 (BA17–BA22), K13 Arnulfstraße / Landshuter Allee trimmed to its
  clear movements; every junction in its district project.
