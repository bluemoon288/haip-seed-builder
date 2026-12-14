import express, { type ErrorRequestHandler } from "express";
import { createServer } from "node:http";
import path from "node:path";
import { unlink } from "node:fs/promises";
import { hotelSchema, type Hotel } from "../shared/schema";
import {
  analyzeSeedSource,
  generateSeed,
  normalizeImportedHotel,
  validateHotelReferences,
} from "./generator";
import {
  AppSettings,
  assertSeedTarget,
  atomicWrite,
  backupFile,
  createBackup,
  ensureExists,
  exportHotelJson,
  hotelSlug,
  listBackups,
  listHotels,
  loadSettings,
  logAction,
  readJson,
  saveHotel,
  saveSettings,
  targetSeedPath,
  writeJson,
  initializeStorage,
  DATA_DIR,
  GENERATED_DIR,
  EXPORT_DIR,
  SETTINGS_FILE,
  ROOT,
} from "./storage";
import { readTemplateFile } from "./generator";

const app = express();
const port = Number(process.env.PORT ?? 3001);

app.disable("x-powered-by");
app.use((request, response, next) => {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("X-Frame-Options", "DENY");
  if (request.headers.host && !/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(request.headers.host)) {
    response.status(403).json({ error: "Nur lokale Verbindungen sind erlaubt." });
    return;
  }
  next();
});
app.use(express.json({ limit: "10mb" }));

function routeError(error: unknown, response: express.Response): void {
  const message = error instanceof Error ? error.message : "Unerwarteter Serverfehler.";
  response.status(400).json({ error: message });
}

function parseHotel(input: unknown): Hotel {
  const parsed = hotelSchema.safeParse(input);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    throw new Error(`Validierungsfehler:\n${details.join("\n")}`);
  }
  return parsed.data;
}

async function findHotel(slug: string): Promise<Hotel> {
  const hotels = await listHotels();
  const hotel = hotels.find((item) => hotelSlug(item) === slug);
  if (!hotel) throw new Error("Hotel nicht gefunden.");
  return hotel;
}

app.get("/api/health", (_request, response) => response.json({ status: "ok" }));

app.get("/api/dashboard", async (_request, response) => {
  try {
    const [hotels, backups, settings, generatedExists] = await Promise.all([
      listHotels(),
      listBackups(),
      loadSettings(),
      ensureExists(path.join(GENERATED_DIR, "seed.ts")),
    ]);
    response.json({
      hotels,
      backups: backups.length,
      lastGeneratedAt: settings.lastGeneratedAt,
      lastGeneratedHotel: settings.lastGeneratedHotel,
      hasGeneratedSeed: generatedExists,
    });
  } catch (error) {
    routeError(error, response);
  }
});

app.get("/api/config", async (_request, response) => {
  try {
    response.json(await loadSettings());
  } catch (error) {
    routeError(error, response);
  }
});

app.put("/api/config", async (request, response) => {
  try {
    const body = request.body as Partial<AppSettings>;
    const haipPath = typeof body.haipPath === "string" ? body.haipPath.trim() : "";
    if (haipPath) {
      const target = targetSeedPath(haipPath);
      const root = path.resolve(haipPath);
      const { stat } = await import("node:fs/promises");
      const info = await stat(root);
      if (!info.isDirectory()) throw new Error("Der HAIP Installationspfad ist kein Verzeichnis.");
      const parentInfo = await stat(path.dirname(target)).catch(() => null);
      if (!parentInfo?.isDirectory()) throw new Error("Das Verzeichnis packages/database/src wurde nicht gefunden.");
    }
    const current = await loadSettings();
    const settings = { ...current, haipPath };
    await saveSettings(settings);
    await logAction("config-updated", { haipPath });
    response.json(settings);
  } catch (error) {
    routeError(error, response);
  }
});

app.get("/api/hotels", async (_request, response) => {
  try {
    response.json(await listHotels());
  } catch (error) {
    routeError(error, response);
  }
});

app.post("/api/hotels", async (request, response) => {
  try {
    const hotel = parseHotel(request.body);
    const filename = `hotel-${hotelSlug(hotel)}.json`;
    const filePath = path.join(DATA_DIR, filename);
    if (await ensureExists(filePath)) throw new Error("Ein Hotel mit diesem Hotelcode und Namen existiert bereits.");
    await saveHotel(hotel);
    await logAction("hotel-created", { hotel: hotel.property.name, slug: hotelSlug(hotel) });
    response.status(201).json(hotel);
  } catch (error) {
    routeError(error, response);
  }
});

