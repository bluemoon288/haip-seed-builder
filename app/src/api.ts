import type { AppSettings, BackupInfo, DashboardData } from "./types";
import type { Hotel } from "../../src/shared/schema";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  if (!response.ok) {
    let message = `Anfrage fehlgeschlagen (${response.status}).`;
    try {
      const body = await response.json() as { error?: string };
      message = body.error ?? message;
    } catch {
      // The response may be a non-JSON download error.
    }
    throw new Error(message);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export const api = {
  dashboard: () => request<DashboardData>("/api/dashboard"),
  config: () => request<AppSettings>("/api/config"),
  saveConfig: (haipPath: string) =>
    request<AppSettings>("/api/config", { method: "PUT", body: JSON.stringify({ haipPath }) }),
  hotels: () => request<Hotel[]>("/api/hotels"),
  saveHotel: (hotel: Hotel, slug?: string) =>
    request<Hotel>(slug ? `/api/hotels/${encodeURIComponent(slug)}` : "/api/hotels", {
      method: slug ? "PUT" : "POST",
      body: JSON.stringify(hotel),
    }),
  deleteHotel: (slug: string) =>
    request<void>(`/api/hotels/${encodeURIComponent(slug)}`, { method: "DELETE" }),
  importHotel: (content: string) =>
    request<{ hotel: Hotel; warnings: string[] }>("/api/import/hotel", {
      method: "POST",
      body: JSON.stringify({ content }),
    }),
  importSeed: (content: string) =>
    request<{ hotel: Hotel; warnings: string[] }>("/api/import/seed", {
      method: "POST",
      body: JSON.stringify({ content }),
    }),
  generate: (hotel: Hotel, slug: string) =>
    request<{
      success: boolean;
      filename: string;
      installedPath: string | null;
      backup: string | null;
    }>(`/api/hotels/${encodeURIComponent(slug)}/generate`, {
      method: "POST",
      body: JSON.stringify(hotel),
    }),
  backups: () => request<BackupInfo[]>("/api/backups"),
  restoreBackup: (filename: string) =>
    request<{ success: boolean; target: string; rollbackBackup: string | null }>(
      `/api/backups/${encodeURIComponent(filename)}/restore`,
      { method: "POST", body: "{}" },
    ),
  deleteBackup: (filename: string) =>
    request<void>(`/api/backups/${encodeURIComponent(filename)}`, { method: "DELETE" }),
  template: () => fetch("/api/template").then(async (response) => {
    if (!response.ok) throw new Error("Seed-Template konnte nicht geladen werden.");
    return response.text();
  }),
  saveTemplate: (source: string) =>
    request<{ saved: boolean }>("/api/template", { method: "PUT", body: JSON.stringify({ source }) }),
  validateHotel: (hotel: Hotel, slug: string) =>
    request<{ valid: boolean; errors: string[] }>(`/api/hotels/${encodeURIComponent(slug)}/validate`, {
      method: "POST",
      body: JSON.stringify(hotel),
    }),
};
