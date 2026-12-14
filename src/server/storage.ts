import { randomUUID } from "node:crypto";
import {
  access,
  copyFile,
  mkdir,
  readFile,
  readdir,
  rename,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { hotelSchema, type Hotel } from "../shared/schema";

export const ROOT = path.resolve(process.cwd());
export const DATA_DIR = path.join(ROOT, "data");
export const BACKUP_DIR = path.join(ROOT, "backups");
export const GENERATED_DIR = path.join(ROOT, "generated");
export const EXPORT_DIR = path.join(ROOT, "exports");
export const LOG_DIR = path.join(ROOT, "logs");
export const SEED_RELATIVE_PATH = path.join("packages", "database", "src", "seed.ts");
export const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");

export interface AppSettings {
  haipPath: string;
  lastGeneratedAt: string | null;
  lastGeneratedHotel: string | null;
}

export interface BackupInfo {
  filename: string;
  createdAt: string;
  size: number;
}

const defaultSettings: AppSettings = {
  haipPath: "",
  lastGeneratedAt: null,
  lastGeneratedHotel: null,
};

export async function initializeStorage(): Promise<void> {
  await Promise.all(
    [DATA_DIR, BACKUP_DIR, GENERATED_DIR, EXPORT_DIR, LOG_DIR].map((directory) =>
      mkdir(directory, { recursive: true }),
    ),
  );
  try {
    await access(SETTINGS_FILE);
  } catch {
    await writeJson(SETTINGS_FILE, defaultSettings);
  }
}

export async function readJson<T>(filePath: string): Promise<T> {
  return JSON.parse(await readFile(filePath, "utf8")) as T;
}

export async function writeJson(filePath: string, value: unknown): Promise<void> {
  await atomicWrite(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

export async function atomicWrite(filePath: string, contents: string | Buffer): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, contents, { flag: "wx" });
    await rename(temporary, filePath);
  } catch (error) {
    const { unlink } = await import("node:fs/promises");
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
}

export async function loadSettings(): Promise<AppSettings> {
  try {
    const settings = await readJson<Partial<AppSettings>>(SETTINGS_FILE);
    return { ...defaultSettings, ...settings };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return defaultSettings;
    throw error;
  }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await writeJson(SETTINGS_FILE, settings);
}

export function validHotelId(id: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,62}$/i.test(id);
}

export function hotelFile(id: string): string {
  if (!validHotelId(id)) throw new Error("Ungültige Hotel-ID.");
  return path.join(DATA_DIR, `hotel-${id.toLowerCase()}.json`);
}

export async function listHotels(): Promise<Hotel[]> {
  const files = await readdir(DATA_DIR);
  const results: Hotel[] = [];
  for (const filename of files.filter((entry) => /^hotel-[a-z0-9-]+\.json$/i.test(entry))) {
    const hotel = hotelSchema.parse(await readJson(path.join(DATA_DIR, filename)));
    results.push(hotel);
  }
  return results.sort((a, b) => a.property.name.localeCompare(b.property.name));
}

export function hotelSlug(hotel: Hotel): string {
  return `${hotel.property.code}-${hotel.property.name}`
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60) || "hotel";
}

export async function saveHotel(hotel: Hotel): Promise<void> {
  await writeJson(hotelFile(hotelSlug(hotel)), hotel);
}

export function targetSeedPath(haipPath: string): string {
  if (!haipPath.trim()) throw new Error("Bitte zuerst den HAIP Installationspfad konfigurieren.");
  const installationPath = path.resolve(haipPath);
  const target = path.resolve(installationPath, SEED_RELATIVE_PATH);
  if (!target.startsWith(`${installationPath}${path.sep}`)) {
    throw new Error("Der Seed-Pfad liegt außerhalb der HAIP-Installation.");
  }
  return target;
}

export async function assertSeedTarget(haipPath: string): Promise<string> {
  const installationPath = path.resolve(haipPath);
  const target = targetSeedPath(installationPath);
  const [rootStat, parentStat] = await Promise.all([
    stat(installationPath).catch(() => null),
    stat(path.dirname(target)).catch(() => null),
  ]);
  if (!rootStat?.isDirectory()) throw new Error("Der HAIP Installationspfad ist kein vorhandenes Verzeichnis.");
  if (!parentStat?.isDirectory()) {
    throw new Error(`Das HAIP Seed-Verzeichnis existiert nicht: ${path.dirname(target)}`);
  }
  const [realRoot, realParent] = await Promise.all([
    import("node:fs/promises").then(({ realpath }) => realpath(installationPath)),
    import("node:fs/promises").then(({ realpath }) => realpath(path.dirname(target))),
  ]);
  if (realParent !== realRoot && !realParent.startsWith(`${realRoot}${path.sep}`)) {
    throw new Error("Das HAIP Seed-Verzeichnis verweist außerhalb der Installation.");
  }
  return target;
}

function timestamp(): string {
  return new Date().toISOString().replace(/[-:]/g, "").replace("T", "_").replace(/\.\d{3}Z$/, "Z");
}

export async function createBackup(sourcePath: string): Promise<string> {
  const date = timestamp();
  let filename = `seed_backup_${date}.ts`;
  let attempt = 1;
  while (true) {
    try {
      await access(path.join(BACKUP_DIR, filename));
      filename = `seed_backup_${date}_${attempt++}.ts`;
    } catch {
      break;
    }
  }
  await copyFile(sourcePath, path.join(BACKUP_DIR, filename));
  return filename;
}

export async function listBackups(): Promise<BackupInfo[]> {
  const filenames = (await readdir(BACKUP_DIR))
    .filter((name) => /^seed_backup_[\w.-]+\.ts$/i.test(name))
    .sort()
    .reverse();
  return Promise.all(
    filenames.map(async (filename) => {
      const info = await stat(path.join(BACKUP_DIR, filename));
      return { filename, createdAt: info.mtime.toISOString(), size: info.size };
    }),
  );
}

export function backupFile(filename: string): string {
  if (!/^seed_backup_[\w.-]+\.ts$/i.test(filename) || filename.includes("..")) {
    throw new Error("Ungültiger Backup-Dateiname.");
  }
  return path.join(BACKUP_DIR, filename);
}

export async function exportHotelJson(hotel: Hotel, slug: string): Promise<string> {
  const timestamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "_").replace(/\.\d{3}Z$/, "Z");
  const base = `hotel-${slug}_${timestamp}`;
  let filename = `${base}.json`;
  let attempt = 1;
  while (await ensureExists(path.join(EXPORT_DIR, filename))) filename = `${base}_${attempt++}.json`;
  await writeJson(path.join(EXPORT_DIR, filename), hotel);
  return filename;
}

export async function logAction(action: string, details: Record<string, unknown> = {}): Promise<void> {
  const line = JSON.stringify({ at: new Date().toISOString(), action, ...details });
  await writeFile(path.join(LOG_DIR, "activity.log"), `${line}\n`, { flag: "a" });
}

export async function copyTemplate(): Promise<string> {
  return readFile(path.join(ROOT, "templates", "seed.template.ts"), "utf8");
}

export async function ensureExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}
