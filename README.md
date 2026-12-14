# HAIP Seed Builder

HAIP Seed Builder ist eine lokale Desktop-Anwendung (Tauri 2, React, TypeScript, Vite und Rust) zur Verwaltung von Hoteldaten und zum Erzeugen einer `seed.ts`. Die produktive Anwendung verwendet native Tauri-Kommandos für Dateioperationen. Sie startet keinen HTTP-API-Server und greift weder auf eine Datenbank noch auf HAIP-Dateien außerhalb von `packages/database/src/seed.ts` zu.

## Voraussetzungen

- Node.js 20.19+ oder 22.12+ und npm
- Rust stable inklusive Cargo
- Plattformabhängige Tauri-Build-Abhängigkeiten; die aktuelle Liste steht in der [Tauri-Voraussetzungsdokumentation](https://v2.tauri.app/start/prerequisites/)

Tauri-Laufzeit und Datenhaltung benötigen keine Cloud-Dienste, Konten, API-Schlüssel, Telemetrie oder Internetverbindung. `npm install` und der erste Cargo-Build benötigen die in den Paketdateien aufgeführten Build-Abhängigkeiten, sofern sie nicht bereits lokal gecacht sind. Im Entwicklungsmodus stellt Vite die UI ausschließlich auf `127.0.0.1:5173` bereit; die App-Daten laufen über Tauri IPC und nicht über HTTP.

## Installation und Entwicklung

```bash
npm install
npm run tauri dev
```

`npm run dev` ist ein gleichwertiger Kurzaufruf. Beim ersten Start erscheint der Dialog **HAIP Projektordner auswählen**. Wählen Sie den Rootordner einer HAIP-Installation, zum Beispiel `C:\test\testhaip`, `/opt/haip` oder `/Users/admin/haip`. Der Ordner muss `packages/database/src` enthalten. Der Pfad wird lokal in den Anwendungseinstellungen gespeichert.

## Builds

```bash
npm run check
npm test
npm run build       # WebView-Frontend
npm run tauri:build # Desktop-Pakete für das aktuelle Betriebssystem
```

Windows 10+, macOS (Intel und Apple Silicon) sowie Linux werden durch Tauri 2 unterstützt. Der Build-Befehl erstellt auf Linux `.deb`- und `.rpm`-Pakete, auf Windows MSI- und NSIS-Installer und auf macOS `.app`-/`.dmg`-Pakete. Für native Pakete müssen die jeweilige Betriebssystem-Toolchain und Tauri-Systembibliotheken installiert sein. Builds für andere Betriebssysteme werden auf einem passenden Runner erzeugt; für macOS gelten Apples Signierungs- und Notarisierungsanforderungen, wenn die App verteilt werden soll.

## Daten und Ordner

Alle veränderlichen Daten liegen im plattformspezifischen lokalen Tauri-App-Datenordner. Die Anwendung legt dort die folgenden Verzeichnisse an:

| Ordner | Inhalt |
| --- | --- |
| `data/` | `hotel-<hotel>.json` Dateien |
| `backups/` | Vor dem Überschreiben erstellte Seed-Sicherungen |
| `exports/` | Versionierte Seed-Exporte |
| `generated/` | Zuletzt erfolgreich erzeugte `seed.ts` |
| `logs/` | `app.log` mit protokollierten Dateiaktionen und Fehlern |
| `settings/` | HAIP-Projektpfad und letzter Generierungszeitpunkt |
| `templates/` | Lokal anpassbares `seed.template.ts` |

Es werden keine Hotel- oder Einstellungsdaten in eine Datenbank geschrieben. JSON-Dateien können in der Anwendung importiert und exportiert werden. Backups lassen sich durchsuchen/anzeigen, exportieren, wiederherstellen und löschen.

## Hotelmodell und Import

Das Hotelmodell umfasst `property`, `roomTypes`, `rooms`, `roles`, `users`, `guests`, `reservations`, `ratePlans`, `services`, `housekeeping`, `channels`, `taxProfiles` und `bookingEngine`. Verknüpfungen werden über IDs referenziert; neue Datensätze erhalten UUIDs. Rate Plans sind einem Zimmertyp zugeordnet, und Reservierungsreferenzen werden vor der Generierung geprüft.

Der JSON-Import verarbeitet Hotelobjekte. Der Seed-Import liest statische Objekt- und Array-Literale; importierter JavaScript-/TypeScript-Code wird niemals ausgeführt. Nicht-statische Konstrukte, Funktionsaufrufe und Datenbankabfragen werden nicht interpretiert und müssen gegebenenfalls manuell in `hotel.json` ergänzt werden.

## Seed-Erzeugung und HAIP-Integration

Vor der Generierung werden Pflichtangaben, HAIP-Statuswerte, Datumsangaben und Referenzen von Zimmern, Rate Plans, Reservierungen und Housekeeping geprüft. Eine Generierung mit Validierungsfehlern wird abgebrochen. Bei erfolgreicher Generierung werden `generated/seed.ts` und ein zeitgestempelter Export geschrieben. Ist eine HAIP-Installation ausgewählt, wird die bisherige Zieldatei zuerst in `backups/` gesichert und ausschließlich anschließend `packages/database/src/seed.ts` atomar ersetzt. Vor einem Restore der Sicherung wird die aktuelle Zieldatei ebenfalls gesichert.

Die generierte Datei nutzt die Drizzle-Imports und Tabellenstruktur der bereitgestellten HAIP-Seed-Referenz und erzeugt IDs sowie Fremdschlüsselbeziehungen lokal. Seed-Importe führen keinen JavaScript-/TypeScript-Code aus. Dynamische Konstrukte wie Funktionen, Datenbankabfragen oder berechnete IDs werden nicht evaluiert; nicht lesbare Werte müssen im Hotelmodell ergänzt werden.

Der Builder selbst stellt keine Datenbankverbindung her. Die erzeugte `seed.ts` enthält die HAIP-seitige Datenbankverbindung, weil sie für die Ausführung innerhalb des HAIP-Projekts bestimmt ist. Sie wird erst aktiv, wenn ein Benutzer sie außerhalb des Builders im HAIP-Projekt ausführt. HAIP-Tabellen, für die das Hotelmodell keine Eingabedaten vorsieht (etwa Medien, Folios/Zahlungen, Agentenprotokolle und Booking-Engine-Zugangsdaten), werden nicht erzeugt.

## Datenschutz und Dateisicherheit

Im Produktionsbetrieb kommuniziert die Oberfläche ausschließlich über den lokalen Tauri-IPC-Kanal mit dem Rust-Backend. Es gibt keine HTTP-/HTTPS-API, WebSockets, Datenbankverbindung, Telemetrie oder Upload-Funktion. Die HAIP-Zieldatei wird auf den festgelegten relativen Pfad begrenzt; der Pfad wird gegen die gewählte Installation geprüft. Sichern Sie Ihr HAIP-Projekt zusätzlich mit dessen regulärer Versionsverwaltung.
