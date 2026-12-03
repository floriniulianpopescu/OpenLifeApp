import { invoke } from "@tauri-apps/api/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNow } from "@/hooks/use-now";
import { toLocalDate } from "@/lib/date";
import { isTauri } from "@/lib/tauri";
import { t } from "@/i18n";

/* Mirrors src-tauri/src/profile.rs */

export type Sex = "male" | "female";
export type ActivityLevel = "sedentary" | "light" | "moderate" | "active" | "very_active";
export type WeightGoal = "lose" | "maintain" | "gain";
export type Locale = "en" | "ro";

export interface NutritionGoal {
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  source: "calculated" | "override";
}

export interface Profile {
  firstName: string;
  sex: Sex | null;
  birthDate: string | null;
  heightCm: number | null;
  weightKg: number | null;
  activityLevel: ActivityLevel | null;
  weightGoal: WeightGoal | null;
  weeklyRateKg: number | null;
  kcalGoalOverride: number | null;
  addExerciseKcal: boolean;
  locale: Locale;
  baseCurrency: string;
  onboardedAt: number | null;
  calculatedKcal: number | null;
  goal: NutritionGoal | null;
}

export type ProfileInput = Omit<Profile, "onboardedAt" | "calculatedKcal" | "goal"> & { onboarded: boolean };

export const profileApi = {
  get: () => invoke<Profile | null>("profile_get", { today: toLocalDate() }),
  save: (input: ProfileInput) => invoke<Profile>("profile_save", { input, today: toLocalDate() }),
};

/** The profile (null before onboarding). Re-fetched when the day changes (age-based goal). */
export function useProfile() {
  const day = toLocalDate(useNow());
  return useQuery({
    queryKey: ["profile", day],
    queryFn: profileApi.get,
    enabled: isTauri(),
    placeholderData: (prev) => prev, // keep showing the old day while re-fetching
  });
}

export function useSaveProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: profileApi.save,
    onSuccess: (p) => qc.setQueriesData({ queryKey: ["profile"] }, p),
    // The goal feeds the nutrition summaries too.
    onSettled: () =>
      Promise.all([qc.invalidateQueries({ queryKey: ["profile"] }), qc.invalidateQueries({ queryKey: ["nutrition"] })]),
  });
}

export const activityLevels = () =>
  (["sedentary", "light", "moderate", "active", "very_active"] as ActivityLevel[]).map((value) => ({
    value,
    label: t(`profile.activity.${value}.label`),
    hint: t(`profile.activity.${value}.hint`),
  }));

export const weightGoals = () =>
  (["lose", "maintain", "gain"] as WeightGoal[]).map((value) => ({ value, label: t(`profile.goals.${value}`) }));
