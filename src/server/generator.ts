import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import { hotelSchema, type Hotel } from "../shared/schema";
import { atomicWrite, copyTemplate, hotelSlug, saveHotel } from "./storage";

const placeholders: Record<string, keyof Hotel> = {
  PROPERTY: "property",
  ROOM_TYPES: "roomTypes",
  ROOMS: "rooms",
  USERS: "users",
  GUESTS: "guests",
  RESERVATIONS: "reservations",
  RATE_PLANS: "ratePlans",
  SERVICES: "services",
  HOUSEKEEPING: "housekeeping",
  TAX_PROFILES: "taxProfiles",
  CHANNELS: "channels",
  BOOKING_ENGINE: "bookingEngine",
};

export function withStableIds(input: unknown): Hotel {
  const updated = input && typeof input === "object" && !Array.isArray(input)
    ? structuredClone(input) as Record<string, unknown>
    : {};
  if (updated.property && typeof updated.property === "object" && !Array.isArray(updated.property)) {
    const property = updated.property as Record<string, unknown>;
    if (!property.id) property.id = randomUUID();
  }
  for (const collection of [
    "roomTypes",
    "rooms",
    "users",
    "guests",
    "reservations",
    "ratePlans",
    "services",
    "housekeeping",
    "taxProfiles",
    "channels",
  ] as const) {
    const rows = updated[collection];
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      if (!row || typeof row !== "object" || Array.isArray(row)) continue;
      const record = row as Record<string, unknown>;
      if (!record.id) record.id = randomUUID();
    }
  }
  return hotelSchema.parse(updated);
}

export function validateHotelReferences(hotel: Hotel): string[] {
  const errors: string[] = [];
  const collections = [
    ["Zimmerkategorien", hotel.roomTypes],
    ["Zimmer", hotel.rooms],
    ["Benutzer", hotel.users],
    ["Gäste", hotel.guests],
    ["Reservierungen", hotel.reservations],
    ["Rate Plans", hotel.ratePlans],
    ["Services", hotel.services],
    ["Housekeeping", hotel.housekeeping],
    ["Tax Profiles", hotel.taxProfiles],
    ["Kanäle", hotel.channels],
  ] as const;
  for (const [label, rows] of collections) {
    const seen = new Set<string>();
    for (const row of rows) {
      if (seen.has(row.id)) errors.push(`${label}: doppelte ID ${row.id}.`);
      seen.add(row.id);
    }
  }
  const ids = {
    roomTypes: new Set(hotel.roomTypes.map((row) => row.id)),
    rooms: new Set(hotel.rooms.map((row) => row.id)),
    guests: new Set(hotel.guests.map((row) => row.id)),
    ratePlans: new Set(hotel.ratePlans.map((row) => row.id)),
  };
  hotel.rooms.forEach((room, index) => {
    if (!ids.roomTypes.has(room.roomTypeId)) errors.push(`Zimmer ${index + 1}: Zimmerkategorie nicht gefunden.`);
  });
  hotel.reservations.forEach((reservation, index) => {
    const label = `Reservierung ${index + 1}`;
    if (!ids.guests.has(reservation.guestId)) errors.push(`${label}: Gast nicht gefunden.`);
    const room = hotel.rooms.find((entry) => entry.id === reservation.roomId);
    if (!room) errors.push(`${label}: Zimmer nicht gefunden.`);
    if (!ids.roomTypes.has(reservation.roomTypeId)) errors.push(`${label}: Zimmerkategorie nicht gefunden.`);
    else if (room && room.roomTypeId !== reservation.roomTypeId) errors.push(`${label}: Zimmer und Zimmerkategorie passen nicht zusammen.`);
    if (!ids.ratePlans.has(reservation.ratePlanId)) errors.push(`${label}: Rate Plan nicht gefunden.`);
    if (reservation.arrival && reservation.departure && reservation.departure <= reservation.arrival) {
      errors.push(`${label}: Abreise muss nach der Anreise liegen.`);
    }
  });
  hotel.housekeeping.forEach((task, index) => {
    if (task.roomId && !ids.rooms.has(task.roomId)) errors.push(`Housekeeping-Aufgabe ${index + 1}: Zimmer nicht gefunden.`);
  });
  return errors;
}

function serialize(value: unknown): string {
  return JSON.stringify(value, null, 2)
    .split("\n")
    .map((line, index) => (index === 0 ? line : `  ${line}`))
    .join("\n");
}

