Source: Landeshauptstadt München, GeodatenService München

Dataset: "Münchner Adressen"
https://opendata.muenchen.de/dataset/adressen_opendata

Resource:
https://karten.muenchen.de/resources/gsm/__docs/adressen_aktuell.txt

License: Datenlizenz Deutschland – Namensnennung – Version 2.0
https://www.govdata.de/dl-de/by-2-0

`munich_streets.txt` contains the unique `STRANAM` values extracted from the
official address dataset. The source dataset is updated weekly.

RadlNavi: check and apply changes (new, removed or renamed streets) with
`node update_munich_streets.mjs` (shows them) and
`node update_munich_streets.mjs --write` (updates the list).
Last update: 2026-12-18 (new: Am Freihamer Park, Margot-Linsert-Str.;
removed: Heckenstallertunnel).
