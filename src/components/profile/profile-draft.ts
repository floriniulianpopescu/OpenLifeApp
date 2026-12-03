import type { ActivityLevel, Locale, Profile, ProfileInput, Sex, WeightGoal } from "@/lib/api/profile";

/** Form state for profile editing: inputs keep strings, converted on save. */
export interface ProfileDraft {
  firstName: string;
  sex: Sex | "";
  birthDate: string;
  heightCm: string;
  weightKg: string;
  activityLevel: ActivityLevel;
  weightGoal: WeightGoal;
  weeklyRateKg: string;
  kcalGoalOverride: string;
  addExerciseKcal: boolean;
  locale: Locale;
  baseCurrency: string;
}

export function draftFromProfile(p: Profile | null | undefined): ProfileDraft {
  return {
    firstName: p?.firstName ?? "",
    sex: p?.sex ?? "",
    birthDate: p?.birthDate ?? "",
    heightCm: p?.heightCm?.toString() ?? "",
    weightKg: p?.weightKg?.toString() ?? "",
    activityLevel: p?.activityLevel ?? "sedentary",
    weightGoal: p?.weightGoal ?? "maintain",
    weeklyRateKg: (p?.weeklyRateKg ?? 0.5).toString(),
    kcalGoalOverride: p?.kcalGoalOverride?.toString() ?? "",
    addExerciseKcal: p?.addExerciseKcal ?? true,
    locale: p?.locale ?? "en",
    baseCurrency: p?.baseCurrency ?? "RON",
  };
}

const num = (s: string) => {
  const v = Number(s.replace(",", "."));
  return s.trim() === "" || Number.isNaN(v) ? null : v;
};

export function draftToInput(d: ProfileDraft, onboarded: boolean): ProfileInput {
  const override = num(d.kcalGoalOverride);
  return {
    firstName: d.firstName,
    sex: d.sex || null,
    birthDate: d.birthDate || null,
    heightCm: num(d.heightCm),
    weightKg: num(d.weightKg),
    activityLevel: d.activityLevel,
    weightGoal: d.weightGoal,
    weeklyRateKg: d.weightGoal === "maintain" ? null : num(d.weeklyRateKg),
    kcalGoalOverride: override === null ? null : Math.round(override),
    addExerciseKcal: d.addExerciseKcal,
    locale: d.locale,
    baseCurrency: d.baseCurrency,
    onboarded,
  };
}