export function renderSeedTemplate(hotel: Hotel, template: string): string {
  const source = template.replace(/\{\{([A-Z_]+)\}\}/g, (match, token: string) => {
    const key = placeholders[token];
    if (!key) throw new Error(`Unbekannter Template-Platzhalter: ${match}`);
    return serialize(hotel[key]);
  });
  if (/\{\{[^}]+\}\}/.test(source)) throw new Error("Nicht alle Seed-Template-Platzhalter wurden ersetzt.");
  const validation = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    reportDiagnostics: true,
  });
  const issue = validation.diagnostics?.find((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);
  if (issue) {
    throw new Error(`Seed-Template erzeugt ungültigen TypeScript-Code: ${ts.flattenDiagnosticMessageText(issue.messageText, "\n")}`);
  }
  return source;
}

export async function generateSeed(hotelInput: unknown): Promise<{ hotel: Hotel; source: string; slug: string }> {
  const hotel = withStableIds(hotelInput);
  const referenceErrors = validateHotelReferences(hotel);
  if (referenceErrors.length) throw new Error(referenceErrors.join("\n"));

  const template = await copyTemplate();
  const source = renderSeedTemplate(hotel, template);

  const slug = hotelSlug(hotel);
  await saveHotel(hotel);
  await atomicWrite(path.join(process.cwd(), "generated", "seed.ts"), source);
  return { hotel, source, slug };
}

type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

function propertyName(name: ts.PropertyName | ts.BindingName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  return null;
}

function resolveStaticValue(
  node: ts.Expression,
  declarations: Map<string, ts.Expression>,
  depth = 0,
): JsonValue | undefined {
  if (depth > 20) return undefined;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken) {
    const inner = resolveStaticValue(node.operand, declarations, depth + 1);
    return typeof inner === "number" ? -inner : undefined;
  }
  if (ts.isIdentifier(node)) {
    const resolved = declarations.get(node.text);
    return resolved ? resolveStaticValue(resolved, declarations, depth + 1) : undefined;
  }
  if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isTypeAssertionExpression(node) || ts.isParenthesizedExpression(node)) {
    return resolveStaticValue(node.expression, declarations, depth + 1);
  }
  if (ts.isArrayLiteralExpression(node)) {
    const array: JsonValue[] = [];
    for (const element of node.elements) {
      if (ts.isSpreadElement(element)) return undefined;
      const value = resolveStaticValue(element, declarations, depth + 1);
      if (value === undefined) return undefined;
      array.push(value);
    }
    return array;
  }
  if (ts.isObjectLiteralExpression(node)) {
    const object: { [key: string]: JsonValue } = {};
    for (const member of node.properties) {
      if (ts.isShorthandPropertyAssignment(member)) {
        const value = resolveStaticValue(member.name, declarations, depth + 1);
        if (value === undefined) return undefined;
        object[member.name.text] = value;
        continue;
      }
      if (!ts.isPropertyAssignment(member)) return undefined;
      const key = propertyName(member.name);
      const value = resolveStaticValue(member.initializer, declarations, depth + 1);
      if (key === null || value === undefined) return undefined;
      object[key] = value;
    }
    return object;
  }
  return undefined;
}

const importAliases: Record<string, string[]> = {
  property: ["property", "hotel", "hotelproperty"],
  roomTypes: ["roomtypes", "roomtype", "accommodationtypes"],
  rooms: ["rooms", "room"],
  users: ["users", "user", "staff"],
  guests: ["guests", "guest"],
  reservations: ["reservations", "reservation", "bookings"],
  ratePlans: ["rateplans", "rateplan", "rates"],
  services: ["services", "service"],
  housekeeping: ["housekeeping", "housekeepingtasks"],
  taxProfiles: ["taxprofiles", "taxprofile", "taxes"],
  channels: ["channels", "channel"],
  bookingEngine: ["bookingengine", "bookingenginesettings"],
};

function normalizedKey(value: string): string {
  return value.replace(/[^a-z0-9]/gi, "").toLowerCase();
}

