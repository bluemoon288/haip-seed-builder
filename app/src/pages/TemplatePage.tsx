import { Code2, Save } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../api";
import { Button, PageHeader } from "../components/ui";
import { useAppStore } from "../store";

export default function TemplatePage() {
  const [source, setSource] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const { notify } = useAppStore();

  useEffect(() => {
    void api.template().then(setSource)
      .catch((error: unknown) => notify(error instanceof Error ? error.message : "Template konnte nicht geladen werden.", "error"))
      .finally(() => setLoading(false));
  }, [notify]);

  async function save() {
    setBusy(true);
    try {
      await api.saveTemplate(source);
      notify("Seed-Template gespeichert.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Template konnte nicht gespeichert werden.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Seed-Template" description="TypeScript-Vorlage für das HAIP Seed-Format anpassen." actions={<Button disabled={busy || loading} onClick={() => void save()}><Save size={16} />{busy ? "Speichere…" : "Template speichern"}</Button>} />
      <div className="template-warning"><Code2 size={18} /><div><strong>Kompatibilität mit Ihrer HAIP-Version</strong><p>Das Template wird ohne Ausführung fremden Codes verarbeitet. Passen Sie es an die von Ihrer HAIP-Installation erwartete Seed-Struktur und Imports an. Alle zwölf Datenplatzhalter müssen erhalten bleiben.</p></div></div>
      <div className="panel template-panel">
        <div className="template-toolbar"><span><span className="editor-dot" />templates/seed.template.ts</span><span>TypeScript · lokal gespeichert</span></div>
        <textarea className="template-editor" aria-label="Seed-Template bearbeiten" spellCheck={false} value={source} onChange={(event) => setSource(event.target.value)} disabled={loading} />
        <div className="template-footer"><span>Vorhandene Importe und Template-Logik werden beim Generieren beibehalten.</span><Button disabled={busy || loading} onClick={() => void save()}><Save size={15} />Änderungen speichern</Button></div>
      </div>
      <div className="placeholder-panel"><strong>Verfügbare Platzhalter</strong><div className="placeholder-list">{["PROPERTY", "ROOM_TYPES", "ROOMS", "USERS", "GUESTS", "RESERVATIONS", "RATE_PLANS", "SERVICES", "HOUSEKEEPING", "TAX_PROFILES", "CHANNELS", "BOOKING_ENGINE"].map((item) => <code key={item}>{`{{${item}}}`}</code>)}</div></div>
    </>
  );
}
