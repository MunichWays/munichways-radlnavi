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

After merging the release commit, create a matching Git tag when the module is
released, for example `frontend-v1.0.1`, `backend-v1.1.0`, or
`routing-v2.0.0`.

## Releases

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