export function analyzeSeedSource(source: string): { data: Record<string, unknown>; warnings: string[] } {
  const file = ts.createSourceFile("imported-seed.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const declarations = new Map<string, ts.Expression>();
  const values = new Map<string, JsonValue>();
  const variableDeclarations: ts.VariableDeclaration[] = [];
  const exports: ts.Expression[] = [];
  const collect = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      declarations.set(node.name.text, node.initializer);
      variableDeclarations.push(node);
    }
    if (ts.isExportAssignment(node)) exports.push(node.expression);
    ts.forEachChild(node, collect);
  };
  collect(file);

  const result: Record<string, unknown> = {};
  const warnings: string[] = [];
  const candidates: Record<string, unknown> = {};
  for (const declaration of variableDeclarations) {
    if (!ts.isIdentifier(declaration.name) || !declaration.initializer) continue;
    const value = resolveStaticValue(declaration.initializer, declarations);
    if (value !== undefined) values.set(declaration.name.text, value);
  }
  for (const value of values.values()) {
    if (!value || Array.isArray(value) || typeof value !== "object") continue;
    Object.assign(candidates, value);
  }
  for (const expression of exports) {
    const value = resolveStaticValue(expression, declarations);
    if (value && !Array.isArray(value) && typeof value === "object") Object.assign(candidates, value);
  }
  for (const [field, aliases] of Object.entries(importAliases)) {
    const matchingProperty = Object.entries(candidates).find(([key]) => aliases.includes(normalizedKey(key)));
    if (matchingProperty) {
      result[field] = matchingProperty[1];
      continue;
    }
    const matchingVariable = [...values.entries()].find(([name, value]) => {
      const key = normalizedKey(name);
      return aliases.some((alias) => key === alias || key.startsWith(alias) || key.endsWith(alias)) &&
        (field === "property" || field === "bookingEngine" ? typeof value === "object" && !Array.isArray(value) : Array.isArray(value));
    });
    if (matchingVariable) result[field] = matchingVariable[1];
  }
  const found = Object.keys(result);
  if (!found.length) warnings.push("Keine statischen Seed-Daten erkannt. Die Datei enthält möglicherweise dynamische Datenbank-Aufrufe.");
  else warnings.push(`Erkannte Bereiche: ${found.join(", ")}. Dynamische TypeScript-Ausdrücke wurden aus Sicherheitsgründen nicht ausgeführt.`);
  return { data: result, warnings };
}

export function normalizeImportedHotel(input: unknown): { hotel: Hotel; warnings: string[] } {
  const source = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const rawProperty = (source.property ?? source.hotel ?? {}) as Record<string, unknown>;
  const data = {
    property: {
      ...rawProperty,
      id: rawProperty.id ?? randomUUID(),
      name: rawProperty.name ?? rawProperty.hotelName ?? "Importiertes Hotel",
      code: rawProperty.code ?? rawProperty.hotelCode ?? "IMPORT",
      stars: rawProperty.stars ?? rawProperty.starRating ?? 0,
      roomCount: rawProperty.roomCount ?? rawProperty.numberOfRooms ?? 0,
    },
    roomTypes: source.roomTypes ?? source.room_types ?? [],
    rooms: source.rooms ?? [],
    users: source.users ?? [],
    guests: source.guests ?? [],
    reservations: source.reservations ?? [],
    ratePlans: source.ratePlans ?? source.rate_plans ?? [],
    services: source.services ?? [],
    housekeeping: source.housekeeping ?? [],
    taxProfiles: source.taxProfiles ?? source.tax_profiles ?? [],
    channels: source.channels ?? [],
    bookingEngine: source.bookingEngine ?? source.booking_engine ?? {},
  };
  const warnings: string[] = [];
  const normalizeRows = (rows: unknown, kind: string): unknown[] => {
    if (!Array.isArray(rows)) {
      warnings.push(`${kind}: erwartetes Array nicht gefunden; leer importiert.`);
      return [];
    }
    return rows.map((row) => {
      if (!row || typeof row !== "object" || Array.isArray(row)) return row;
      const record = row as Record<string, unknown>;
      return {
        ...record,
        id: record.id ?? record.uuid ?? randomUUID(),
        ...(kind === "roomTypes" ? {
          name: record.name ?? record.typeName ?? record.roomTypeName,
          code: record.code ?? record.shortCode ?? record.abbreviation,
          maxOccupancy: record.maxOccupancy ?? record.maxGuests ?? record.maxOccupancy,
          standardOccupancy: record.standardOccupancy ?? record.defaultOccupancy ?? record.maxGuests ?? 2,
          amenities: record.amenities ?? record.features ?? [],
        } : {}),
        ...(kind === "rooms" ? {
          number: record.number ?? record.roomNumber,
          roomTypeId: record.roomTypeId ?? record.typeId ?? record.roomType,
        } : {}),
        ...(kind === "users" ? { name: record.name ?? [record.firstName, record.lastName].filter(Boolean).join(" ") } : {}),
        ...(kind === "guests" ? {
          firstName: record.firstName ?? record.name,
          lastName: record.lastName ?? record.surname ?? "Import",
        } : {}),
        ...(kind === "ratePlans" ? {
          baseRate: record.baseRate ?? record.rate ?? record.price ?? 0,
          code: record.code ?? record.name,
        } : {}),
      };
    });
  };
  for (const key of ["roomTypes", "rooms", "users", "guests", "reservations", "ratePlans", "services", "housekeeping", "taxProfiles", "channels"] as const) {
    data[key] = normalizeRows(data[key], key) as never;
  }
  const parsed = hotelSchema.safeParse(data);
  if (parsed.success) return { hotel: parsed.data, warnings };
  const issues = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  throw new Error(`Importdaten sind nicht kompatibel:\n${issues.join("\n")}`);
}

export async function readTemplateFile(): Promise<string> {
  return readFile(path.join(process.cwd(), "templates", "seed.template.ts"), "utf8");
}
