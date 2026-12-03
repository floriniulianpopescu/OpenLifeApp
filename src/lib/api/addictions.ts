import { invoke } from "@tauri-apps/api/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isTauri } from "@/lib/tauri";
import { t } from "@/i18n";

/* Mirrors src-tauri/src/addictions.rs. Times are epoch ms. */

export interface Habit {
  id: string;
  name: string;
  color: string | null;
  trackingSinceAt: number;
  streakStartAt: number;
  bestStreakMs: number;
  averageStreakMs: number | null;
  relapseCount: number;
  whysCount: number;
}

export interface Relapse {
  id: string;
  occurredAt: number;
  trigger: string | null;
  note: string | null;
}

export interface Why {
  id: string;
  habitId: string | null;
  text: string;
  photoPath: string | null;
}

export const addictionsApi = {
  habits: () => invoke<Habit[]>("habits_list"),
  saveHabit: (id: string | null, input: { name: string; color: string | null; trackingSinceAt: number }) =>
    invoke<string>("habit_save", { id, input }),
  deleteHabit: (id: string) => invoke<void>("habit_delete", { id }),
  relapses: (habitId: string) => invoke<Relapse[]>("relapses_list", { habitId }),
  addRelapse: (habitId: string, input: { occurredAt: number; trigger: string | null; note: string | null }) =>
    invoke<string>("relapse_add", { habitId, input }),
  deleteRelapse: (id: string) => invoke<void>("relapse_delete", { id }),
  whys: (habitId: string | null) => invoke<Why[]>("whys_list", { habitId }),
  saveWhy: (id: string | null, input: { habitId: string | null; text: string; photoPath: string | null }) =>
    invoke<string>("why_save", { id, input }),
  deleteWhy: (id: string) => invoke<void>("why_delete", { id }),
};

export function useHabits() {
  return useQuery({ queryKey: ["addictions", "habits"], queryFn: addictionsApi.habits, enabled: isTauri() });
}

export function useRelapses(habitId: string | null) {
  return useQuery({
    queryKey: ["addictions", "relapses", habitId],
    queryFn: () => addictionsApi.relapses(habitId!),
    enabled: isTauri() && !!habitId,
  });
}

export function useWhys(habitId: string | null, enabled = true) {
  return useQuery({
    queryKey: ["addictions", "whys", habitId],
    queryFn: () => addictionsApi.whys(habitId),
    enabled: isTauri() && enabled,
  });
}

export function useAddictionsMutation<A, R>(fn: (args: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries({ queryKey: ["addictions"] }) });
}

/* ---------- streak helpers (mirror the Rust milestones) ---------- */

const DAY = 86_400_000;
const MILESTONES = [1, 3, 7, 14, 21, 30, 60, 90, 180, 270, 365];

export function nextMilestone(days: number): number {
  return MILESTONES.find((m) => m > days) ?? (Math.floor(days / 365) + 1) * 365;
}

/** "42d 5h", "5h 12m", "12m". */
export function formatDuration(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const min = m % 60;
  if (d > 0) return t("units.dh", { d, h });
  if (h > 0) return t("units.hm", { h, m: min });
  return t("units.m", { m: min });
}

export function milestoneLabel(days: number): string {
  if (days % 365 === 0) return t("units.years", { count: days / 365 });
  if (days >= 30 && days % 30 === 0) return t("units.months", { count: days / 30 });
  if (days % 7 === 0) return t("units.weeks", { count: days / 7 });
  return t("units.days", { count: days });
}

/** Current streak progress towards the next milestone. */
export function streakProgress(streakStartAt: number, now: number) {
  const ms = Math.max(0, now - streakStartAt);
  const days = Math.floor(ms / DAY);
  const next = nextMilestone(days);
  const prevIdx = MILESTONES.indexOf(next) - 1;
  const prev = next > 365 ? next - 365 : prevIdx >= 0 ? MILESTONES[prevIdx] : 0;
  const pct = Math.min(100, ((ms / DAY - prev) / (next - prev)) * 100);
  return { ms, days, next, pct };
}

/** <input type="datetime-local"> value ↔ epoch ms (local time). */
export function toDateTimeLocal(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export const fromDateTimeLocal = (v: string) => new Date(v).getTime();
