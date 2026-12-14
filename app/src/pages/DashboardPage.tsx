import { ArrowUpRight, BedDouble, Boxes, CalendarDays, CircleUserRound, Database, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import { PageHeader } from "../components/ui";
import { useAppStore } from "../store";

export default function DashboardPage() {
  const { dashboard } = useAppStore();
  const hotels = dashboard?.hotels ?? [];
  const totals = hotels.reduce(
    (result, hotel) => ({
      rooms: result.rooms + hotel.rooms.length,
      roomTypes: result.roomTypes + hotel.roomTypes.length,
      users: result.users + hotel.users.length,
      guests: result.guests + hotel.guests.length,
      reservations: result.reservations + hotel.reservations.length,
    }),
    { rooms: 0, roomTypes: 0, users: 0, guests: 0, reservations: 0 },
  );
  const metrics = [
    { title: "Zimmer", value: totals.rooms, icon: BedDouble, color: "blue" },
    { title: "Zimmerkategorien", value: totals.roomTypes, icon: Boxes, color: "violet" },
    { title: "Benutzer", value: totals.users, icon: CircleUserRound, color: "green" },
    { title: "Gäste", value: totals.guests, icon: CircleUserRound, color: "amber" },
    { title: "Reservierungen", value: totals.reservations, icon: CalendarDays, color: "rose" },
    { title: "Backups", value: dashboard?.backups ?? 0, icon: Database, color: "slate" },
  ];

  return (
    <>
      <PageHeader title="Dashboard" description="Übersicht über Ihre Hotelkonfigurationen und Seed-Dateien." />
      <section className="metric-grid">
        {metrics.map(({ title, value, icon: Icon, color }) => (
          <div className="metric-card" key={title}>
            <div className={`metric-icon ${color}`}><Icon size={19} /></div>
            <div><span>{title}</span><strong>{value}</strong></div>
          </div>
        ))}
      </section>
      <section className="dashboard-grid">
        <div className="panel">
          <div className="panel-heading">
            <div><h2>Hotels</h2><p>Gespeicherte lokale Hotelkonfigurationen</p></div>
            <Link className="text-link" to="/hotels">Alle ansehen <ArrowUpRight size={15} /></Link>
          </div>
          {hotels.length ? (
            <div className="hotel-list">
              {hotels.slice(0, 5).map((hotel) => (
                <Link className="hotel-list-row" to={`/hotels/${encodeURIComponent(hotel.property.code + "-" + hotel.property.name).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60)}/property`} key={hotel.property.id}>
                  <div className="hotel-avatar">{hotel.property.name.slice(0, 1).toUpperCase()}</div>
                  <div className="hotel-list-info"><strong>{hotel.property.name}</strong><span>{hotel.property.city || "Kein Standort"} · {hotel.property.code}</span></div>
                  <span className="row-count">{hotel.rooms.length} Zimmer</span>
                  <ArrowUpRight size={16} className="muted-icon" />
                </Link>
              ))}
            </div>
          ) : (
            <div className="mini-empty"><p>Noch keine Hotels konfiguriert.</p><Link to="/hotels">Hotel anlegen <ArrowUpRight size={14} /></Link></div>
          )}
        </div>
        <div className="panel activity-panel">
          <div className="panel-heading"><div><h2>Seed-Status</h2><p>Letzte Generierung und sichere Ablage</p></div><Sparkles size={18} className="brand-icon" /></div>
          {dashboard?.lastGeneratedAt ? (
            <>
              <div className="status-block"><span className="status-dot" />Seed aktuell generiert</div>
              <p className="status-detail">{dashboard.lastGeneratedHotel} · {new Date(dashboard.lastGeneratedAt).toLocaleString("de-DE")}</p>
            </>
          ) : <p className="status-detail">Es wurde noch keine Seed-Datei erstellt.</p>}
          <div className="status-divider" />
          <div className="status-line"><span>Generierte Datei</span><strong>{dashboard?.hasGeneratedSeed ? "seed.ts vorhanden" : "Noch keine Datei"}</strong></div>
          <div className="status-line"><span>Gesicherte Backups</span><strong>{dashboard?.backups ?? 0}</strong></div>
          <Link className="button button-secondary full-button" to="/settings">HAIP Integration konfigurieren</Link>
        </div>
      </section>
      <div className="info-banner"><div className="info-mark">i</div><p>Alle Daten werden lokal als JSON gespeichert. Vor jedem Überschreiben der HAIP-Seed-Datei legt der Builder automatisch ein Backup an.</p></div>
    </>
  );
}
