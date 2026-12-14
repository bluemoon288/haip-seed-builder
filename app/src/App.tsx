import {
  BedDouble, Boxes, Building2, ChevronDown, Code2, Database, LayoutDashboard, Search, Settings2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { NavLink, Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { api } from "./api";
import BackupsPage from "./pages/BackupsPage";
import DashboardPage from "./pages/DashboardPage";
import HotelEditorPage from "./pages/HotelEditorPage";
import HotelsPage from "./pages/HotelsPage";
import SettingsPage from "./pages/SettingsPage";
import TemplatePage from "./pages/TemplatePage";
import { useAppStore } from "./store";
import { Input } from "./components/ui";
import { hotelSlug } from "./utils";

interface SearchResult {
  label: string;
  detail: string;
  path: string;
}

function findRecords(hotels: ReturnType<typeof useAppStore.getState>["hotels"], query: string): SearchResult[] {
  const term = query.trim().toLocaleLowerCase();
  if (!term) return [];
  return hotels.flatMap((hotel) => {
    const base = `/hotels/${hotelSlug(hotel)}`;
    const roomTypes = hotel.roomTypes
      .filter((entry) => `${entry.name} ${entry.code}`.toLocaleLowerCase().includes(term))
      .map((entry) => ({ label: entry.name, detail: `Zimmerkategorie · ${entry.code}`, path: `${base}/roomTypes` }));
    const rooms = hotel.rooms
      .filter((entry) => `${entry.number} ${entry.floor} ${entry.building}`.toLocaleLowerCase().includes(term))
      .map((entry) => ({ label: `Zimmer ${entry.number}`, detail: `${hotel.property.name} · ${entry.status}`, path: `${base}/rooms` }));
    const users = hotel.users
      .filter((entry) => `${entry.name} ${entry.email} ${entry.role}`.toLocaleLowerCase().includes(term))
      .map((entry) => ({ label: entry.name, detail: `Benutzer · ${entry.email}`, path: `${base}/users` }));
    const guests = hotel.guests
      .filter((entry) => `${entry.firstName} ${entry.lastName} ${entry.email} ${entry.phone}`.toLocaleLowerCase().includes(term))
      .map((entry) => ({ label: `${entry.firstName} ${entry.lastName}`, detail: `Gast · ${entry.email || entry.phone}`, path: `${base}/guests` }));
    const reservations = hotel.reservations
      .filter((entry) => {
        const guest = hotel.guests.find((person) => person.id === entry.guestId);
        const room = hotel.rooms.find((item) => item.id === entry.roomId);
        return `${guest?.firstName ?? ""} ${guest?.lastName ?? ""} ${room?.number ?? ""} ${entry.status} ${entry.arrival}`.toLocaleLowerCase().includes(term);
      })
      .map((entry) => {
        const guest = hotel.guests.find((person) => person.id === entry.guestId);
        const room = hotel.rooms.find((item) => item.id === entry.roomId);
        return { label: `Reservierung · ${guest ? `${guest.firstName} ${guest.lastName}` : "Gast"}`, detail: `${room ? `Zimmer ${room.number}` : "Kein Zimmer"} · ${entry.arrival}`, path: `${base}/reservations` };
      });
    return [...roomTypes, ...rooms, ...users, ...guests, ...reservations];
  }).slice(0, 8);
}

const navigation = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/hotels", label: "Hotels", icon: Building2 },
  { to: "/backups", label: "Backups", icon: Database },
];

function Shell() {
  const { refresh, notify, notice, clearNotice, loading, hotels } = useAppStore();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [query, setQuery] = useState("");
  const location = useLocation();
  const searchResults = findRecords(hotels, query);

  useEffect(() => {
    void (async () => {
      try {
        await refresh();
        if (!useAppStore.getState().settings?.haipPath && !window.localStorage.getItem("haip-root-selection-prompted")) {
          window.localStorage.setItem("haip-root-selection-prompted", "true");
          const selected = await api.selectHaipFolder();
          if (selected) {
            await api.saveConfig(selected);
            await refresh();
          }
        }
      } catch (error) {
        notify(error instanceof Error ? error.message : "Lokale Anwendungsdaten konnten nicht geladen werden.", "error");
      }
    })();
  }, [refresh, notify]);

  useEffect(() => {
    setSidebarOpen(false);
    setQuery("");
  }, [location.pathname]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(clearNotice, 6000);
    return () => window.clearTimeout(timer);
  }, [notice, clearNotice]);

  return (
    <div className="app-shell">
      {sidebarOpen && <button className="mobile-backdrop" aria-label="Menü schließen" onClick={() => setSidebarOpen(false)} />}
      <aside className={`sidebar ${sidebarOpen ? "sidebar-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark"><span>H</span><div className="brand-spark" /></div>
          <div className="brand-copy"><strong>HAIP<span>Seed Builder</span></strong><small>HOTEL DATA STUDIO</small></div>
        </div>
        <div className="workspace-switch"><div className="workspace-icon"><BedDouble size={17} /></div><div><span>Lokaler Workspace</span><strong>Seed Management</strong></div><ChevronDown size={15} /></div>
        <div className="nav-group">
          <span className="nav-caption">WORKSPACE</span>
          {navigation.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end} className={({ isActive }) => `side-link ${isActive ? "active" : ""}`}>
              <Icon size={17} strokeWidth={1.8} /><span>{label}</span>
            </NavLink>
          ))}
        </div>
        <div className="nav-group">
          <span className="nav-caption">KONFIGURATION</span>
          <NavLink to="/settings" className={({ isActive }) => `side-link ${isActive ? "active" : ""}`}><Settings2 size={17} strokeWidth={1.8} /><span>HAIP Integration</span></NavLink>
          <NavLink to="/template" className={({ isActive }) => `side-link ${isActive ? "active" : ""}`}><Code2 size={17} strokeWidth={1.8} /><span>Seed-Template</span></NavLink>
        </div>
        <div className="sidebar-bottom">
          <div className="local-indicator"><span className="online-dot" /><span>Lokale Datenablage</span><strong>Aktiv</strong></div>
          <div className="user-profile"><div className="profile-avatar">H</div><div><strong>HAIP Builder</strong><span>Lokale Sitzung</span></div><Boxes size={16} className="muted-icon" /></div>
        </div>
      </aside>
      <div className="main-column">
        <header className="topbar">
          <button className="mobile-menu" aria-label="Menü öffnen" onClick={() => setSidebarOpen(true)}><span /><span /><span /></button>
          <div className="topbar-crumb"><span>HAIP Seed Builder</span><span className="crumb-slash">/</span><strong>{pageTitle(location.pathname)}</strong></div>
          <div className="global-search">
            <Search size={15} />
            <Input aria-label="Globale Suche" placeholder="Zimmer, Gäste, Benutzer…" value={query} onChange={(event) => setQuery(event.target.value)} />
            {query.trim() && <div className="global-search-results" role="listbox">
              {searchResults.length ? searchResults.map((result, index) => (
                <NavLink key={`${result.path}-${result.label}-${index}`} to={result.path} role="option">
                  <strong>{result.label}</strong><span>{result.detail}</span>
                </NavLink>
              )) : <span className="global-search-empty">Keine Treffer</span>}
            </div>}
          </div>
          <div className="topbar-right"><span className="environment-pill"><span />LOCAL ENVIRONMENT</span><span className="topbar-date">{new Date().toLocaleDateString("de-DE", { day: "2-digit", month: "short", year: "numeric" })}</span><div className="topbar-avatar">H</div></div>
        </header>
        {notice && <div className={`toast toast-${notice.kind}`} role="status"><span>{notice.kind === "success" ? "✓" : "!"}</span><div>{notice.message}</div><button aria-label="Meldung schließen" onClick={clearNotice}>×</button></div>}
        <main className="page-content">
          {loading && !useAppStore.getState().dashboard ? <div className="loading-state">Workspace wird geladen…</div> : <Outlet />}
        </main>
        <footer className="app-footer"><span>HAIP Seed Builder <span className="footer-version">v1.0</span></span><span><span className="online-dot" />Dateien bleiben auf diesem Gerät</span></footer>
      </div>
    </div>
  );
}

function pageTitle(pathname: string): string {
  if (pathname === "/") return "Dashboard";
  if (pathname.startsWith("/hotels")) return pathname.split("/")[3] ? pathname.split("/")[3].replace(/([A-Z])/g, " $1") : "Hotels";
  if (pathname.startsWith("/backups")) return "Backups";
  if (pathname.startsWith("/settings")) return "HAIP Integration";
  if (pathname.startsWith("/template")) return "Seed-Template";
  return "Workspace";
}

export default function App() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<DashboardPage />} />
        <Route path="hotels" element={<HotelsPage />} />
        <Route path="hotels/:slug/:section?" element={<HotelEditorPage />} />
        <Route path="backups" element={<BackupsPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="template" element={<TemplatePage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
