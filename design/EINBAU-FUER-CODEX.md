# FUTURERUNNER Grafikpaket

Öffne `vorschau.html` im Browser. Die statische Vorschau zeigt alle Grafiken zusammen mit Beispieldaten. Sie dient als Einbauvorlage für das bestehende React/Vite/Fastify-Dashboard.

| Datei in `assets/` | Einsatz |
| --- | --- |
| `koeln-deutz-night.webp` | Bild hinter Standort, Uhr und Wetter im Nachtmodus. Dunkle linke Seite für Text, Dom und DEUTZ-Schild rechts. |
| `chassis-header.webp` | Durchgehende Metallschiene oben. |
| `chassis-footer.webp` | Signalleiste mit orangefarbener Endkappe. |
| `chassis-surface.webp` | Dunkle Metalloberfläche für Innenflächen, Zwischenräume und schmale Layouts. |
| `panel-frame.webp` | Transparenter 9-Slice-Rahmen für Vorschau, Schneemeldung und Hacker News. |
| `orbit-tv-shell.webp` | Einteiliges cremefarbenes Gehäuse mit transparenter Bildschirmöffnung und freier Innenfläche für die Bedienleiste. |
| `orbit-selector.webp` | Bernsteinfarbener Drehknopf als Oberfläche für das vorhandene Bedienelement. |
| `orbit-keycap.webp` | Wiederverwendbare Tastenfläche für AUTO, ISS und REPLAY. |
| `orbit-standby.webp` | Illustriertes Standbild für den TV. „Standbild“ kennzeichnen, sobald dieses Motiv sichtbar ist. |
| `futurerunner-mark.svg` | Separates Logozeichen. Vorhandenes Logo kann ebenfalls verwendet werden. |

## Auftrag für Codex

Integriere das Grafikpaket in das bestehende Dashboard. Nutze die Vorschaudatei für CSS-Geometrie, Ebenen und Proportionen. Lade die Assets über den bestehenden Vite-Assetpfad und ersetze die ausgeschnittenen Dashboardflächen durch die entsprechenden Einzelgrafiken. Verwende die vorhandenen Komponenten und Funktionen für Login, Wetter, Nachrichten, TV und Tagmodus.

- Setze das Desktop-Hauptraster auf ungefähr 2:1. Verwende etwa 10–14 px Abstand zwischen den Hauptteilen. Das linke Wetterpanel endet auf derselben Höhe wie die rechte News-Fläche. Wetter und Nachrichten folgen dem normalen Layoutfluss. Auf schmalen Displays stapeln sich Wetter, TV und News.
- Verwende die Stadtgrafik flächig im Wetterpanel. Behalte Dom, Rheinbrücke und DEUTZ-Schild möglichst im Zuschnitt. Die Uhr bleibt Live-Text mit kompakten Ziffern. Wettericons und die fünf Tage bleiben eigenständige Elemente.
- Verwende den transparenten Panelrahmen mit `border-image-slice: 12%` und ca. 16 px Darstellungsbreite als Ausgangspunkt. Setze die Hintergrundfläche über CSS dahinter. Verwende bei engen Layouts die Metallfläche der Kopf- und Fußzeile, falls Text und Endkappen kollidieren.
- Das TV-Gehäuse hat das Format 1374 × 1145. Für das Player-Rechteck sind links 10 %, oben 17,3 %, Breite 79,5 % und Höhe 52,6 % die Startwerte. Setze das Gehäuse darüber mit `pointer-events: none`. Prüfe die Rundung mit dem echten Player und halte alle Video-Bedienelemente sichtbar. Lege Titel und Tasten als HTML darüber. Markiere die aktive Taste durch Amber, sichtbaren Zustand und `aria-pressed`. Platziere „Läuft“ und „Nächster Start“ kompakt am TV.
- Prüfe im Browser bei 1672 × 941, 1920 × 1024 und etwa 390 px Breite. Prüfe den TV mit echten Streams und langen News-Titeln. Bei den Desktop-Größen sollen mindestens drei News-Einträge vollständig lesbar sein. Prüfe außerdem Login, Tagmodus, Tastatursteuerung und die Wiedergabezustände im Orbit TV.

Die mitgelieferte Vorschau nutzt lokale Bilder und Beispieldaten. Sie ist ein visueller Einbautest für das Paket und verwendet keinen Livestream.
