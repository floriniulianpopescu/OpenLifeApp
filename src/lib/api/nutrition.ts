import { invoke } from "@tauri-apps/api/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NutritionGoal } from "@/lib/api/profile";
import { isTauri } from "@/lib/tauri";
import { locale, t } from "@/i18n";

/* Mirrors src-tauri/src/nutrition.rs */

export type BaseUnit = "g" | "ml" | "pcs";
export type Meal = "breakfast" | "lunch" | "dinner" | "snack";

export const MEAL_VALUES: Meal[] = ["breakfast", "lunch", "dinner", "snack"];
export const meals = () => MEAL_VALUES.map((value) => ({ value, label: t(`nutrition.meals.${value}`) }));

export interface Portion {
  id: string | null;
  name: string;
  qty: number; // in base units
}

export interface FoodInput {
  name: string;
  brand: string | null;
  baseUnit: BaseUnit;
  perQty: number;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number | null;
  sugarG: number | null;
  saltG: number | null;
  isFavorite: boolean;
  notes: string | null;
  portions: Portion[];
}

export interface Food extends FoodInput {
  id: string;
  lastUsedAt: number | null;
}

export interface Totals {
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
}

export interface LogEntry {
  id: string;
  foodId: string;
  foodName: string;
  brand: string | null;
  baseUnit: BaseUnit;
  meal: Meal;
  qty: number;
  portionId: string | null;
  portionName: string | null;
  portionQty: number | null;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  eatenAt: number;
}

export interface ExerciseInput {
  name: string;
  doneOn: string;
  durationMin: number;
  kcalBurned: number | null;
  note: string | null;
}

export interface ExerciseSession extends ExerciseInput {
  id: string;
  startedAt: number;
}

export interface RecentExercise {
  name: string;
  durationMin: number;
  kcalBurned: number | null;
}

export interface DaySummary {
  date: string;
  goal: NutritionGoal | null;
  addExerciseKcal: boolean;
  eaten: Totals;
  burnedKcal: number;
  budgetKcal: number | null;
  remainingKcal: number | null;
  entries: LogEntry[];
  exercises: ExerciseSession[];
}

export const nutritionApi = {
  foods: (query?: string) => invoke<Food[]>("foods_list", { query: query || null }),
  saveFood: (id: string | null, input: FoodInput) => invoke<Food>("food_save", { id, input }),
  deleteFood: (id: string) => invoke<void>("food_delete", { id }),
  day: (date: string) => invoke<DaySummary>("nutrition_day", { date }),
  addLog: (input: {
    foodId: string;
    qty: number;
    portionId: string | null;
    meal: Meal;
    eatenOn: string;
    /** Deduct from the pantry, starting with this stock item. */
    takeFromItemId?: string | null;
  }) =>
    invoke<string>("food_log_add", { input }),
  updateLog: (id: string, qty: number, portionId: string | null, meal: Meal) =>
    invoke<void>("food_log_update", { id, qty, portionId, meal }),
  deleteLog: (id: string) => invoke<void>("food_log_delete", { id }),
  saveExercise: (id: string | null, input: ExerciseInput) => invoke<void>("exercise_save", { id, input }),
  deleteExercise: (id: string) => invoke<void>("exercise_delete", { id }),
  recentExercises: () => invoke<RecentExercise[]>("exercise_recent"),
};

/* ---------- hooks ---------- */

export function useNutritionDay(date: string) {
  return useQuery({
    queryKey: ["nutrition", "day", date],
    queryFn: () => nutritionApi.day(date),
    enabled: isTauri(),
    placeholderData: (prev) => prev,
  });
}

export function useFoods(query = "") {
  return useQuery({
    queryKey: ["nutrition", "foods", query],
    queryFn: () => nutritionApi.foods(query),
    enabled: isTauri(),
    placeholderData: (prev) => prev,
  });
}

export function useRecentExercises() {
  return useQuery({ queryKey: ["nutrition", "exercise-recent"], queryFn: nutritionApi.recentExercises, enabled: isTauri() });
}

/** Any nutrition/exercise write refreshes every nutrition view (Health tab + Home card). */
export function useNutritionMutation<A, R>(fn: (args: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    // Logging/removing food can change pantry stock too.
    onSettled: () =>
      Promise.all([qc.invalidateQueries({ queryKey: ["nutrition"] }), qc.invalidateQueries({ queryKey: ["storage"] })]),
  });
}

/* ---------- formatting ---------- */

/** "g", "ml", "pc" / "buc". */
export const unitLabel = (u: BaseUnit) => (u === "pcs" ? t("units.pc") : u);

/** Whole numbers stay whole, otherwise one decimal. */
export const fmtNum = (n: number) => (Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1));
export const fmtKcal = (n: number) => (Math.round(n) || 0).toLocaleString(locale()); // `|| 0` avoids "-0"

/** "2 × slice (80 g)" or "150 g". */
export function formatAmount(qty: number, unit: BaseUnit, portion?: { name: string; qty: number } | null): string {
  const base = `${fmtNum(qty)} ${unitLabel(unit)}`;
  if (!portion) return base;
  return `${fmtNum(qty / portion.qty)} × ${portion.name} (${base})`;
}

/** Nutrients for `qty` base units of `food`. */
export function scaleFood(food: Pick<Food, "perQty" | "kcal" | "proteinG" | "carbsG" | "fatG">, qty: number): Totals {
  const f = qty / food.perQty;
  return { kcal: food.kcal * f, proteinG: food.proteinG * f, carbsG: food.carbsG * f, fatG: food.fatG * f };
}
