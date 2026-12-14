import { zodResolver } from "@hookform/resolvers/zod";
import {
  ArrowLeft, Check, ChevronRight, CircleAlert, Code2, Download, Plus, Save, Sparkles, Trash2, X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  bookingEngineSchema,
  propertySchema,
  type EntityCollection,
  type Hotel,
  type Property,
} from "../../../src/shared/schema";
import { api } from "../api";
import { Button, EmptyState, Field, Input, PageHeader, Select } from "../components/ui";
import { useAppStore } from "../store";
import { hotelSlug } from "../utils";

type FieldKind = "text" | "email" | "number" | "date" | "boolean" | "select" | "list" | "json" | "textarea";
interface EntityField {
  key: string;
  label: string;
  kind?: FieldKind;
  options?: (hotel: Hotel) => { value: string; label: string }[];
  required?: boolean;
}

const collectionInfo: Record<EntityCollection, { title: string; singular: string; fields: EntityField[] }> = {
  roomTypes: {
    title: "Zimmerkategorien", singular: "Zimmerkategorie",
    fields: [
      { key: "name", label: "Name", required: true }, { key: "code", label: "Kürzel", required: true },
      { key: "description", label: "Beschreibung", kind: "textarea" },
      { key: "maxOccupancy", label: "Max. Belegung", kind: "number", required: true },
      { key: "standardOccupancy", label: "Standardbelegung", kind: "number" },
      { key: "bedType", label: "Bettentyp" }, { key: "bedCount", label: "Bettanzahl", kind: "number" },
      { key: "size", label: "Größe (m²)", kind: "number" }, { key: "accessible", label: "Barrierefrei", kind: "boolean" },
      { key: "amenities", label: "Ausstattung (kommagetrennt)", kind: "list" },
      { key: "sortOrder", label: "Sortierung", kind: "number" },
    ],
  },
  rooms: {
    title: "Zimmer", singular: "Zimmer",
    fields: [
      { key: "number", label: "Zimmernummer", required: true }, { key: "floor", label: "Etage" },
      { key: "building", label: "Gebäude" },
      { key: "roomTypeId", label: "Zimmertyp", kind: "select", required: true, options: (hotel) => hotel.roomTypes.map((row) => ({ value: row.id, label: `${row.name} (${row.code})` })) },
      { key: "status", label: "Status", kind: "select", options: () => ["vacant_clean", "vacant_dirty", "clean", "inspected", "guest_ready", "occupied", "out_of_order", "out_of_service"].map((value) => ({ value, label: value })) },
      { key: "accessible", label: "Barrierefrei", kind: "boolean" }, { key: "maintenanceNote", label: "Wartungsnotiz", kind: "textarea" },
    ],
  },
  roles: {
    title: "Rollen", singular: "Rolle",
    fields: [
      { key: "name", label: "Rollenname", required: true },
      { key: "description", label: "Beschreibung", kind: "textarea" },
    ],
  },
  users: {
    title: "Benutzer", singular: "Benutzer",
    fields: [
      { key: "name", label: "Name", required: true }, { key: "email", label: "E-Mail", kind: "email", required: true },
      { key: "status", label: "Status", kind: "select", options: () => ["active", "inactive"].map((value) => ({ value, label: value })) },
      { key: "role", label: "HAIP-Rolle", kind: "select", required: true, options: (hotel) => hotel.roles.map((role) => ({ value: role.name, label: role.name })) },
    ],
  },
  guests: {
    title: "Gäste", singular: "Gast",
    fields: [
      { key: "firstName", label: "Vorname", required: true }, { key: "lastName", label: "Nachname", required: true },
      { key: "email", label: "E-Mail", kind: "email" }, { key: "phone", label: "Telefon" },
      { key: "vip", label: "VIP-Status", kind: "boolean" }, { key: "company", label: "Firma" },
      { key: "vipLevel", label: "VIP-Level", kind: "select", options: () => ["none", "silver", "gold", "platinum", "diamond"].map((value) => ({ value, label: value })) },
      { key: "dnr", label: "DNR-Status", kind: "boolean" },
      { key: "loyaltyNumber", label: "Loyalty-Nummer" },
    ],
  },
  reservations: {
    title: "Reservierungen", singular: "Reservierung",
    fields: [
      { key: "guestId", label: "Gast", kind: "select", required: true, options: (hotel) => hotel.guests.map((row) => ({ value: row.id, label: `${row.firstName} ${row.lastName}` })) },
      { key: "roomId", label: "Zimmer", kind: "select", required: true, options: (hotel) => hotel.rooms.map((row) => ({ value: row.id, label: row.number })) },
      { key: "roomTypeId", label: "Zimmerkategorie", kind: "select", required: true, options: (hotel) => hotel.roomTypes.map((row) => ({ value: row.id, label: row.name })) },
      { key: "ratePlanId", label: "Rate Plan", kind: "select", required: true, options: (hotel) => hotel.ratePlans.map((row) => ({ value: row.id, label: row.name })) },
      { key: "arrival", label: "Anreise", kind: "date", required: true }, { key: "departure", label: "Abreise", kind: "date", required: true },
      { key: "status", label: "Status", kind: "select", options: () => ["pending", "confirmed", "assigned", "checked_in", "stayover", "due_out", "checked_out", "no_show", "cancelled"].map((value) => ({ value, label: value })) },
      { key: "source", label: "Quelle" }, { key: "amount", label: "Betrag", kind: "number" },
    ],
  },
  ratePlans: {
    title: "Rate Plans", singular: "Rate Plan",
    fields: [
      { key: "name", label: "Name", required: true }, { key: "code", label: "Code", required: true },
      { key: "roomTypeId", label: "Zimmertyp", kind: "select", required: true, options: (hotel) => hotel.roomTypes.map((row) => ({ value: row.id, label: `${row.name} (${row.code})` })) },
      { key: "type", label: "Typ" },
      { key: "baseRate", label: "Basisrate", kind: "number" }, { key: "currency", label: "Währung" },
      { key: "mealPlan", label: "Meal Plan" }, { key: "policy", label: "Policy", kind: "textarea" },
    ],
  },
  services: {
    title: "Services", singular: "Service",
    fields: [
      { key: "name", label: "Name", required: true }, { key: "description", label: "Beschreibung", kind: "textarea" },
      { key: "price", label: "Preis", kind: "number" }, { key: "currency", label: "Währung" },
      { key: "active", label: "Aktiv", kind: "boolean" },
    ],
  },
  housekeeping: {
    title: "Housekeeping", singular: "Aufgabe",
    fields: [
      { key: "priority", label: "Priorität (0-10)", kind: "number" },
      { key: "taskType", label: "Aufgabentyp", kind: "select", required: true, options: () => ["checkout", "stayover", "deep_clean", "inspection", "turndown", "maintenance"].map((value) => ({ value, label: value })) },
      { key: "status", label: "Status", kind: "select", options: () => ["pending", "assigned", "in_progress", "completed", "inspected", "skipped"].map((value) => ({ value, label: value })) },
      { key: "roomId", label: "Zimmer", kind: "select", options: (hotel) => [{ value: "", label: "Kein Zimmer zugeordnet" }, ...hotel.rooms.map((row) => ({ value: row.id, label: row.number }))] },
      { key: "notes", label: "Notizen", kind: "textarea" },
    ],
  },
  taxProfiles: {
    title: "Tax Profiles", singular: "Tax Profile",
    fields: [
      { key: "name", label: "Name", required: true }, { key: "country", label: "Land", required: true },
      { key: "type", label: "Typ" }, { key: "rates", label: "Steuersätze (JSON)", kind: "json" },
    ],
  },
  channels: {
    title: "Kanäle", singular: "Kanal",
    fields: [
      { key: "name", label: "Name", required: true }, { key: "code", label: "Code", required: true },
      { key: "active", label: "Aktiv", kind: "boolean" },
    ],
  },
};

