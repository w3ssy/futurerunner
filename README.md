# Futurerunner

Privates, passwortgeschütztes Start-Terminal im Stil eines Auto-HUD: Uhrzeit, Wetter und Schnee für Köln-Deutz, die Top-Beiträge von Hacker News, Orbit TV (ISS-Livebilder, Raketenstarts, Replays) und Social-Signale (Instagram, TikTok).
Frontend mit React, TypeScript und Vite. Ein einzelner Fastify-Dienst übernimmt Login, API, Wetter- und News-Abruf und liefert im Betrieb auch das gebaute Frontend aus. Es gibt keine Datenbank.

## Lokale Entwicklung

Voraussetzung: Node.js ≥ 22.12

```bash
npm install
cp .env.example .env
npm run hash-password              # Passwort verdeckt eingeben → DASHBOARD_PASSWORD_HASH in .env eintragen
npm run session-secret           # Ausgabe als SESSION_SECRET in .env eintragen
npm run dev                        # API auf :3000, Vite auf http://localhost:5173 (leitet /api weiter)
```

Weitere Befehle:

| Befehl | Zweck |
| --- | --- |
| `npm test` | Servertests (Login, Sperre, Ablauf, Logout, Wetter-, News- und TV-Cache, Ausfall, Social-Format) |
| `npm run build` | Typprüfung, Frontend nach `dist/client`, Server nach `dist/server` |
| `npm start` | Gebaute Version starten (mit `NODE_ENV=production` liefert sie das Frontend aus) |

Demo-Zahlen für die Social-Leiste gibt es nur mit `SOCIAL_DEMO_MODE=true`. Sie sind in der Oberfläche als „Demo-Modus“ gekennzeichnet.

## Betrieb hinter dem Reverse-Proxy (Proxmox-Homelab)

```bash
cp .env.example .env      # Hash und Secret eintragen, NODE_ENV=production
docker compose up -d --build
```

Ohne Compose:

```bash
docker build -t futurerunner .
docker run -d --name futurerunner --env-file .env -e NODE_ENV=production -e TRUST_PROXY=1 -p 3000:3000 futurerunner
```

Den Passwort-Hash kannst du auch im Container erzeugen: `docker run --rm -it futurerunner node scripts/hash-password.mjs`. Das `docker-compose.yml` hängt das Volume `futurerunner-data` unter `/data` ein, damit ein in der Oberfläche geändertes Passwort Neustarts und Updates übersteht.

Für den Reverse-Proxy (Nginx Proxy Manager, Caddy, Traefik o. Ä.):

- **HTTPS am Proxy beenden** und an `http://<host>:3000` weiterleiten. Im Produktionsbetrieb ist das Cookie `Secure`, Login funktioniert deshalb nur über HTTPS.
- **`TRUST_PROXY` setzen**, damit die Login-Sperre echte Client-IPs sieht. Möglich sind die Anzahl der Hops (`1`) oder, sicherer, die Proxy-IP bzw. das Proxy-Netz (`10.0.0.5`, `10.0.0.0/24`). Der Proxy muss `X-Forwarded-For` und `X-Forwarded-Proto` setzen und den `Host`-Header durchreichen (oder `X-Forwarded-Host` setzen).
- Wenn der Proxy den Host umschreibt, `PUBLIC_ORIGIN=https://start.example.lan` setzen. Das ist für die Herkunftsprüfung beim Login nötig.
- Port 3000 nur für den Proxy erreichbar machen (Bind-Adresse in `docker-compose.yml` oder Firewall).
- Healthcheck: `GET /healthz` (öffentlich, ohne Daten).

## Präsentation auf einem Wandbildschirm

`/praesentation` zeigt im Wechsel Lagekarte (Umgebung, dann Deutschland), Wetter, Control Center, Social und Nachrichten. Folien ohne Daten werden übersprungen. Eine neue Warnung für Zuhause (DWD ab Stufe 2, NINA) oder ein Flugzeug-Notfall unterbricht den Ablauf und steht 60 Sekunden auf der Karte. Reihenfolge und Dauer stehen in [src/presentation/slides.ts](src/presentation/slides.ts).

Angemeldet genügt der Knopf „Präsentation“ in der Kopfleiste. Ein fest hängender Bildschirm bekommt einen Link, mit dem er sich auch nach Sitzungsablauf und Serverneustart selbst wieder anmeldet:

1. Schlüssel erzeugen (`npm run session-secret`), als `DISPLAY_KEY` in die `.env` eintragen und neu starten.
2. Auf dem Bildschirm `https://<Adresse>/praesentation#key=<DISPLAY_KEY>` öffnen, am besten im Kiosk-Modus: `msedge --kiosk "<Link>" --edge-kiosk-type=fullscreen` oder `chrome --kiosk "<Link>"`.
3. In Windows den Energiesparmodus und das Abschalten des Bildschirms deaktivieren. Der Browser hält den Bildschirm zusätzlich wach, soweit er darf (nur über HTTPS).

Handy oder Tablet: Ist `DISPLAY_KEY` gesetzt, zeigt der Knopf „QR-Code“ in der Kopfleiste des Dashboards denselben Link zum Scannen. Das Dashboard dafür über die Adresse öffnen, die auch das Handy erreicht, nicht über `localhost`.

