import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { t } from "@/i18n";
import { isTauri } from "@/lib/tauri";

/* Plugin (src-tauri/plugins/phone-guard) + app commands (src-tauri/src/phone.rs). */

export interface PhoneStatus {
  supported: boolean;
  usageAccess: boolean;
  accessibility: boolean;
  /** Enabled in Settings but killed (e.g. swiped away on HyperOS): switch it off and on. */
  accessibilityStuck: boolean;
  /** OpenLife restarts a killed pause service by itself (granted once via adb). */
  selfRepair: boolean;
  /** Exempt from battery optimisation (otherwise the phone may freeze the pause service). */
  backgroundAllowed: boolean;
  /** Xiaomi / Redmi / POCO (HyperOS needs Autostart + "No restrictions" too). */
  xiaomi: boolean;
}

export interface UsageToday {
  totalMs: number;
  unlocks: number;
  apps: { packageName: string; label: string; foregroundMs: number }[];
}

export interface InstalledApp {
  packageName: string;
  label: string;
}

export interface ManagedApp {
  id: string;
  packageName: string;
  label: string;
  pauseSeconds: number | null;
}

export const phoneApi = {
  status: () => invoke<PhoneStatus>("plugin:phone-guard|status"),
  openUsageSettings: () => invoke<void>("plugin:phone-guard|open_usage_settings"),
  openAccessibilitySettings: () => invoke<void>("plugin:phone-guard|open_accessibility_settings"),
  requestBackground: () => invoke<void>("plugin:phone-guard|request_background"),
  openAutostartSettings: () => invoke<void>("plugin:phone-guard|open_autostart_settings"),
  openBatterySettings: () => invoke<void>("plugin:phone-guard|open_battery_settings"),
  usageToday: () => invoke<UsageToday>("plugin:phone-guard|usage_today"),
  installedApps: () => invoke<InstalledApp[]>("plugin:phone-guard|installed_apps"),
  managedApps: () => invoke<ManagedApp[]>("phone_apps_list"),
  saveApp: (packageName: string, label: string, pauseSeconds: number) =>
    invoke<void>("phone_app_save", { packageName, label, pauseSeconds }),
  deleteApp: (id: string) => invoke<void>("phone_app_delete", { id }),
  /** Pushes rules + translated pause-screen texts to the Android service. */
  sync: () =>
    invoke<void>("phone_sync", {
      labels: {
        breathe: t("phone.pause.breathe"),
        openAnyway: t("phone.pause.openAnyway"),
        notNow: t("phone.pause.notNow"),
      },
    }),
};

/** Permission status; re-checked whenever the app comes back to the foreground (e.g. from Settings). */
export function usePhoneStatus() {
  const qc = useQueryClient();
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void qc.invalidateQueries({ queryKey: ["phone"] });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [qc]);
  return useQuery({ queryKey: ["phone", "status"], queryFn: phoneApi.status, enabled: isTauri() });
}

export function useUsageToday(enabled: boolean) {
  return useQuery({
    queryKey: ["phone", "usage"],
    queryFn: phoneApi.usageToday,
    enabled: isTauri() && enabled,
    refetchInterval: 60_000,
  });
}

export function useInstalledApps(enabled: boolean) {
  return useQuery({ queryKey: ["phone", "installed"], queryFn: phoneApi.installedApps, enabled: isTauri() && enabled });
}

export function useManagedApps() {
  return useQuery({ queryKey: ["phone", "managed"], queryFn: phoneApi.managedApps, enabled: isTauri() });
}

export function usePhoneMutation<A, R>(fn: (args: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries({ queryKey: ["phone"] }) });
}

/** "2h 15m" / "45m" from milliseconds. */
export function formatScreenTime(ms: number): string {
  const m = Math.round(ms / 60_000);
  const h = Math.floor(m / 60);
  return h > 0 ? t("units.hm", { h, m: m % 60 }) : t("units.m", { m });
}