app.get("/api/hotels/:slug", async (request, response) => {
  try {
    response.json(await findHotel(String(request.params.slug)));
  } catch (error) {
    routeError(error, response);
  }
});

app.put("/api/hotels/:slug", async (request, response) => {
  try {
    const originalSlug = String(request.params.slug);
    const current = await findHotel(originalSlug);
    const hotel = parseHotel(request.body);
    const nextSlug = hotelSlug(hotel);
    const hotels = await listHotels();
    if (nextSlug !== originalSlug && hotels.some((entry) => hotelSlug(entry) === nextSlug)) {
      throw new Error("Ein Hotel mit diesem Hotelcode und Namen existiert bereits.");
    }
    await saveHotel(hotel);
    const oldPath = path.join(DATA_DIR, `hotel-${originalSlug}.json`);
    if (path.basename(oldPath) !== path.basename(path.join(DATA_DIR, `hotel-${nextSlug}.json`))) {
      await unlink(oldPath).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
    await logAction("hotel-updated", { hotel: hotel.property.name, slug: nextSlug });
    response.json(hotel);
  } catch (error) {
    routeError(error, response);
  }
});

app.delete("/api/hotels/:slug", async (request, response) => {
  try {
    const slug = String(request.params.slug);
    const hotel = await findHotel(slug);
    await unlink(path.join(DATA_DIR, `hotel-${slug}.json`));
    await logAction("hotel-deleted", { hotel: hotel.property.name });
    response.status(204).end();
  } catch (error) {
    routeError(error, response);
  }
});

app.post("/api/import/hotel", async (request, response) => {
  try {
    const body = request.body as { content?: unknown };
    if (typeof body.content !== "string") throw new Error("Die JSON-Datei fehlt.");
    let imported: unknown;
    try {
      imported = JSON.parse(body.content);
    } catch {
      throw new Error("Die Datei enthält kein gültiges JSON.");
    }
    const result = normalizeImportedHotel(imported);
    await logAction("hotel-imported", { source: "json", hotel: result.hotel.property.name });
    response.json(result);
  } catch (error) {
    routeError(error, response);
  }
});

app.post("/api/import/seed", async (request, response) => {
  try {
    const body = request.body as { content?: unknown };
    if (typeof body.content !== "string") throw new Error("Die Seed-Datei fehlt.");
    const analyzed = analyzeSeedSource(body.content);
    const result = normalizeImportedHotel(analyzed.data);
    const hotel = {
      ...result.hotel,
      property: {
        ...result.hotel.property,
        name: result.hotel.property.name === "Importiertes Hotel" ? "Aus Seed importiert" : result.hotel.property.name,
      },
    };
    await logAction("hotel-imported", { source: "seed.ts", hotel: hotel.property.name });
    response.json({ hotel, warnings: [...analyzed.warnings, ...result.warnings] });
  } catch (error) {
    routeError(error, response);
  }
});

app.post("/api/hotels/:slug/validate", async (request, response) => {
  try {
    const hotel = parseHotel(request.body);
    const errors = validateHotelReferences(hotel);
    response.json({ valid: errors.length === 0, errors });
  } catch (error) {
    routeError(error, response);
  }
});

app.post("/api/hotels/:slug/generate", async (request, response) => {
  try {
    const slug = String(request.params.slug);
    const settings = await loadSettings();
    const target = settings.haipPath ? await assertSeedTarget(settings.haipPath) : null;
    const backup = target && await ensureExists(target) ? await createBackup(target) : null;
    const { source, hotel: persistedHotel, slug: exportSlug } = await generateSeed(request.body);
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "_").replace(/\.\d{3}Z$/, "Z");
    const exportBase = `seed_${persistedHotel.property.code.toUpperCase()}_${stamp}`;
    let exportName = `${exportBase}.ts`;
    let suffix = 1;
    while (await ensureExists(path.join(EXPORT_DIR, exportName))) exportName = `${exportBase}_${suffix++}.ts`;
    await atomicWrite(path.join(EXPORT_DIR, exportName), source);
    if (target) await atomicWrite(target, source);
    const lastGeneratedAt = new Date().toISOString();
    await saveSettings({ ...settings, lastGeneratedAt, lastGeneratedHotel: persistedHotel.property.name });
    await logAction("seed-generated", {
      hotel: persistedHotel.property.name,
      slug,
      export: exportName,
      target,
      backup,
    });
    response.json({
      success: true,
      filename: exportName,
      generatedPath: path.join("generated", "seed.ts"),
      exportPath: path.join("exports", exportName),
      installedPath: target,
      backup,
      hotel: persistedHotel,
      slug: exportSlug,
    });
  } catch (error) {
    routeError(error, response);
  }
});

