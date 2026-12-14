import type { Hotel } from "../../src/shared/schema";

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

export interface DashboardData {
  hotels: Hotel[];
  backups: number;
  lastGeneratedAt: string | null;
  lastGeneratedHotel: string | null;
  hasGeneratedSeed: boolean;
}