const propertyFields: { key: keyof Property; label: string; kind?: "text" | "email" | "number" | "time" | "textarea" }[] = [
  { key: "name", label: "Hotelname" }, { key: "code", label: "Hotelcode" },
  { key: "description", label: "Beschreibung", kind: "textarea" }, { key: "address", label: "Adresse" },
  { key: "address2", label: "Adresszusatz" },
  { key: "city", label: "Stadt" }, { key: "state", label: "Bundesland" },
  { key: "country", label: "Land" }, { key: "postalCode", label: "Postleitzahl" },
  { key: "phone", label: "Telefon" }, { key: "email", label: "E-Mail", kind: "email" },
  { key: "website", label: "Webseite" }, { key: "language", label: "Sprache" },
  { key: "currency", label: "Währung" },
  { key: "timezone", label: "Zeitzone" }, { key: "stars", label: "Sterne", kind: "number" },
  { key: "roomCount", label: "Zimmeranzahl", kind: "number" },
  { key: "checkIn", label: "Check-in", kind: "time" }, { key: "checkOut", label: "Check-out", kind: "time" },
  { key: "nightAuditTime", label: "Nachtaudit-Zeit", kind: "time" },
];

const sectionTitles: Record<string, string> = {
  property: "Stammdaten",
  roomTypes: "Zimmerkategorien",
  rooms: "Zimmer",
  users: "Benutzer",
  roles: "Rollen",
  guests: "Gäste",
  reservations: "Reservierungen",
  ratePlans: "Rate Plans",
  services: "Services",
  housekeeping: "Housekeeping",
  taxProfiles: "Tax Profiles",
  channels: "Kanäle",
  bookingEngine: "Booking Engine",
};

