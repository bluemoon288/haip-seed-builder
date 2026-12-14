import { useRef, useState } from "react";
import { ArrowUpRight, FileUp, Plus, Search, Trash2 } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { createEmptyHotel } from "../../../src/shared/schema";
import { api } from "../api";
import { Button, EmptyState, Input, PageHeader } from "../components/ui";
import { useAppStore } from "../store";
import { hotelSlug } from "../utils";

export default function HotelsPage() {
  const { hotels, notify, refresh } = useAppStore();
  const navigate = useNavigate();
  const fileInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const filtered = hotels.filter((hotel) =>
    `${hotel.property.name} ${hotel.property.code} ${hotel.property.city}`.toLowerCase().includes(query.toLowerCase()),
  );

  async function createHotel() {
    try {
      let suffix = 1;
      while (hotels.some((hotel) => hotel.property.code === (suffix === 1 ? "HOTEL" : `HOTEL${suffix}`))) suffix += 1;
      const code = suffix === 1 ? "HOTEL" : `HOTEL${suffix}`;
      const name = suffix === 1 ? "Neues Hotel" : `Neues Hotel ${suffix}`;
      const hotel = await api.saveHotel(createEmptyHotel(name, code));
      await refresh();
      navigate(`/hotels/${hotelSlug(hotel)}/property`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Hotel konnte nicht angelegt werden.", "error");
    }
  }

  async function importFile(file?: File) {
    if (!file) return;
    setBusy(true);
    try {
      const content = await file.text();
      const imported = file.name.toLowerCase().endsWith(".json")
        ? await api.importHotel(content)
        : await api.importSeed(content);
      const saved = await api.saveHotel(imported.hotel);
      await refresh();
      if (imported.warnings.length) notify(`Import abgeschlossen. ${imported.warnings.join(" ")}`, "success");
      else notify("Hotel wurde importiert.", "success");
      navigate(`/hotels/${hotelSlug(saved)}/property`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Datei konnte nicht importiert werden.", "error");
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function deleteHotel(slug: string, name: string) {
    if (!window.confirm(`Hotel „${name}“ und seine lokale JSON-Konfiguration löschen?`)) return;
    try {
      await api.deleteHotel(slug);
      await refresh();
      notify("Hotelkonfiguration gelöscht.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Hotel konnte nicht gelöscht werden.", "error");
    }
  }

  return (
    <>
      <PageHeader
        title="Hotels"
        description="Hotel-Stammdaten und HAIP-Seed-Daten verwalten."
        actions={<>
          <input ref={fileInput} type="file" accept=".json,.ts" hidden onChange={(event) => void importFile(event.target.files?.[0])} />
          <Button variant="secondary" disabled={busy} onClick={() => fileInput.current?.click()}><FileUp size={16} />{busy ? "Importiere…" : "Datei importieren"}</Button>
          <Button onClick={() => void createHotel()}><Plus size={17} />Hotel anlegen</Button>
        </>}
      />
      <div className="list-toolbar">
        <div className="search-wrap"><Search size={16} /><Input aria-label="Hotels suchen" placeholder="Hotel suchen…" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
        <span className="muted-text">{filtered.length} {filtered.length === 1 ? "Hotel" : "Hotels"}</span>
      </div>
      {filtered.length ? (
        <div className="hotel-cards">
          {filtered.map((hotel) => {
            const slug = hotelSlug(hotel);
            return (
              <article className="hotel-card" key={hotel.property.id}>
                <Link className="hotel-card-main" to={`/hotels/${slug}/property`}>
                  <div className="hotel-avatar large">{hotel.property.name.slice(0, 1).toUpperCase()}</div>
                  <div className="hotel-list-info"><strong>{hotel.property.name}</strong><span>{hotel.property.city || "Standort offen"} · {hotel.property.country || "Land offen"}</span></div>
                  <span className="hotel-code">{hotel.property.code}</span>
                  <ArrowUpRight size={17} className="muted-icon" />
                </Link>
                <div className="hotel-card-meta">
                  <span><strong>{hotel.rooms.length}</strong> Zimmer</span>
                  <span><strong>{hotel.roomTypes.length}</strong> Kategorien</span>
                  <span><strong>{hotel.reservations.length}</strong> Reservierungen</span>
                  <Button variant="ghost" aria-label={`${hotel.property.name} löschen`} onClick={() => void deleteHotel(slug, hotel.property.name)}><Trash2 size={16} /></Button>
                </div>
              </article>
            );
          })}
        </div>
      ) : hotels.length ? (
        <EmptyState title="Keine Treffer" detail="Passen Sie den Suchbegriff an." />
      ) : (
        <EmptyState title="Noch keine Hotels" detail="Erstellen Sie ein Hotel oder importieren Sie eine bestehende hotel.json beziehungsweise seed.ts." action={<Button onClick={() => void createHotel()}><Plus size={16} />Erstes Hotel anlegen</Button>} />
      )}
    </>
  );
}
