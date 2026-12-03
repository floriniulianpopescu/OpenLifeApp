import { useState } from "react";
import { BookOpen, Plus } from "lucide-react";
import { DaySummaryCard } from "@/components/nutrition/day-summary-card";
import { FoodLibraryDialog } from "@/components/nutrition/food-library-dialog";
import { LogFoodDialog } from "@/components/nutrition/log-food-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { fmtKcal, formatAmount, meals, useNutritionDay, type LogEntry, type Meal } from "@/lib/api/nutrition";
import { t } from "@/i18n";

export function NutritionView({ date }: { date: string }) {
  const day = useNutritionDay(date);
  const [logging, setLogging] = useState<{ meal: Meal; entry: LogEntry | null } | null>(null);
  const [library, setLibrary] = useState(false);

  if (!day.data) return null;
  const entries = day.data.entries;

  return (
    <div className="flex flex-col gap-4">
      <DaySummaryCard day={day.data} />

      {meals().map(({ value, label }) => {
        const items = entries.filter((e) => e.meal === value);
        const kcal = items.reduce((s, e) => s + e.kcal, 0);
        return (
          <Card key={value} size="sm">
            <CardHeader>
              <CardTitle>{label}</CardTitle>
              {items.length > 0 && <CardDescription>{fmtKcal(kcal)} kcal</CardDescription>}
              <CardAction>
                <Button variant="ghost" size="icon-sm" aria-label={t("nutrition.addTo", { meal: label })} onClick={() => setLogging({ meal: value, entry: null })}>
                  <Plus />
                </Button>
              </CardAction>
            </CardHeader>
            {items.length > 0 && (
              <CardContent>
                <ul className="divide-y">
                  {items.map((e) => (
                    <li key={e.id}>
                      <button
                        type="button"
                        className="flex min-h-11 w-full items-center gap-2 py-1.5 text-left"
                        onClick={() => setLogging({ meal: e.meal, entry: e })}
                      >
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-sm">{e.foodName}</span>
                          <span className="truncate text-xs text-muted-foreground">
                            {formatAmount(e.qty, e.baseUnit, e.portionName && e.portionQty ? { name: e.portionName, qty: e.portionQty } : null)}
                          </span>
                        </span>
                        <span className="shrink-0 text-sm tabular-nums">{fmtKcal(e.kcal)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </CardContent>
            )}
          </Card>
        );
      })}

      <Button variant="outline" onClick={() => setLibrary(true)}>
        <BookOpen /> {t("nutrition.myFoods")}
      </Button>

      <LogFoodDialog
        open={logging !== null}
        onOpenChange={(o) => !o && setLogging(null)}
        date={date}
        meal={logging?.meal ?? "snack"}
        entry={logging?.entry}
      />
      <FoodLibraryDialog open={library} onOpenChange={setLibrary} />
    </div>
  );
}