function PropertyForm({ hotel, onSave }: { hotel: Hotel; onSave: (value: Property) => Promise<void> }) {
  const { register, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm<z.input<typeof propertySchema>, unknown, Property>({
    resolver: zodResolver(propertySchema),
    defaultValues: hotel.property,
  });
  useEffect(() => reset(hotel.property), [hotel.property, reset]);
  return (
    <form className="panel form-panel" onSubmit={handleSubmit(onSave)}>
      <div className="form-section-title"><div><h2>Hotel-Stammdaten</h2><p>Grundlegende Kontaktdaten und betriebliche Einstellungen.</p></div></div>
      <div className="form-grid property-grid">
        {propertyFields.map(({ key, label, kind }) => {
          const error = errors[key]?.message;
          const type = kind === "number" ? "number" : kind === "time" ? "time" : kind === "email" ? "email" : "text";
          return (
            <Field label={label} error={error} className={key === "description" ? "span-2" : ""} key={key}>
              {kind === "textarea"
                ? <textarea className="input textarea" {...register(key)} />
                : <Input type={type} step={kind === "number" && key === "stars" ? 1 : undefined} {...register(key, kind === "number" ? { valueAsNumber: true } : {})} />}
            </Field>
          );
        })}
      </div>
      <div className="form-footer"><span className="muted-text">Änderungen werden als Hotel-JSON gespeichert.</span><Button type="submit" disabled={isSubmitting}><Save size={16} />Änderungen speichern</Button></div>
    </form>
  );
}

function EntityEditor({ hotel, collection, onChange }: { hotel: Hotel; collection: EntityCollection; onChange: (next: Hotel) => Promise<void> }) {
  const info = collectionInfo[collection];
  const rows = hotel[collection] as unknown as Record<string, unknown>[];
  const [editing, setEditing] = useState<Record<string, unknown> | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    setEditing(null);
    setIsNew(false);
    setError("");
  }, [hotel.property.id, collection]);

  function beginNew() {
    const defaults: Record<string, unknown> = {
      id: crypto.randomUUID(),
      maxOccupancy: 2, standardOccupancy: 2, bedCount: 1, size: 0,
      accessible: false, vip: false, dnr: false, active: true, currency: hotel.property.currency,
      amount: 0, baseRate: 0, price: 0, rates: [], amenities: [],
      priority: 0,
      status: collection === "housekeeping"
        ? "pending"
        : collection === "users"
          ? "active"
          : collection === "reservations"
            ? "confirmed"
            : "vacant_clean",
      roomId: "", notes: "", description: "", policy: "",
      arrival: "", departure: "", sortOrder: 0, type: "standard",
    };
    if (collection === "users") defaults.role = hotel.roles[0]?.name ?? "";
    if (collection === "ratePlans") defaults.roomTypeId = hotel.roomTypes[0]?.id ?? "";
    if (collection === "housekeeping") defaults.taskType = "checkout";
    if (collection === "taxProfiles") defaults.type = "percentage";
    if (collection === "channels") defaults.active = true;
    setEditing(defaults);
    setIsNew(true);
    setError("");
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const formData = new FormData(event.currentTarget);
    const next = { ...editing };
    try {
      for (const field of info.fields) {
        const raw = formData.get(field.key);
        if (field.kind === "boolean") {
          next[field.key] = raw === "on";
        } else if (field.kind === "number") {
          next[field.key] = raw === "" ? 0 : Number(raw);
        } else if (field.kind === "list") {
          next[field.key] = String(raw ?? "").split(",").map((item) => item.trim()).filter(Boolean);
        } else if (field.kind === "json") {
          next[field.key] = JSON.parse(String(raw ?? "[]"));
        } else {
          next[field.key] = String(raw ?? "").trim();
        }
        if (field.required && !String(next[field.key] ?? "").trim()) {
          throw new Error(`${field.label} ist erforderlich.`);
        }
      }
      const updatedRows = isNew
        ? [...rows, next]
        : rows.map((row) => row.id === next.id ? next : row);
      await onChange({ ...hotel, [collection]: updatedRows } as Hotel);
      setEditing(null);
      setIsNew(false);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Eingaben konnten nicht gespeichert werden.");
    }
  }

  async function remove(row: Record<string, unknown>) {
    if (!window.confirm(`${info.singular} löschen?`)) return;
    try {
      await onChange({ ...hotel, [collection]: rows.filter((entry) => entry.id !== row.id) } as Hotel);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Datensatz konnte nicht gelöscht werden.");
    }
  }

  function displayValue(field: EntityField, row: Record<string, unknown>): string {
    const value = row[field.key];
    if (field.kind === "boolean") return value ? "Ja" : "Nein";
    if (field.kind === "list") return Array.isArray(value) ? value.join(", ") : "";
    if (field.kind === "json") return Array.isArray(value) ? `${value.length} Steuersätze` : "";
    if (field.key === "guestId") {
      const guest = hotel.guests.find((entry) => entry.id === value);
      return guest ? `${guest.firstName} ${guest.lastName}` : "Unbekannt";
    }
    if (field.key === "roomId") return hotel.rooms.find((entry) => entry.id === value)?.number ?? String(value ?? "—");
    if (field.key === "roomTypeId") return hotel.roomTypes.find((entry) => entry.id === value)?.name ?? String(value ?? "—");
    if (field.key === "ratePlanId") return hotel.ratePlans.find((entry) => entry.id === value)?.name ?? String(value ?? "—");
    return String(value ?? "—");
  }

  return (
    <>
      <div className="entity-toolbar">
        <div><h2>{info.title}</h2><p>{rows.length} {rows.length === 1 ? "Eintrag" : "Einträge"}</p></div>
        <Button onClick={beginNew}><Plus size={16} />{info.singular} hinzufügen</Button>
      </div>
      {error && <div className="inline-error"><CircleAlert size={16} />{error}</div>}
      {editing && (
        <form className="panel entity-form" onSubmit={(event) => void submit(event)}>
          <div className="form-section-title"><div><h3>{isNew ? `${info.singular} hinzufügen` : `${info.singular} bearbeiten`}</h3><p>Füllen Sie die Angaben aus und speichern Sie den Datensatz.</p></div></div>
          <div className="form-grid">
            {info.fields.map((field) => {
              const value = editing[field.key];
              return (
                <Field className={field.kind === "textarea" || field.kind === "json" ? "span-2" : ""} label={field.label} key={field.key}>
                  {field.kind === "boolean" ? (
                    <span className="checkbox-field"><input type="checkbox" name={field.key} defaultChecked={Boolean(value)} /><span>Aktivieren</span></span>
                  ) : field.kind === "select" ? (
                    <Select name={field.key} defaultValue={String(value ?? "")}>
                      <option value="">Bitte auswählen</option>
                      {(field.options?.(hotel) ?? []).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </Select>
                  ) : field.kind === "textarea" ? (
                    <textarea className="input textarea" name={field.key} defaultValue={String(value ?? "")} />
                  ) : field.kind === "json" ? (
                    <textarea className="input textarea code-textarea" name={field.key} defaultValue={JSON.stringify(value ?? [], null, 2)} />
                  ) : (
                    <Input name={field.key} type={field.kind === "number" ? "number" : field.kind === "date" ? "date" : field.kind === "email" ? "email" : "text"} step={field.kind === "number" ? "any" : undefined} required={field.required} defaultValue={field.kind === "list" ? (Array.isArray(value) ? value.join(", ") : "") : String(value ?? "")} />
                  )}
                </Field>
              );
            })}
          </div>
          <div className="form-footer"><Button type="button" variant="secondary" onClick={() => { setEditing(null); setIsNew(false); }}>Abbrechen</Button><Button type="submit"><Check size={16} />Speichern</Button></div>
        </form>
      )}
      {rows.length ? (
        <div className="panel table-panel"><div className="table-scroll"><table><thead><tr>{info.fields.slice(0, 5).map((field) => <th key={field.key}>{field.label}</th>)}<th className="action-column">Aktionen</th></tr></thead>
          <tbody>{rows.map((row) => <tr key={String(row.id)}>{info.fields.slice(0, 5).map((field) => <td key={field.key}>{displayValue(field, row)}</td>)}<td className="row-actions">
            <Button variant="ghost" aria-label={`${info.singular} bearbeiten`} onClick={() => { setEditing({ ...row }); setIsNew(false); }}><span className="edit-label">Bearbeiten</span></Button>
            <Button variant="ghost" aria-label={`${info.singular} löschen`} onClick={() => void remove(row)}><Trash2 size={15} /></Button>
          </td></tr>)}</tbody></table></div></div>
      ) : !editing ? <EmptyState title={`Noch keine ${info.title.toLowerCase()}`} detail={`Fügen Sie den ersten Datensatz hinzu.`} action={<Button onClick={beginNew}><Plus size={16} />{info.singular} hinzufügen</Button>} /> : null}
    </>
  );
}