app.get("/api/backups", async (_request, response) => {
  try {
    response.json(await listBackups());
  } catch (error) {
    routeError(error, response);
  }
});

app.get("/api/backups/:filename", async (request, response) => {
  try {
    const file = backupFile(String(request.params.filename));
    const { readFile } = await import("node:fs/promises");
    response.type("text/plain").send(await readFile(file, "utf8"));
  } catch (error) {
    routeError(error, response);
  }
});

app.get("/api/backups/:filename/download", async (request, response) => {
  try {
    const filename = String(request.params.filename);
    response.download(backupFile(filename), filename);
  } catch (error) {
    routeError(error, response);
  }
});

app.post("/api/backups/:filename/restore", async (request, response) => {
  try {
    const filename = String(request.params.filename);
    const backupPath = backupFile(filename);
    const settings = await loadSettings();
    const target = await assertSeedTarget(settings.haipPath);
    let rollbackBackup: string | null = null;
    if (await ensureExists(target)) rollbackBackup = await createBackup(target);
    const { readFile } = await import("node:fs/promises");
    const content = await readFile(backupPath);
    await atomicWrite(target, content);
    await logAction("backup-restored", { filename, target, rollbackBackup });
    response.json({ success: true, filename, target, rollbackBackup });
  } catch (error) {
    routeError(error, response);
  }
});

app.delete("/api/backups/:filename", async (request, response) => {
  try {
    const filename = String(request.params.filename);
    await unlink(backupFile(filename));
    await logAction("backup-deleted", { filename });
    response.status(204).end();
  } catch (error) {
    routeError(error, response);
  }
});

app.get("/api/template", async (_request, response) => {
  try {
    response.type("text/plain").send(await readTemplateFile());
  } catch (error) {
    routeError(error, response);
  }
});

app.put("/api/template", async (request, response) => {
  try {
    const body = request.body as { source?: unknown };
    if (typeof body.source !== "string") throw new Error("Template-Inhalt fehlt.");
    const required = [
      "PROPERTY", "ROOM_TYPES", "ROOMS", "USERS", "GUESTS", "RESERVATIONS", "RATE_PLANS",
      "SERVICES", "HOUSEKEEPING", "TAX_PROFILES", "CHANNELS", "BOOKING_ENGINE",
    ];
    const source = body.source;
    const missing = required.filter((token) => !source.includes(`{{${token}}}`));
    if (missing.length) throw new Error(`Im Template fehlen Platzhalter: ${missing.join(", ")}`);
    await atomicWrite(path.join(ROOT, "templates", "seed.template.ts"), source);
    await logAction("template-updated");
    response.json({ saved: true });
  } catch (error) {
    routeError(error, response);
  }
});

app.get("/api/export/hotels/:slug", async (request, response) => {
  try {
    const hotel = await findHotel(String(request.params.slug));
    const filename = await exportHotelJson(hotel, hotelSlug(hotel));
    response.download(path.join(EXPORT_DIR, filename), filename);
  } catch (error) {
    routeError(error, response);
  }
});

app.get("/api/export/generated-seed", async (_request, response) => {
  const file = path.join(GENERATED_DIR, "seed.ts");
  if (!(await ensureExists(file))) {
    response.status(404).json({ error: "Es wurde noch keine Seed-Datei generiert." });
    return;
  }
  response.download(file, "seed.ts");
});

app.use("/api", (_request, response) => response.status(404).json({ error: "API-Endpunkt nicht gefunden." }));

const clientDirectory = path.join(ROOT, "app", "dist");
app.use(express.static(clientDirectory));
app.get(/.*/, (_request, response) => response.sendFile(path.join(clientDirectory, "index.html")));

const errors: ErrorRequestHandler = (error, _request, response, _next) => {
  console.error(error);
  response.status(500).json({ error: "Interner Serverfehler." });
};
app.use(errors);

void initializeStorage().then(() => {
  createServer(app).listen(port, "127.0.0.1", () => {
    console.log(`HAIP Seed Builder API läuft auf http://127.0.0.1:${port}`);
  });
});