**Wer den Link hat, sieht alle gezeigten Daten, auch den Standort von Zuhause auf der Karte.** Der Zugang kann das Passwort nicht ändern und öffnet das Dashboard nicht, die Daten-Endpunkte kann er aber lesen. Zum Widerrufen einen neuen `DISPLAY_KEY` setzen und neu starten; eine Passwortänderung sperrt den Link nicht. Falsche Schlüssel zählen auf die Login-Sperre.

Tasten: Leertaste hält an, ← und → blättern, F schaltet Vollbild. Jede Nacht gegen 4 Uhr lädt die Seite einmal neu, damit neue Versionen ankommen.

## Sicherheit

- Es gibt genau einen Zugang. Das Passwort liegt nur als scrypt-Hash in `DASHBOARD_PASSWORD_HASH`, das Cookie-Geheimnis in `SESSION_SECRET`. Ohne beide Werte startet der Dienst nicht.
- **Passwort ändern:** In der Kopfleiste unter „Passwort“. Das aktuelle Passwort ist Pflicht, das neue braucht mindestens 12 Zeichen. Der neue scrypt-Hash wird in `DATA_DIR/password.json` gespeichert (Standard `./data`, im Container `/data`, nur für den Besitzer lesbar) und hat ab dann Vorrang vor `DASHBOARD_PASSWORD_HASH`. Falsche Eingaben des aktuellen Passworts zählen auf die Login-Sperre. Nach der Änderung werden alle anderen Sitzungen abgemeldet. **Passwort per Befehl setzen** (z. B. vergessen), ohne `.env` und ohne Neustart: `docker compose exec futurerunner node scripts/set-password.mjs` (lokal `npm run set-password`). Der Befehl fragt das neue Passwort verdeckt ab und schreibt `password.json`; der Dienst übernimmt es sofort und meldet alle Sitzungen ab. Alternativ schlägt ein neu gesetzter `DASHBOARD_PASSWORD_HASH` das gespeicherte Passwort, `password.json` wird dann beim Start verworfen.
- Sitzungen werden serverseitig im Speicher gehalten, das Cookie ist signiert und hat die Flags `HttpOnly`, `SameSite=Lax` und in Produktion `Secure`. Nach `SESSION_TTL_HOURS` (Standard 12 h) läuft die Sitzung ab. Logout löscht sie serverseitig. **Ein Neustart des Dienstes meldet ab.**
- Login-Sperre: Nach 5 Fehlversuchen innerhalb von 15 Minuten wird die IP 15 Minuten gesperrt. Zusätzlich gibt es eine globale Grenze von 50 Fehlversuchen. Wird sie erreicht, ist der Login für alle gesperrt, auch für dich. Das ist der Schutz gegen verteilte Angriffe. Alle Werte lassen sich in `.env` anpassen.
- `/api/session`, `/api/weather`, `/api/news`, `/api/tv` und `/api/social` verlangen eine gültige Sitzung. Login, Logout und die Passwortänderung (`/api/password`, zusätzlich mit Sitzung) lehnen fremde `Origin`-Header ab.
- Das Frontend-Bundle enthält keine Umgebungsvariablen und keine Daten, alles wird nach dem Login per API geladen. Dazu kommen CSP, `X-Frame-Options: DENY`, `no-store` für die API und `noindex`.
- Die CSP erlaubt zusätzlich nur den YouTube-Player (`youtube-nocookie.com`, `youtube.com/iframe_api`) und den X-Player (`studio.x.com`). Die Referrer-Policy ist `strict-origin-when-cross-origin`, weil YouTube-Einbettungen ohne Referer nicht laufen. Dabei wird nur die Origin übertragen. Externe Links tragen weiterhin `noreferrer`.

## Wetter

