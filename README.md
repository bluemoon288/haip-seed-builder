# HAIP Seed Builder

Lokale Desktop-Webanwendung zum Verwalten von Hotel-Stammdaten als JSON und zum Erzeugen einer TypeScript-Seed-Datei. Der Builder arbeitet dateibasiert und greift weder auf eine Datenbank zu noch verändert er HAIP-Dateien außer der ausdrücklich konfigurierten `packages/database/src/seed.ts`.

## Voraussetzungen

- Node.js 20.19+ oder 22.12+
- npm
- Für die HAIP-Integration: lokaler Zugriff auf die HAIP-Installation und Schreibrechte im Seed-Verzeichnis

## Installation und Entwicklung

```bash
npm install
npm run dev
```

Öffnen Sie die angezeigte Vite-Adresse (standardmäßig `http://127.0.0.1:5173`). Der Webserver und die API binden ausschließlich an `127.0.0.1`; die Hotelkonfigurationen bleiben auf dem Rechner. Der Express-API-Server läuft auf Port `3001`.

## Produktions-Build

```bash
npm run build
npm start
```

Rufen Sie anschließend `http://127.0.0.1:3001` auf. Die gebaute Oberfläche wird vom lokalen Express-Server ausgeliefert.

Weitere Befehle:

```bash
npm run check       # TypeScript-Prüfung von Server und Oberfläche
npm run build:server
npm test
```

## Windows-Nutzung

Starten Sie PowerShell oder die Eingabeaufforderung im Projektordner und führen Sie `npm install` sowie `npm run dev` aus. Konfigurieren Sie in **HAIP Integration** den absoluten Installationspfad, zum Beispiel `C:\test\testhaip`. Der Seed-Zielpfad wird automatisch als `packages\database\src\seed.ts` ergänzt. Der Zielordner muss bereits vorhanden sein. Verwenden Sie in Pfaden keine Anführungszeichen.

## HAIP-Integration und Seed-Erzeugung

1. Öffnen Sie **HAIP Integration** und hinterlegen Sie den Pfad zur HAIP-Installation.
2. Erfassen Sie ein Hotel und seine Stammdaten bzw. importieren Sie eine vorhandene `hotel.json` oder `seed.ts`.
3. Wählen Sie **Seed generieren**. Pflichtfelder und Referenzen zwischen Kategorien, Zimmern, Gästen, Reservierungen und Rate Plans werden geprüft.
4. Die erzeugte Datei wird in `generated/seed.ts` sowie als versionierter Export in `exports/` gespeichert.
5. Ist ein HAIP-Pfad konfiguriert, sichert die Anwendung die aktuelle Seed-Datei zuerst in `backups/` und kopiert anschließend die neue Datei zum konfigurierten Ziel.

Die Anwendung führt keinen HAIP-Code aus und kann eine beliebige HAIP-spezifische Seed-Implementierung nicht erraten. Prüfen Sie beim ersten Einsatz die Seed-Struktur Ihrer HAIP-Version und passen Sie **Seed-Template** (`templates/seed.template.ts`) einschließlich benötigter Imports und Aufruflogik entsprechend an. Alle zwölf Datenplatzhalter müssen erhalten bleiben. Das Standard-Template exportiert die Hotelkonfiguration als TypeScript-Objekt.

## Daten, Backups und Rollback

- Hotelkonfigurationen: `data/hotel-<hotel>.json`
- Anwendungseinstellungen: `data/settings.json`
- Vor dem Überschreiben einer vorhandenen HAIP-Seed und vor jeder Wiederherstellung wird eine unveränderte Kopie in `backups/` angelegt.
- **Backups** zeigt Dateiname, Zeitpunkt und Größe. Dateien können angesehen, heruntergeladen, wiederhergestellt oder gelöscht werden.
- Bei der Wiederherstellung wird die aktuell installierte Seed nochmals als Backup aufgehoben. Wählen Sie bei Bedarf dieses neu angelegte Backup für ein Rollback.
- Erzeugte Seeds liegen unter `generated/`; versionierte Seed- und JSON-Exporte liegen unter `exports/`. Aktionen werden in `logs/activity.log` protokolliert.

## Import und Datenmodell

Die Anwendung akzeptiert Hotel-JSON und TypeScript-Seed-Dateien. Der Seed-Importer liest ausschließlich statische Literale aus der Datei; dynamischer Code wird aus Sicherheitsgründen nicht ausgeführt. Erkannt werden die statischen Bereiche Property, Zimmerkategorien, Zimmer, Benutzer, Gäste, Reservierungen, Rate Plans, Services, Housekeeping, Tax Profiles, Kanäle und Booking Engine. Nicht eindeutig abbildbare oder dynamische HAIP-Daten können manuelle Nachbearbeitung erfordern.

Das Hotel-JSON umfasst `property`, `roomTypes`, `rooms`, `users`, `guests`, `reservations`, `ratePlans`, `services`, `housekeeping`, `taxProfiles`, `channels` und `bookingEngine`. IDs werden bei Bedarf als UUIDs erzeugt und bei der Seed-Erzeugung in der Hoteldatei gespeichert, damit Beziehungen bei weiteren Generierungen stabil bleiben.

## Dateisicherheit

Die API akzeptiert nur lokale Verbindungen, und der Seed-Zielpfad ist fest auf `packages/database/src/seed.ts` unterhalb der konfigurierten Installation begrenzt. Es werden keine Datenbankverbindungen oder Migrationen verwendet. Sichern Sie Ihr HAIP-Projekt zusätzlich mit dessen regulärer Versionsverwaltung.