function BookingEngineForm({ hotel, onChange }: { hotel: Hotel; onChange: (hotel: Hotel) => Promise<void> }) {
  const { register, handleSubmit, reset, formState: { isSubmitting } } = useForm({
    resolver: zodResolver(bookingEngineSchema),
    defaultValues: hotel.bookingEngine,
  });
  useEffect(() => reset(hotel.bookingEngine), [hotel.bookingEngine, reset]);
  return (
    <form className="panel form-panel" onSubmit={handleSubmit(async (settings) => onChange({ ...hotel, bookingEngine: settings }))}>
      <div className="form-section-title"><div><h2>Booking Engine</h2><p>Konfiguration der direkten Buchungsstrecke.</p></div></div>
      <div className="form-grid">
        <Field label="Booking Engine aktiviert"><span className="checkbox-field"><input type="checkbox" {...register("enabled")} /><span>Aktiv</span></span></Field>
        <Field label="Automatisch bestätigen"><span className="checkbox-field"><input type="checkbox" {...register("autoConfirm")} /><span>Reservierungen automatisch bestätigen</span></span></Field>
        <Field label="Primärfarbe"><Input type="color" {...register("primaryColor")} /></Field>
        <Field label="Sekundärfarbe"><Input type="color" {...register("secondaryColor")} /></Field>
        <Field label="Deposit Policy" className="span-2"><textarea className="input textarea" {...register("depositPolicy")} /></Field>
      </div>
      <div className="form-footer"><Button type="submit" disabled={isSubmitting}><Save size={16} />Änderungen speichern</Button></div>
    </form>
  );
}

