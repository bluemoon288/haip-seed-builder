import { create } from "zustand";
import { api } from "./api";
import type { AppSettings, DashboardData } from "./types";
import type { Hotel } from "../../src/shared/schema";

interface AppState {
  hotels: Hotel[];
  settings: AppSettings | null;
  dashboard: DashboardData | null;
  loading: boolean;
  notice: { message: string; kind: "success" | "error" } | null;
  refresh: () => Promise<void>;
  notify: (message: string, kind?: "success" | "error") => void;
  clearNotice: () => void;
}

export const useAppStore = create<AppState>((set) => ({
  hotels: [],
  settings: null,
  dashboard: null,
  loading: true,
  notice: null,
  refresh: async () => {
    set({ loading: true });
    try {
      const [dashboard, settings] = await Promise.all([api.dashboard(), api.config()]);
      set({ dashboard, hotels: dashboard.hotels, settings, loading: false });
    } catch (error) {
      set({ loading: false });
      throw error;
    }
  },
  notify: (message, kind = "success") => set({ notice: { message, kind } }),
  clearNotice: () => set({ notice: null }),
}));
