import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import ts from "typescript";
import { createEmptyHotel } from "../src/shared/schema";
import { analyzeSeedSource, normalizeImportedHotel, renderSeedTemplate, validateHotelReferences, withStableIds } from "../src/server/generator";
import { readFile } from "node:fs/promises";

test("valid hotel references pass and missing references are reported", () => {
  const hotel = createEmptyHotel();
  const categoryId = crypto.randomUUID();
  const roomId = crypto.randomUUID();
  const guestId = crypto.randomUUID();
  const ratePlanId = crypto.randomUUID();
  hotel.roomTypes.push({
    id: categoryId, name: "Doppelzimmer", code: "DBL", description: "", maxOccupancy: 2,
    standardOccupancy: 2, bedType: "Doppelbett", bedCount: 1, size: 22, accessible: false, amenities: [],
  });
  hotel.rooms.push({ id: roomId, number: "101", floor: "1", building: "", roomTypeId: categoryId, status: "available", accessible: false, maintenanceNote: "" });
  hotel.guests.push({ id: guestId, firstName: "Ada", lastName: "Muster", email: "", phone: "", vip: false, company: "", loyaltyNumber: "" });
  hotel.ratePlans.push({ id: ratePlanId, name: "Flex", code: "FLEX", baseRate: 120, currency: "EUR", mealPlan: "", policy: "" });
  hotel.reservations.push({
    id: crypto.randomUUID(), guestId, roomId, roomTypeId: categoryId, ratePlanId,
    arrival: "2026-07-01", departure: "2026-07-03", status: "confirmed", source: "", amount: 240,
  });
  assert.deepEqual(validateHotelReferences(hotel), []);
  hotel.reservations[0].guestId = "missing";
  assert.match(validateHotelReferences(hotel).join(" "), /Gast nicht gefunden/);
});

test("static seed import reads literals without executing source", () => {
  const result = analyzeSeedSource(`
    const property = { name: "Alpenblick", code: "ALP" } as const;
    const roomTypes = [{ id: "type-1", name: "Suite", code: "STE" }] as const;
    export default { property, roomTypes } as const;
  `);
  assert.deepEqual(result.data.property, { name: "Alpenblick", code: "ALP" });
  assert.deepEqual(result.data.roomTypes, [{ id: "type-1", name: "Suite", code: "STE" }]);
  assert.match(result.warnings[0], /property, roomTypes/);
});

test("hotel JSON import applies safe defaults and stable collection fields", () => {
  const imported = normalizeImportedHotel({ property: { name: "Import", code: "IMP" }, roomTypes: [] });
  assert.equal(imported.hotel.property.name, "Import");
  assert.equal(imported.hotel.property.currency, "EUR");
  assert.deepEqual(imported.hotel.roomTypes, []);
});

test("generation assigns UUIDs to records without IDs", () => {
  const hotel = withStableIds({ property: { name: "Legacy Hotel", code: "LEGACY" } });
  assert.match(hotel.property.id, /^[0-9a-f-]{36}$/i);
  assert.equal(hotel.property.name, "Legacy Hotel");
});

test("seed template renders all hotel data as syntactically valid TypeScript", async () => {
  const hotel = createEmptyHotel("Test Hotel", "TEST");
  hotel.roomTypes.push({
    id: crypto.randomUUID(), name: "Doppelzimmer", code: "DBL", description: "", maxOccupancy: 2,
    standardOccupancy: 2, bedType: "Doppelbett", bedCount: 1, size: 22, accessible: false, amenities: ["WLAN"],
  });
  const template = await readFile(path.join(process.cwd(), "templates", "seed.template.ts"), "utf8");
  const output = renderSeedTemplate(hotel, template);
  const compiled = ts.transpileModule(output, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    reportDiagnostics: true,
  });
  assert.deepEqual(compiled.diagnostics, []);
  assert.match(output, /Test Hotel/);
  assert.match(output, /WLAN/);
  assert.doesNotMatch(output, /\{\{[A-Z_]+\}\}/);
});