- Abruf serverseitig bei [Open-Meteo](https://open-meteo.com/) (ohne API-Schlüssel) für Köln-Deutz (50,9375° N, 6,9736° O), Zeitzone `Europe/Berlin`, 16 Tage Prognose.
- Angezeigt werden die aktuellen Werte, fünf Tage ab heute und der nächste Tag mit Schneefall (`snowfall_sum` ≥ 0,1 cm oder ein Schnee-Wettercode) samt Menge, sofern vorhanden.
- Die Daten bleiben 10 Minuten im Speicher. Fällt Open-Meteo aus, wird der letzte erfolgreiche Abruf mit dem Hinweis **„Veraltet“** angezeigt. Ein neuer Versuch folgt frühestens nach 60 s. Gab es noch keinen erfolgreichen Abruf, antwortet die API mit 503 und die Oberfläche zeigt einen Fehlerzustand.
- Die Tagesgrenze wird erst beim Ausliefern berechnet. Auch ein älterer Stand beginnt nach Mitternacht deshalb mit dem richtigen „Heute“.

## Hacker News

- Abruf serverseitig über die offizielle API (`topstories.json`, danach je Beitrag `item/<id>.json`), standardmäßig die Top 10.
- Angezeigt werden Platz, Titel, Domain, Punkte und Kommentare. Der Titel führt zum Artikel, die Kommentarzahl zur HN-Diskussion. Links werden nur übernommen, wenn sie `http`/`https` sind. Gelöschte Beiträge entfallen.
- Cache 10 Minuten. Bei Ausfall bleibt der letzte Stand mit **„Veraltet“** sichtbar, ohne jeden Stand antwortet `/api/news` mit 503.

## Stadtszene

- 20 Hintergründe in `design/assets/hintergruende/` (morgen/tag/abend/nacht × klar/bewoelkt/nebel/regen/schnee), aufbereitet mit `python scripts/build-scenes.py` nach `src/assets/design/scene/`.
- Tageszeit aus Sonnenauf- und -untergang, Wetterlage aus dem aktuellen Wetter. Wechsel werden weich überblendet; beim Laden spult ein kurzer Zeitraffer durch einen ganzen Tag bis zur aktuellen Szene.
- Silvester: Am 31.12. zählt die Uhr ganztägig bis Mitternacht (Europe/Berlin), die letzten zehn Sekunden groß; bis 2 Uhr folgt der Neujahrsgruß. `?event=silvester` zeigt Countdown und Feuerwerk an jedem Tag.
- Zum Testen erzwingt `?scene=tag-schnee` (o. Ä.) eine Szene.

## Rheinpegel Köln

- Kapsel neben der Schneemeldung: Wasserstand am Pegel Köln mit Tendenz (steigend/fallend/gleich, aus den letzten 3 Stunden), Wassertemperatur, Abfluss und Verlauf der letzten 48 Stunden.
- Quelle: [PEGELONLINE](https://www.pegelonline.wsv.de/) der Wasserstraßen- und Schifffahrtsverwaltung, REST-API v2 ohne Schlüssel (`RHINE_STATION`, Standard `KÖLN`). Je Aktualisierung zwei Anfragen.
- Ab Kölner Hochwassermarke I (6,20 m) bzw. II (8,30 m) oder bei Einstufung „Hochwasser“ durch PEGELONLINE erscheint ein Hinweis als Text; bei „Niedrigwasser“ ebenso.
- Der Abfluss bestimmt das Strömungstempo der Wasserbewegung im Stadtbild.
- Cache 15 Minuten (so oft kommen neue Messwerte). Bei Ausfall bleibt der letzte Stand mit **„Veraltet“** sichtbar, ohne jeden Stand antwortet `/api/rhine` mit 503.

## Control Center

- Panel in der rechten Spalte zwischen Orbit TV und Hacker News: offene Tasks (mit neuen der letzten 7 Tage), offene IT-Tickets (Zammad, je Quelle), erledigte Tasks der letzten 7 Tage und die Speicherauslastung je System. Ab 80 % belegt wird der Balken orange, ab 90 % rot; Details (GB, Stand) im Tooltip.
- Quelle: FW+ Control Center in Notion, aufbereitet vom n8n-Workflow „API · Control Center Kennzahlen“. Der Server ruft den Endpunkt per Header-Auth ab (`CONTROL_CENTER_URL`, `CONTROL_CENTER_HEADER`, `CONTROL_CENTER_TOKEN`); der Token bleibt in der `.env`.
- Die Antwort wird gegen das erwartete Format (`schema_version: 1`) geprüft, unplausible Werte fallen weg.
- Cache 5 Minuten. Bei Ausfall bleibt der letzte Stand mit **„Veraltet“** sichtbar, mit verständlichem Grund (z. B. „Zugang abgelehnt – Token prüfen“). Ohne jeden Stand antwortet `/api/control-center` mit 503, ohne Konfiguration mit 404.

## Köln-Ticker

- Laufband im n-tv-Stil unten im Stadtbild, gespeist aus dem RSS-Feed des [Kölner Stadt-Anzeigers](https://www.ksta.de/koeln) (Ressort Köln, `TICKER_FEED_URL`).
- Neueste Meldungen zuerst, standardmäßig 20 aus den letzten 36 Stunden. Jede Meldung zeigt Uhrzeit, Ressort bzw. Stadtbezirk und Schlagzeile und führt zum Artikel. Artikel hinter der Bezahlschranke tragen „KStA+“. Gewinnspiele und Fremdlinks fallen heraus.
- Das Band hält an, solange die Maus darauf liegt oder ein Link den Fokus hat. Bei „Bewegung reduzieren“ steht es still und lässt sich seitlich scrollen.
- Cache 5 Minuten. Bei Ausfall bleibt der letzte Stand mit **„Veraltet“** sichtbar, ohne jeden Stand antwortet `/api/ticker` mit 503.

## Felder im Stadtfenster

- Uhr, Wetter, Rhein, Lagekarte, Köln Live, Vorschau und Control Center teilen sich Rahmen und Titelzeile ([src/components/ScenePanel.tsx](src/components/ScenePanel.tsx), [src/styles/panels.css](src/styles/panels.css)).
- Ein Klick auf die Titelzeile klappt ein Feld auf oder zu. Eingeklappt steht dort das Wichtigste, z. B. „6° Klar“, der Pegel oder ein fast voller Speicher. Der Zustand bleibt im Browser gespeichert.
- **Verschieben:** Erst oben „Layout“ einschalten (Schloss offen), dann das Feld an der Titelzeile ziehen. Nach dem Laden ist das Layout immer gesperrt. Es rastet in einem unsichtbaren Raster (48 × 32) und an Nachbarkanten ein, verdeckte Felder weichen aus oder tauschen den Platz. `Esc` bricht ab. Mit der Tastatur: Pfeil des Felds fokussieren, dann `Umschalt` + Pfeiltasten. „Anordnung zurücksetzen“ oben rechts im Stadtfenster (nur entsperrt) stellt den Standard wieder her.
- Die Anordnung steht ein Jahr lang im Cookie `fr-layout`, also je Browser. Gespeichert sind Anteile statt Pixel, sie passt sich deshalb der Fenstergröße an ([src/arrange.ts](src/arrange.ts), [src/useArrange.ts](src/useArrange.ts)). Unter 781 px Breite gilt immer die feste Reihenfolge.

## Lagekarte

- Kleines, durchscheinendes Feld neben der Uhr; ein Klick öffnet die Karte im ganzen Stadtfenster. Dort: Ziehen, Mausrad oder zwei Finger, Tasten `+` `−` `0` und Pfeile, `Esc` schließt. Die verdeckte Stadtszene pausiert solange.
- **Ganze Welt:** Die große Karte lässt sich bis zur Weltkarte herauszoomen (oder Weltkugel-Knopf); „DE“ zeigt ganz Deutschland, `0` führt zurück nach Hause. Live-Daten gibt es für Deutschland (orange umrandet), Flugzeuge, Radar und Erdbeben auch etwas darüber hinaus. Das Gebiet steht als `REGION` in [src/map/geo.ts](src/map/geo.ts), als `bbox` in [server/config.ts](server/config.ts) und in den beiden Skripten unten. Weit herausgezoomt blendet die Karte Flugzeuge und Messpunkte aus.
- **Zuhause:** `HOME_LAT` und `HOME_LON` in der `.env` setzen Markierung, Startausschnitt, Entfernungsringe, „Bis Zuhause“ und den Ort, für den Warnungen in der Titelzeile stehen (Standard Köln-Deutz). Der Punkt kommt erst nach der Anmeldung vom Server und steht weder im Repository noch im Bundle. Wetter und Internet-Störungen bleiben bei Köln.
- **Angaben neben der Karte** beziehen sich auf den sichtbaren Ausschnitt: Warnungen und die nächsten Flugzeuge, sortiert nach Abstand zur Kartenmitte. Gleichartige Warnungen abseits der Mitte sind zusammengefasst. Notfälle (Transpondercode 7500, 7600, 7700) stehen immer da, auch außerhalb des Ausschnitts. Das kleine Feld bleibt bei Zuhause.
- **Alle Angaben** (Knopf oben rechts oder „und 5 weitere“ in der Seitenleiste) legt eine Übersicht über die Karte ([src/components/MapBoard.tsx](src/components/MapBoard.tsx)): alles im Ausschnitt ungekürzt in Spalten, Unwetter und NINA mit vollem Text, alle Flugzeuge, Internet, Erdbeben und die höchsten Strahlungswerte. Es erscheinen nur eingeschaltete Ebenen. Ein Klick auf einen Eintrag zeigt ihn auf der Karte, `Esc` führt zurück zur Karte.
- **Kartengrundlage** neu erzeugen: `node scripts/build-map.mjs`. Rund um Köln ist sie am genauesten.
- **Ebenen** lassen sich einzeln schalten (im Browser gespeichert, gilt auch für das kleine Feld). Neue Ebenen kommen in `LAYERS` in [src/map/layers.ts](src/map/layers.ts).

| Ebene | Quelle | Cache |
| --- | --- | --- |
| Flugzeuge, 250 Seemeilen um die Mitte Deutschlands | [adsb.fi](https://adsb.fi), Reserve [adsb.lol](https://adsb.lol) (ODbL) | 8 s |
| Polizei, Rettung, Militär, Behörden (Zeichen vor dem Namen) | [plane-alert-db](https://github.com/sdr-enthusiasts/plane-alert-db) (ODbL) | 7 Tage |
| Foto zum angeklickten Flugzeug | [airport-data.com](https://airport-data.com), © jeweilige Fotografen | 24 h |
| Regenradar: letzte Stunde und 2 Stunden Vorhersage | [DWD](https://www.dwd.de) GeoServer (RV) | alle 5 min neu |
| Unwetterwarnungen (nur Deutschland) | [DWD](https://www.dwd.de) GeoServer | knapp 4 min |
| NINA-Warnungen: Katastrophenschutz, KATWARN, BIWAPP, Hochwasser, Polizei | [BBK](https://warnung.bund.de) | knapp 2 min |
| Erdbeben der letzten 30 Tage | [EMSC](https://www.seismicportal.eu) | knapp 4 min |
| Strahlung (Gamma-Ortsdosisleistung, Stundenmittel) | [BfS](https://odlinfo.bfs.de) | 20 min |
| Internet-Störungen: Messpunkte im Umkreis von 50 km | [RIPE Atlas](https://atlas.ripe.net) | knapp 5 min |
| Internet-Störungen: Erreichbarkeit in Nordrhein-Westfalen | [IODA](https://ioda.inetintel.cc.gatech.edu), Georgia Tech | knapp 5 min |
| Internet-Standorte: Rechenzentren und Vermittlungsstellen | © OpenStreetMap-Mitwirkende (ODbL) | fest im Projekt |

- **Regenradar** ([server/radar.ts](server/radar.ts)): In der großen Karte unten abspielen oder am Regler ziehen, „Jetzt“ springt zur neuesten Messung. Die Leiste lässt sich einklappen, das merkt sich der Browser. Das kleine Feld zeigt immer die neueste Messung, sie ist beim DWD etwa 5 bis 10 Minuten alt. Links vom Farbwechsel im Regler liegen Messungen, rechts die Vorhersage des DWD. Bilder kommen nur bei Bedarf über `/api/radar/<id>`, der Browser fragt den DWD nie direkt. Der Browser glättet das 1-km-Raster des DWD und färbt es neu ein ([src/map/rainPaint.ts](src/map/rainPaint.ts)); sehr kleine, heftige Schauer wirken dadurch etwas schwächer als gemessen. Grau heißt: keine Radardaten (nur innerhalb Deutschlands markiert).
- Warnflächen sind gefüllt, solange die Warnung gilt; angekündigte haben nur einen gestrichelten Rand. Die Flächen liegen wie Ebenen übereinander, zu sehen ist immer nur die oberste: höchste Stufe zuerst, dann Gültiges vor Angekündigtem, dann das kleinere Gebiet. In der großen Karte trägt jede Fläche ein rundes Zeichen für die Art (Wind, Schnee, Hochwasser, Brand …), bei angekündigten Unwettern nur umrandet; kleine Flächen bekommen es erst beim Hineinzoomen. Ein Klick auf die Fläche zeigt die Meldung und was dort sonst noch gemeldet ist, ein Klick in Seitenleiste oder Übersicht holt die Fläche nach vorn. Die Art ergibt sich aus dem Namen der Warnung ([src/map/warningKinds.ts](src/map/warningKinds.ts)); Unbekanntes bekommt ein „!“. Im kleinen Feld erscheinen Warnungen erst ab Stufe 2.
- **NINA** ([server/nina.ts](server/nina.ts)) steht für Brände, Gefahrstoffe, Bombenfunde, Ausfälle von Strom oder Wasser, Hochwasser und Zivilschutz. Ein Klick auf Fläche oder Zeichen zeigt Verhaltenshinweise und Meldung. In der Titelzeile des kleinen Felds steht, was zu Hause gilt, aus dem Umkreis von 10 km nur „Gefahr“ und „Extreme Gefahr“. Unwetter und Entwarnungen aus NINA werden weggelassen. Fehlt ein Teil der Daten, steht dort „NINA unvollständig“.
- `/api/hazards` liefert die vier Quellen ohne Radar mit eigenem Stand: Fällt eine aus, zeigt nur ihre Ebene „Fehler“, der letzte Stand bleibt sichtbar. Abschalten (samt Radar) mit `HAZARDS_ENABLED=false`.
- **Aktualität:** Die Caches laufen kurz vor der nächsten Abfrage der Karte ab (Flüge 10 s, Warnungen 2 min). Jede Ebene nennt ihren Stand. Erreicht der Browser den Server nicht, steht auf der Karte „Warnungen nicht aktuell“; er versucht es spätestens nach 30 Sekunden und sofort bei wiederhergestelltem Netz erneut.
- **„Neu“** markiert Warnungen für Zuhause, die seit dem letzten Ansehen dazugekommen sind ([src/map/seen.ts](src/map/seen.ts), je Browser gespeichert). Das Zeichen verschwindet, wenn die große Karte geschlossen wird. Verlängert der DWD eine Warnung nur, gilt sie nicht als neu. Einen Ton gibt es nicht.
- **Internet**, nur für Köln und NRW ([server/internet.ts](server/internet.ts), [src/map/internet.ts](src/map/internet.ts)) meldet sich nur, wenn etwas auffällt: dann in der Titelzeile des kleinen Felds, in der Seitenleiste und mit roten Punkten auf der Karte. Sonst steht nur „ok“ am Schalter der Ebene, bei einer ausgefallenen Quelle „Fehler“.
  - Für NRW vergleicht der Server, wie viele Netzblöcke gerade antworten, mit dem Mittel der letzten 24 Stunden. Ab 4 % weniger gilt das als auffällig; in vier Wochen Dezember 2026 waren es höchstens 1,8 %. Die Werte sind rund 20 bis 30 Minuten alt.
  - Messpunkte stehen bei Freiwilligen und in Rechenzentren, ihr Standort ist nur auf etwa 1 km genau. Ein Netz wird erst genannt, wenn in 6 Stunden mindestens 3 und 30 % seiner Messpunkte ausfallen. Das ist ein Hinweis, keine Störungsmeldung des Anbieters.
  - Internet-Standorte (Rechenzentren, Vermittlungsstellen) sind anfangs ausgeschaltet und nur so vollständig wie OpenStreetMap. Neu erzeugen: `node scripts/build-internet.mjs`.
  - RIPE Atlas erlaubt nur nicht kommerzielle Nutzung. PeeringDB (Internet-Knoten) ist bewusst nicht dabei, die Bedingungen schränken Speichern und Wiedergabe ein.
  - Abschalten mit `INTERNET_ENABLED=false`.
- Die Karte ersetzt keine amtliche Warn-App.
- Flugzeuge im Umkreis von 185 km um Köln, Farbe nach Höhe. Hubschrauber haben ein eigenes Symbol (erkannt an ADS-B-Kategorie, Typ oder Kennzeichen `D-H…`). Ein Klick (Karte oder Liste) zeigt die Angaben, die Karte bleibt stehen. Erst „Flugzeug folgen“ in den Angaben lässt sie weich dorthin gleiten und mitgehen, bis man sie selbst verschiebt oder etwas anderes auswählt ([src/map/follow.ts](src/map/follow.ts)). Ein Klick auf eine Notfallmeldung springt einmal zum Flugzeug. In den Angaben stehen Typ, Kennzeichen, Höhe, Tempo, Kurs und Entfernung. Notfallcodes (7500, 7600, 7700) erscheinen rot. Flugzeuge am Boden und ohne ADS-B-/MLAT-Position fehlen; verschwindet eines aus den Daten, bleibt es 60 Sekunden grau als „Kein Signal“ stehen und blendet dann aus (`LOST_MS` in [src/map/aircraft.ts](src/map/aircraft.ts)).
- **Foto:** Beim Anklicken holt der Server ein Vorschaubild (150 × 100) nach ICAO-Adresse von airport-data.com ([server/aircraftPhotos.ts](server/aircraftPhotos.ts)) und merkt es sich 24 Stunden im Speicher. Der Browser fragt dort nicht selbst an. Fotograf und Link stehen darunter, ein Klick öffnet das große Foto. Nicht jedes Flugzeug hat eines. ICAO-Adressen werden nach einer Abmeldung neu vergeben, airport-data.com liefert dann noch das Foto des Vorgängers. Deshalb erscheint ein Foto nur, wenn [adsbdb.com](https://www.adsbdb.com) die Adresse unter dem gerade gemeldeten Kennzeichen führt.
- **Zeichen vor dem Namen:** Polizei, Rettung, Militär, Behörde oder Zivil ([server/aircraftRegistry.ts](server/aircraftRegistry.ts)). Der Server holt die Liste als Ganzes und speichert sie nach ICAO-Adresse in `<DATA_DIR>/aircraft-registry.json`; dafür wird kein einzelnes Flugzeug nachgefragt. Regeln für Rufnamen und Kennzeichen gehen vor (z. B. `HUMMEL…` und `D-HNW…` = Polizei NRW, `CHX…` = Christoph-Rettungshubschrauber). „Zivil“ heißt: nirgends als etwas anderes bekannt.
- Quelle: [adsb.fi](https://adsb.fi) (ohne Schlüssel, höchstens 1 Abruf je Sekunde, nur private, nicht kommerzielle Nutzung, Nennung mit Link Pflicht). Antwortet sie nicht, springt [adsb.lol](https://adsb.lol) ein (ODbL, ohne Schlüssel 500 Abrufe am Tag); ist dort die Hälfte verbraucht, streckt der Server den Rest bis zum Zurücksetzen. Beide werden nur vom Server abgefragt und höchstens alle 8 Sekunden (`AIRSPACE_CACHE_SECONDS`, mindestens 5). Die Miniatur aktualisiert alle 30, die große Karte alle 10 Sekunden; dazwischen rechnet der Browser mit Kurs und Tempo weiter, höchstens 60 Sekunden. Abschalten mit `AIRSPACE_ENABLED=false`.
- Bei Ausfall bleibt der letzte Stand mit **„Veraltet“** sichtbar, ohne jeden Stand antwortet `/api/airspace` mit 503.
- Kartengrundlage: © [OpenStreetMap](https://www.openstreetmap.org/copyright)-Mitwirkende (ODbL), Küsten und Seen Natural Earth, fest in `src/assets/map/base-map.json`. Im Betrieb wird kein Kartenserver abgefragt. Neu erzeugen: `node scripts/build-map.mjs`. Die Weltkarte stammt von [Natural Earth](https://www.naturalearthdata.com) (gemeinfrei), liegt in `src/assets/map/world-map.json` und wird erst mit der großen Karte geladen: `node scripts/build-world.mjs`.

## Orbit TV

Kleiner Röhrenfernseher neben der Wetteranzeige, mit SpaceX als Hauptprogramm. Er startet stumm, lässt sich ausschalten und merkt sich Modus und Ein/Aus im Browser.

| Modus | Verhalten |
| --- | --- |
| **AUTO** | Reihenfolge: SpaceX-Start live → Countdown zum SpaceX-Start (60 Minuten vor bis 15 Minuten nach T-0, nur bei bestätigtem, minutengenauem Termin) → andere Starts live → ISS (Sen, Ersatz NASA). Umgeschaltet wird auf den Originalstream von SpaceX (X-Player), sonst auf bestätigte YouTube-Übertragungen. Laufen mehrere gleichrangige, bleibt die aktuelle. |
| **ISS** | Immer ISS (Sen, bei Ausfall NASA). Bleibt aktiv, bis AUTO gewählt wird. |
| **REPLAY** | Aufzeichnung des jüngsten SpaceX-Starts: Original auf X (startet per Klick), sonst YouTube; ersatzweise ein anderer Anbieter. |

- **SpaceX zuerst:** „Nächster SpaceX-Start“ zeigt immer den nächsten SpaceX-Termin, auch wenn ein anderer Anbieter früher startet; in den letzten 24 Stunden hervorgehoben. YouTube-Übertragungen Dritter (z. B. Spaceflight Now) sind der Ersatz, wenn der Originalstream fehlt.
- **X-Player:** SpaceX überträgt auf X. Eingebettet wird `studio.x.com/embed/broadcast/<ID>`, wie auf spacex.com. Die ID kommt aus der Launch Library, in den letzten 24 Stunden vor dem Start ersatzweise von `content.spacex.com` (höchstens alle 10 Minuten). Live ist ein Broadcast nur, wenn `api.x.com/1.1/broadcasts/show.json` `RUNNING` meldet, geprüft von 60 Minuten vor bis 90 Minuten nach T-0 einmal pro Minute, sonst alle 15 Minuten. Endete ein Broadcast vor T-0, stammt er von einem abgebrochenen Versuch und wird ignoriert. Ist die Statusabfrage gestört, erscheint der Player von 5 Minuten vor bis 30 Minuten nach T-0 auch ohne Bestätigung. Beide Schnittstellen brauchen keinen Schlüssel, sind aber nicht offiziell dokumentiert und können sich ändern. Den Ton regelt der X-Player selbst, der Drehknopf ist dann gesperrt.
- **Quellen:** [Sen](https://www.youtube.com/@Sen) (`TV_SEN_VIDEO_ID`) und NASA (`TV_NASA_VIDEO_ID`) als Video-IDs in `.env`. Startdaten aus der [Launch Library 2](https://thespacedevs.com/llapi) v2.3.0 (`mode=detailed`, Feld `vid_urls`).
- **Umschalten auf YouTube** nur mit `YOUTUBE_API_KEY`: Alle bekannten Kandidaten werden gebündelt mit `videos.list` geprüft. Umgeschaltet wird nur bei gesetztem `actualStartTime`, leerem `actualEndTime` und `status.embeddable = true`. Die Prüfphase läuft von 30 Minuten vor bis 90 Minuten nach dem Starttermin, dort einmal pro Minute, sonst alle 15 Minuten. Bei 403/429 pausiert die Prüfung eine Stunde. Der Schlüssel verlässt den Server nie.
- **Nicht einbettbar:** Gesperrte Einbettungen und andere Anbieter zeigen „Beim Anbieter ansehen“, der aktuelle Sender läuft weiter. Meldet der Player einen Fehler, wird das Video 10 Minuten übersprungen. Fallen beide ISS-Sender aus, erscheint „Kein Signal“ mit dem nächsten bekannten Start.
- **Termine** in Europe/Berlin, so genau wie die Quelle sie kennt. „≈ geschätzt“ bei Stunden- oder gröberer Genauigkeit und bei Status TBD/TBC. „↷ verschoben“ mit altem Termin, wenn sich T-0 um mindestens 15 Minuten nach hinten bewegt. Verschiebungen werden ab dem Start des Dienstes beobachtet.
- **Launch Library schonen:** Kommende Starts alle 15 Minuten, vergangene stündlich, für alle Tabs gemeinsam. Ein eigenes Stundenbudget (Standard 12 von 15 erlaubten) gilt für alle Anfragen zusammen. Bei 429 folgt eine Pause laut Serverangabe, mindestens 15 Minuten und mit jeder weiteren 429 doppelt so lang (höchstens 2 h). Ohne Startdaten bleibt die ISS verfügbar.
- **Streamwechsel:** Wenn Sen oder NASA eine neue Live-ID vergeben, die neue ID unter `youtube.com/@Sen/live` bzw. `@NASA/live` ablesen und in `.env` eintragen.
- Bei `prefers-reduced-motion` startet kein Video automatisch (Schaltfläche „Abspielen“), Einschalt- und Rauscheffekte entfallen.

## Schutz externer APIs

Externe Dienste werden nie öfter als nötig abgefragt. Das ist serverseitig erzwungen und durch Tests abgesichert:

- Nur der Server ruft externe Dienste ab. Der Browser spricht ausschließlich mit dem eigenen Server. Ausnahme: Control Center und Social fragt der Server für die Statistik alle `STATS_POLL_SECONDS` selbst ab, auch ohne Anmeldung.
- Ein Ergebnis bleibt im Speicher, Wetter und Hacker News 10 Minuten, Social 15 Minuten. Tabs, Auto-Refresh und „Aktualisieren“ lesen aus diesem Speicher.
- Gleichzeitige Anfragen teilen sich einen laufenden Abruf.
- Nach einem Fehler wartet der Server, beim Wetter 60 s, bei Hacker News 2 min und bei Social 5 min. Es gibt keine Wiederholungsschleifen.
- Untergrenzen in der Konfiguration (Wetter: Cache ≥ 60 s, Wartezeit ≥ 30 s; Hacker News: Cache ≥ 120 s, Wartezeit ≥ 60 s, höchstens 30 Beiträge; Social: Cache ≥ 300 s, Wartezeit ≥ 60 s). Kleinere Werte verhindern den Start.
- Jeder echte externe Abruf wird als `Externer Abruf` geloggt (Level `info`).

Größenordnung beim Wetter: höchstens etwa 144 Abrufe pro Tag, egal wie viele Tabs offen sind. Das freie Kontingent von Open-Meteo liegt bei 10.000 Abrufen pro Tag. Hacker News: höchstens 144 Aktualisierungen mit je 11 Anfragen pro Tag.

Neue Social-Anbieter werden in `createSocialService` automatisch in `CachedProvider` eingepackt und erben diesen Schutz.

## Social-Anbindung

Alle Plattformen nutzen dasselbe Format `SocialMetric` aus [shared/types.ts](shared/types.ts):

```ts
{ platform: 'instagram' | 'tiktok', account: string | null, followers: number | null, likes: number | null,
  timestamp: string | null, status: 'not_connected' | 'connected' | 'demo' | 'error',
  source: 'none' | 'demo' | 'api' | 'n8n', message: string | null }
```

Ein neuer Anbieter setzt das Interface `SocialProvider` in [server/social.ts](server/social.ts) um und wird in `createSocialService` registriert. Daten von außen, etwa von einem n8n-Workflow, werden mit `parseSocialMetric` geprüft. Beide Plattformen haben einen eigenen Abruf ohne API-Schlüssel, ohne Drittanbieter und ohne KI. Sie lesen die öffentliche Profilseite, ein leerer Kontoname bedeutet „Nicht verbunden“:

| Variable | Abruf | Zahlen |
| --- | --- | --- |
| `TIKTOK_ACCOUNT` | [server/tiktok.ts](server/tiktok.ts): JSON `__UNIVERSAL_DATA_FOR_REHYDRATION__` auf `tiktok.com/@konto` | Follower, Likes |
| `INSTAGRAM_ACCOUNT` | [server/instagram.ts](server/instagram.ts): Vorschau-Zeile `og:description` auf `instagram.com/konto/` | Follower (ab ca. 10.000 von Instagram gerundet) |

Das sind keine offiziellen Schnittstellen. Ändert die Plattform ihre Seite oder sperrt sie Abrufe, zeigt die Leiste den letzten Stand bzw. „Fehler“.

## Statistik der Kennzahlen

Die drei Control-Center-Kennzahlen (Tasks, Tickets, Erledigt) und die Social-Zahlen (Instagram-Follower, TikTok-Follower und -Likes) werden dauerhaft in `<DATA_DIR>/stats` festgehalten, im Docker-Betrieb also im Volume `/data`. Der Server holt Control Center und Social selbst ab (beim Start nach 1 s, dann alle `STATS_POLL_SECONDS`, Standard 900, mindestens 300; `STATS_POLL=false` schaltet das ab) und zeichnet auf, auch ohne offenen Browser. Dabei nutzt er denselben Cache wie die Oberfläche, die externen Abrufe bleiben also begrenzt. Die Oberfläche liest nur noch vom Server, auch die Tagesänderung. Demo- und Fehlerwerte zählen nicht.

- **`events.jsonl`:** jede Änderung eines Werts als Zeile `{"t":"…","id":"cc:open","v":12}`, nur anhängen. Daraus lässt sich später alles auswerten.
- **`state.json`:** aktueller Wert und je Kalendertag (Europe/Berlin) Start, Ende, Minimum, Maximum.
- **„+X / −X“ hinter den Zahlen** ist die Änderung seit Tagesbeginn. Der Tagesbeginn ist der letzte Wert vor Mitternacht. Lief der Server um Mitternacht nicht, zählt die Messung, die näher an Mitternacht liegt, damit nach einer Pause nicht der Zuwachs mehrerer Tage als „heute“ erscheint. Die Anzeige überlebt Neuladen und Serverneustart und beginnt um Mitternacht bei 0.
- **Verlauf:** Ein Klick auf eine Kennzahl öffnet die Kurve über 7, 30 oder 90 Tage mit Trend, Höchst- und Tiefststand der gesamten Aufzeichnung, Tageswerten und CSV-Export. Tage ohne Aufzeichnung sind gestrichelt überbrückt.
- **Abruf zur Auswertung** (angemeldet): `/api/stats?days=90` als JSON, `/api/stats?format=csv&days=365` als CSV für Excel.
- Beide Dateien in `data/` sichern (Volume-Backup), sie sind die einzige Quelle der Historie.

## Grafiken

Fernsehgehäuse, Tasten, Drehknopf, Paneele, Kapsel, Vorschauleiste sowie Kopf- und Fußleiste stammen aus dem Entwurf `design/futurerunner-mockup.png`. `python scripts/cut-ui.py` (benötigt Pillow) schneidet sie neu nach `src/assets/ui/`, entfernt eingebrannte Texte und macht das Fernsehglas transparent. Die Rahmen werden per CSS `border-image` als 9-Slice skaliert, alle Texte, Daten und Bedienelemente darauf sind echte Komponenten.

## Struktur

```
server/   Fastify: config, password (scrypt), auth (Sessions, Login-Sperre), weather, news, tv, social, app
shared/   gemeinsame Typen (nur Typen, keine Werte)
src/      React-Frontend: Konsole mit Stadtfenster (Rasterbild Köln-Deutz in src/assets, als WebP ausgeliefert, Segmentuhr, Wetter, Vorschauleiste), Orbit TV als Röhrengerät, HN-Paneel, Signalleiste, Login; CSS mit Design-Tokens
scripts/  hash-password.mjs, cut-ui.py (schneidet die UI-Grafiken aus dem Entwurf)
design/   futurerunner-mockup.png – Entwurf, Quelle für src/assets/ui/*
```
