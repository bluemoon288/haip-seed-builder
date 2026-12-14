import { AlertTriangle, Download, Eye, RotateCcw, Search, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../api";
import { Button, EmptyState, Input, PageHeader } from "../components/ui";
import { useAppStore } from "../store";
import type { BackupInfo } from "../types";
import { formatBytes } from "../utils";

export default function BackupsPage() {
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [preview, setPreview] = useState<{ filename: string; source: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [query, setQuery] = useState("");
  const { notify, refresh } = useAppStore();

  async function load() {
    try {
      setBackups(await api.backups());
    } catch (error) {
      notify(error instanceof Error ? error.message : "Backups konnten nicht geladen werden.", "error");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void load(); }, []);
  const filteredBackups = backups.filter((backup) =>
    `${backup.filename} ${backup.createdAt}`.toLowerCase().includes(query.toLowerCase()),
  );

  async function inspect(filename: string) {
    setBusy(filename);
    try {
      setPreview({ filename, source: await api.readBackup(filename) });
    } catch (error) {
      notify(error instanceof Error ? error.message : "Backup konnte nicht gelesen werden.", "error");
    } finally {
      setBusy("");
    }
  }

  async function exportFile(filename: string) {
    try {
      await api.exportBackup(filename);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Backup konnte nicht exportiert werden.", "error");
    }
  }

  async function restore(filename: string) {
    if (!window.confirm(`Backup ${filename} in die konfigurierte HAIP-Datei zurückspielen? Die aktuelle HAIP-Seed wird vorher als neues Backup gesichert.`)) return;
    setBusy(filename);
    try {
      const result = await api.restoreBackup(filename);
      await Promise.all([load(), refresh()]);
      notify(`Backup wiederhergestellt. Aktuelle Datei wurde gesichert${result.rollbackBackup ? ` als ${result.rollbackBackup}` : ""}.`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Backup konnte nicht wiederhergestellt werden.", "error");
    } finally {
      setBusy("");
    }
  }

  async function remove(filename: string) {
    if (!window.confirm(`Backup ${filename} endgültig löschen?`)) return;
    setBusy(filename);
    try {
      await api.deleteBackup(filename);
      await load();
      await refresh();
      notify("Backup gelöscht.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Backup konnte nicht gelöscht werden.", "error");
    } finally {
      setBusy("");
    }
  }

  return (
    <>
      <PageHeader title="Backups" description="Gesicherte Original-Seed-Dateien ansehen, exportieren oder wiederherstellen." />
      {loading ? <div className="loading-state">Backups werden geladen…</div> : backups.length ? (
        <div className="panel table-panel">
          <div className="list-toolbar"><div className="search-wrap"><Search size={16} /><Input aria-label="Backups suchen" placeholder="Backups suchen…" value={query} onChange={(event) => setQuery(event.target.value)} /></div><span className="muted-text">{filteredBackups.length} Treffer</span></div>
          <div className="table-scroll"><table><thead><tr><th>Dateiname</th><th>Datum</th><th>Größe</th><th className="action-column">Aktionen</th></tr></thead>
            <tbody>{filteredBackups.map((backup) => <tr key={backup.filename}>
              <td><span className="file-name">{backup.filename}</span></td>
              <td>{new Date(backup.createdAt).toLocaleString("de-DE")}</td>
              <td>{formatBytes(backup.size)}</td>
              <td className="row-actions">
                <Button variant="ghost" title="Ansehen" aria-label="Backup ansehen" disabled={busy === backup.filename} onClick={() => void inspect(backup.filename)}><Eye size={16} /></Button>
                <Button variant="ghost" title="Exportieren" aria-label="Backup exportieren" onClick={() => void exportFile(backup.filename)}><Download size={16} /></Button>
                <Button variant="ghost" title="Wiederherstellen" aria-label="Backup wiederherstellen" disabled={busy === backup.filename} onClick={() => void restore(backup.filename)}><RotateCcw size={16} /></Button>
                <Button variant="ghost" title="Löschen" aria-label="Backup löschen" disabled={busy === backup.filename} onClick={() => void remove(backup.filename)}><Trash2 size={16} /></Button>
              </td>
            </tr>)}</tbody>
          </table>{filteredBackups.length === 0 && <div className="mini-empty"><p>Keine passenden Backups gefunden.</p></div>}</div>
          <div className="table-footnote"><AlertTriangle size={15} />Vor dem Wiederherstellen wird die aktuell installierte HAIP-Seed automatisch als Backup gespeichert.</div>
        </div>
      ) : <EmptyState title="Keine Backups vorhanden" detail="Beim ersten Überschreiben der HAIP-Seed-Datei wird hier automatisch eine Sicherung angelegt." />}
      {preview && <div className="modal-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setPreview(null); }}>
        <section className="preview-modal" role="dialog" aria-modal="true" aria-label="Backup ansehen">
          <div className="modal-header"><div><h2>{preview.filename}</h2><p>Backup-Vorschau · schreibgeschützt</p></div><Button variant="ghost" aria-label="Schließen" onClick={() => setPreview(null)}><X size={18} /></Button></div>
          <pre className="source-preview">{preview.source}</pre>
          <div className="modal-footer"><Button variant="secondary" onClick={() => void exportFile(preview.filename)}><Download size={15} />Datei exportieren</Button><Button onClick={() => setPreview(null)}>Schließen</Button></div>
        </section>
      </div>}
    </>
  );
}