export default function HotelEditorPage() {
  const { slug = "", section = "property" } = useParams();
  const { hotels, notify, refresh } = useAppStore();
  const [hotel, setHotel] = useState<Hotel | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [referenceErrors, setReferenceErrors] = useState<string[]>([]);
  const [seedPreview, setSeedPreview] = useState<{ source: string; warnings: string[] } | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    setLoading(true);
    const match = hotels.find((item) => hotelSlug(item) === slug);
    if (match) {
      setHotel(match);
      setLoading(false);
    } else {
      void api.hotels().then((items) => {
        if (active) setHotel(items.find((item) => hotelSlug(item) === slug) ?? null);
      }).catch((error: unknown) => notify(error instanceof Error ? error.message : "Hotel konnte nicht geladen werden.", "error"))
        .finally(() => { if (active) setLoading(false); });
    }
    return () => { active = false; };
  }, [slug, hotels, notify]);

  const activeSection = section in sectionTitles ? section : "property";
  const sidebarCollections = useMemo(() => Object.keys(collectionInfo) as EntityCollection[], []);

  async function persist(next: Hotel, message = "Änderungen gespeichert.") {
    if (!hotel) return;
    setBusy(true);
    try {
      const validation = await api.validateHotel(next, slug);
      if (!validation.valid) {
        setReferenceErrors(validation.errors);
        throw new Error(validation.errors.join("\n"));
      }
      const saved = await api.saveHotel(next, slug);
      setHotel(saved);
      setReferenceErrors([]);
      await refresh();
      notify(message);
      const nextSlug = hotelSlug(saved);
      if (nextSlug !== slug) navigate(`/hotels/${nextSlug}/${activeSection}`, { replace: true });
    } catch (error) {
      const details = error instanceof Error ? error.message : "Hotel konnte nicht gespeichert werden.";
      setReferenceErrors(details.split("\n"));
      throw error;
    } finally {
      setBusy(false);
    }
  }

  async function previewSeed() {
    if (!hotel) return;
    setBusy(true);
    try {
      const result = await api.previewSeed(hotel);
      if (result.errors.length) {
        setReferenceErrors(result.errors);
        throw new Error(result.errors.join("\n"));
      }
      setReferenceErrors([]);
      setSeedPreview({ source: result.source, warnings: result.warnings });
    } catch (error) {
      notify(error instanceof Error ? error.message : "Seed-Vorschau konnte nicht erstellt werden.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function generate() {
    if (!hotel) return;
    setBusy(true);
    try {
      const result = await api.generate(hotel);
      setSeedPreview(null);
      await refresh();
      notify(result.backup
        ? `Seed generiert und HAIP aktualisiert. Vorherige Seed in ${result.backup} gesichert.`
        : result.installedPath
          ? "Seed generiert und HAIP aktualisiert."
          : `Seed generiert: ${result.filename}. HAIP-Pfad noch nicht konfiguriert; Datei liegt in generated/ und exports/.`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Seed konnte nicht generiert werden.", "error");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <div className="loading-state">Hotel wird geladen…</div>;
  if (!hotel) return <EmptyState title="Hotel nicht gefunden" detail="Die Hotelkonfiguration ist nicht vorhanden oder wurde entfernt." action={<Link className="button button-secondary" to="/hotels"><ArrowLeft size={16} />Zur Hotelübersicht</Link>} />;

  return (
    <>
      <div className="editor-topline"><Link to="/hotels" className="back-link"><ArrowLeft size={15} />Alle Hotels</Link><span className="breadcrumb-separator">/</span><strong>{hotel.property.name}</strong></div>
      <PageHeader title={hotel.property.name} description={`Hotelcode ${hotel.property.code} · Konfiguration bearbeiten`} actions={
        <>
          <Button variant="secondary" onClick={() => void api.exportHotel(slug, hotel.property.code)}><Download size={16} />JSON exportieren</Button>
          <Button disabled={busy} onClick={() => void previewSeed()}><Sparkles size={16} />{busy ? "Prüfe…" : "Seed generieren"}</Button>
        </>
      } />
      <div className="editor-layout">
        <aside className="editor-nav">
          <span className="nav-caption">HOTELDATEN</span>
          <Link className={activeSection === "property" ? "active" : ""} to={`/hotels/${slug}/property`}>Stammdaten</Link>
          {sidebarCollections.map((key) => (
            <Link className={activeSection === key ? "active" : ""} to={`/hotels/${slug}/${key}`} key={key}>
              {collectionInfo[key].title}<span className="nav-count">{hotel[key].length}</span>
            </Link>
          ))}
          <span className="nav-caption nav-caption-spaced">INTEGRATION</span>
          <Link className={activeSection === "bookingEngine" ? "active" : ""} to={`/hotels/${slug}/bookingEngine`}>Booking Engine</Link>
        </aside>
        <main className="editor-content">
          {referenceErrors.length > 0 && <div className="validation-banner"><CircleAlert size={17} /><div><strong>Bitte Eingaben prüfen</strong>{referenceErrors.map((error) => <span key={error}>{error}</span>)}</div></div>}
          {activeSection === "property" && <PropertyForm hotel={hotel} onSave={(property) => persist({ ...hotel, property })} />}
          {activeSection === "bookingEngine" && <BookingEngineForm hotel={hotel} onChange={(next) => persist(next)} />}
          {activeSection in collectionInfo && <EntityEditor hotel={hotel} collection={activeSection as EntityCollection} onChange={(next) => persist(next)} />}
          <div className="editor-footer"><span>{busy ? "Speichere…" : "Änderungen werden lokal in data/ gespeichert."}</span><Link to="/settings">HAIP-Integration verwalten<ChevronRight size={14} /></Link></div>
        </main>
      </div>
      {seedPreview && <div className="modal-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget && !busy) setSeedPreview(null); }}>
        <section className="preview-modal" role="dialog" aria-modal="true" aria-label="Seed-Vorschau">
          <div className="modal-header"><div><h2>Seed-Vorschau</h2><p>Validiert · noch nicht gespeichert</p></div><Button variant="ghost" aria-label="Schließen" disabled={busy} onClick={() => setSeedPreview(null)}><X size={18} /></Button></div>
          {seedPreview.warnings.map((warning) => <div className="table-footnote" key={warning}><CircleAlert size={15} />{warning}</div>)}
          <pre className="source-preview">{seedPreview.source}</pre>
          <div className="modal-footer"><Button variant="secondary" disabled={busy} onClick={() => setSeedPreview(null)}>Abbrechen</Button><Button disabled={busy} onClick={() => void generate()}><Sparkles size={15} />{busy ? "Speichere…" : "Seed speichern und integrieren"}</Button></div>
        </section>
      </div>}
    </>
  );
}
