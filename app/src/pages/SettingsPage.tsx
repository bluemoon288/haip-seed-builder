import { CheckCircle2, FolderCog, FolderOpen, Save } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../api";
import { Button, Field, Input, PageHeader } from "../components/ui";
import { useAppStore } from "../store";

export default function SettingsPage() {
  const { settings, notify, refresh } = useAppStore();
  const [haipPath, setHaipPath] = useState(settings?.haipPath ?? "");
  const [busy, setBusy] = useState(false);

  useEffect(() => setHaipPath(settings?.haipPath ?? ""), [settings?.haipPath]);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      await api.saveConfig(haipPath);
      await refresh();
      notify("HAIP-Integrationseinstellungen gespeichert.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Einstellungen konnten nicht gespeichert werden.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function selectFolder() {
    try {
      const selected = await api.selectHaipFolder();
      if (selected) setHaipPath(selected);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Ordnerauswahl fehlgeschlagen.", "error");
    }
  }

  return (
    <>
      <PageHeader title="HAIP-Integration" description="Lokalen Installationspfad festlegen und Seed-Dateien sicher integrieren." />
      <div className="settings-layout">
        <form className="panel form-panel" onSubmit={(event) => void save(event)}>
          <div className="form-section-title"><div className="section-icon"><FolderCog size={19} /></div><div><h2>Installation</h2><p>Die Anwendung verwendet ausschließlich den konfigurierten HAIP Seed-Pfad.</p></div></div>
          <Field label="HAIP Installation Path" error={!haipPath.trim() ? "Ohne Pfad wird die Seed nur lokal erzeugt." : undefined}>
            <div className="path-input"><FolderOpen size={17} /><Input value={haipPath} onChange={(event) => setHaipPath(event.target.value)} placeholder="C:\test\testhaip" autoComplete="off" /><Button type="button" variant="secondary" onClick={() => void selectFolder()}>Ordner wählen</Button></div>
          </Field>
          <div className="target-path"><span>Zielpfad (automatisch)</span><code>{haipPath.trim() ? `${haipPath.replace(/[\\/]+$/, "")}\\packages\\database\\src\\seed.ts` : "Nicht konfiguriert"}</code></div>
          <div className="form-footer"><span className="muted-text">Es werden keine Datenbanken oder HAIP-Quelldateien außer seed.ts verändert.</span><Button disabled={busy} type="submit"><Save size={16} />{busy ? "Speichere…" : "Pfad speichern"}</Button></div>
        </form>
        <div className="settings-aside">
          <div className="panel integration-card">
            <div className="success-icon"><CheckCircle2 size={19} /></div>
            <h3>Dateibasierte Integration</h3>
            <p>Der Builder schreibt ausschließlich die konfigurierte seed.ts. Vor jedem Überschreiben wird der Originalinhalt in den Backup-Ordner kopiert.</p>
            <div className="setting-status"><span>HAIP-Pfad</span><strong className={haipPath.trim() ? "status-configured" : "status-missing"}>{haipPath.trim() ? "Konfiguriert" : "Nicht konfiguriert"}</strong></div>
            <div className="setting-status"><span>Seed-Datei</span><strong>packages/database/src/seed.ts</strong></div>
          </div>
          <div className="warning-note"><strong>Hinweis</strong><p>Der Zielordner muss bereits existieren. Der Builder erstellt keine HAIP-Quellstruktur und ändert keine weiteren Projektdateien.</p></div>
        </div>
      </div>
    </>
  );
}
