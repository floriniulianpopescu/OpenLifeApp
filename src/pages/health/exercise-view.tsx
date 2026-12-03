import { useState } from "react";
import { Dumbbell, Plus } from "lucide-react";
import { ExerciseFormDialog } from "@/components/nutrition/exercise-form-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { fmtKcal, useNutritionDay, type ExerciseSession } from "@/lib/api/nutrition";
import { t } from "@/i18n";

export function ExerciseView({ date }: { date: string }) {
  const day = useNutritionDay(date);
  const [editing, setEditing] = useState<{ session: ExerciseSession | null } | null>(null);

  if (!day.data) return null;
  const sessions = day.data.exercises;
  const minutes = sessions.reduce((s, e) => s + e.durationMin, 0);

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>{t("exercise.title")}</CardTitle>
          <CardDescription>
            {sessions.length === 0
              ? t("exercise.nothingLogged")
              : t(day.data.addExerciseKcal ? "exercise.summaryAdded" : "exercise.summary", {
                  minutes,
                  kcal: fmtKcal(day.data.burnedKcal),
                })}
          </CardDescription>
          <CardAction>
            <Button size="sm" onClick={() => setEditing({ session: null })}>
              <Plus /> {t("exercise.log")}
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          {sessions.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-6 text-sm text-muted-foreground">
              <Dumbbell className="size-8" />
              {t("exercise.anySessionCounts")}
            </div>
          ) : (
            <ul className="divide-y">
              {sessions.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    className="flex min-h-12 w-full items-center gap-2 py-1.5 text-left"
                    onClick={() => setEditing({ session: s })}
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm">{s.name}</span>
                      {s.note && <span className="truncate text-xs text-muted-foreground">{s.note}</span>}
                    </span>
                    <span className="shrink-0 text-right text-xs text-muted-foreground">
                      {t("common.minutes", { count: s.durationMin })}
                      {s.kcalBurned != null && <span className="block">{fmtKcal(s.kcalBurned)} kcal</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <ExerciseFormDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        date={date}
        session={editing?.session ?? null}
      />
    </div>
  );
}
