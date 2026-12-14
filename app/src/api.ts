import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { AppSettings, BackupInfo, DashboardData } from "./types";
import type { Hotel } from "../../src/shared/schema";

async function command<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(name, args);
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : String(reason);
    try {
      await invoke("log_error", { message });
    } catch (loggingError) {
      const logMessage = loggingError instanceof Error ? loggingError.message : String(loggingError);
      throw new Error(`${message}\nFehlerprotokollierung fehlgeschlagen: ${logMessage}`);
    }
    throw new Error(message);
  }
}

export const api = {
  dashboard: () => command<DashboardData>("get_dashboard"),
  config: () => command<AppSettings>("get_settings"),
  saveConfig: (haipPath: string) =>
    command<AppSettings>("save_settings", { haipPath }),
  async selectHaipFolder(): Promise<string | null> {
    try {
      const selected = await open({ directory: true, multiple: false, title: "HAIP Projektordner auswählen" });
      return typeof selected === "string" ? selected : null;
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      await command("log_error", { message });
      throw new Error(message);
    }
  },
  hotels: () => command<Hotel[]>("list_hotels_command"),
  saveHotel: (hotel: Hotel, slug?: string) =>
    command<Hotel>("save_hotel", { hotel, slug: slug ?? null }),
  deleteHotel: (slug: string) => command<void>("delete_hotel", { slug }),
  importHotel: (content: string) =>
    command<{ hotel: Hotel; warnings: string[] }>("import_hotel", { content }),
  importSeed: (content: string) =>
    command<{ hotel: Hotel; warnings: string[] }>("import_seed", { content }),
  previewSeed: (hotel: Hotel) =>
    command<{ source: string; errors: string[]; warnings: string[]; installedPath: string | null }>("preview_seed", { hotel }),
  generate: (hotel: Hotel) =>
    command<{
      success: boolean;
      filename: string;
      installedPath: string | null;
      backup: string | null;
    }>("generate_seed", { hotel }),
  backups: () => command<BackupInfo[]>("list_backups"),
  readBackup: (filename: string) => command<string>("read_backup", { filename }),
  restoreBackup: (filename: string) =>
    command<{ success: boolean; target: string; rollbackBackup: string | null }>("restore_backup", { filename }),
  deleteBackup: (filename: string) => command<void>("delete_backup", { filename }),
  template: () => command<string>("get_template"),
  saveTemplate: (source: string) =>
    command<{ saved: boolean }>("save_template", { source }),
  validateHotel: (hotel: Hotel, slug: string) =>
    command<{ valid: boolean; errors: string[] }>("validate_hotel_command", { hotel, slug }),
  async exportBackup(filename: string) {
    try {
      const destination = await save({ defaultPath: filename, filters: [{ name: "TypeScript", extensions: ["ts"] }] });
      if (destination) await command("export_backup", { filename, destination });
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      await command("log_error", { message });
      throw new Error(message);
    }
  },
  async exportHotel(slug: string, name: string) {
    try {
      const destination = await save({ defaultPath: `hotel-${name}.json`, filters: [{ name: "JSON", extensions: ["json"] }] });
      if (destination) await command("export_hotel", { slug, destination });
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      await command("log_error", { message });
      throw new Error(message);
    }
  },
};
