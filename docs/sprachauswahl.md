# RadlNavi auf Englisch (Issue #37)

Das Web-Frontend gibt es auf Deutsch und Englisch. Ab Frontend 2.5.0.

## Welche Sprache erscheint

Die Sprache wird in dieser Reihenfolge bestimmt:

1. `?lang=en` oder `?lang=de` in der Adresse,
2. die zuletzt im Menü gewählte Sprache (`localStorage`, Schlüssel `radlnavi.language`),
3. die Browsersprache: Beginnt die erste bevorzugte Sprache mit `de`, gilt Deutsch, sonst Englisch,
4. sonst Deutsch.

Der Umschalter **DE | EN** steht oben im Planer neben den Logos. Die Wahl gilt
sofort, ohne Neuladen; Route, Zwischenziele und Kartenansicht bleiben erhalten.
Ein `lang`-Parameter wird dabei aus der Adresse entfernt, damit die gespeicherte
Wahl beim nächsten Laden gilt. Das `lang`-Attribut der Seite wird mitgesetzt.

## Was übersetzt ist

- Planer, Kontextmenü, Legende, Bewertungsstufen, Radl-Komfort, Dauer und Entfernung
- Fehlermeldungen, Dialoge (Import, Teilen, Impressum, „Über RadlNavi“), Tooltips und `aria-label`
- Wegdetails: Feldnamen und OSM-Werte (Oberfläche, Straßenart, Fahrradregelung …)
- Abbiegehinweise über `osrm-text-instructions` in der gewählten Sprache
- Prüffenster „Hinweise prüfen“ samt App-Ansagevorschau; Kreuzungsansagen kommen aus dem
  Katalog (`de`/`en`), die übrigen Kreuzungstexte aus dem Frontend
- GPX-Import und -Export: Meldungen und Standardnamen
- Zahlen und Datumsangaben im Format der Sprache (`de-DE` bzw. `en-GB`)
- Adresssuche: Nominatim mit `accept-language`; Münchner Straßennamen bleiben deutsch

## Was deutsch bleibt

- Inhalte der V20-Masterliste (Ist-Situation, Beschreibung, Maßnahmen …)
- Straßen- und Ortsnamen
- externe Seiten (Bewertungskriterien, Datenschutzerklärung, Nutzungsbedingungen); die englische
  Oberfläche kennzeichnet solche Links mit „(German)“
- die Quellenangabe des Luftbilds Bayern
- die öffentliche Kreuzungskarte `/kreuzungspruefung/`: Dort wird die Sprache nicht erkannt
- interne Fehlertexte des Wegdetail-Workers; auf Englisch erscheint stattdessen eine allgemeine Meldung

## Technik

- `frontend/src/i18n.ts`: Wörterbuch `de`/`en`, `t(key, params)` mit `{platzhalter}`,
  Spracherkennung, Umschalten. Ohne React, damit der Wegdetail-Worker es importieren kann.
- `frontend/src/useLanguage.ts`: Hook, der Komponenten beim Umschalten neu zeichnet.
- `frontend/src/index.tsx` erkennt die Sprache einmal vor dem Rendern, außer auf `/kreuzungspruefung/`.
- Ohne Erkennung (z. B. in Tests) gilt Deutsch; die bestehenden Tests mit deutschen Texten laufen unverändert.
- `frontend/src/i18n.test.tsx` prüft, dass jeder Schlüssel in beiden Sprachen mit denselben
  Platzhaltern vorhanden ist, ebenso die OSM-Wertelisten, dazu Erkennung und englische Ausgaben.

Neue Texte: Schlüssel in beiden Wörterbüchern ergänzen; der Typ von `en` meldet fehlende Schlüssel schon beim Kompilieren.

## How to test – Handy und Beta

- Browser auf Englisch, RadlNavi öffnen. Erwartet: Oberfläche auf Englisch, Umschalter zeigt EN.
- Auf DE umschalten und neu laden. Erwartet: Deutsch bleibt gewählt.
- `…/?lang=en` öffnen. Erwartet: Englisch, unabhängig von Browser und gespeicherter Wahl.
- Route berechnen. Erwartet: Abbiegehinweise, Legende, Radl-Komfort und Dauer auf Englisch;
  Straßennamen und V20-Wegdetails deutsch.
- Route über eine große Kreuzung, „Hinweise prüfen“. Erwartet: Kreuzungsansage auf Englisch.
- GPX teilen bzw. importieren und Fehlerfall (z. B. Route nicht berechenbar). Erwartet: Meldungen auf Englisch.
- `/kreuzungspruefung/` mit englischem Browser. Erwartet: weiterhin deutsch.
