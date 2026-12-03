import { ChevronRight, Dumbbell, Flame, Utensils } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { useNow } from "@/hooks/use-now";
import { useNavigateTab } from "@/hooks/use-tab-navigation";
import { fmtKcal, useNutritionDay } from "@/lib/api/nutrition";
import { toLocalDate } from "@/lib/date";
import { isTauri } from "@/lib/tauri";
import { t } from "@/i18n";

/** Today's calories (eaten / burned / remaining) and whether exercise is done. */
export function NutritionCard() {
  const navigate = useNavigateTab();
  const { data: day } = useNutritionDay(toLocalDate(useNow()));

  const header = (
    <CardHeader>
      <CardTitle>{t("nutrition.calories")}</CardTitle>
      {day?.goal && <CardDescription>{t("nutrition.goalKcal", { kcal: fmtKcal(day.goal.kcal) })}</CardDescription>}
      <CardAction>
        <Button variant="ghost" size="icon-sm" aria-label={t("home.openNutrition")} onClick={() => navigate("health", "nutrition")}>
          <ChevronRight />
        </Button>
      </CardAction>
    </CardHeader>
  );

  if (!isTauri() || !day) {
    return (
      <Card>
        {header}
        <CardContent className="text-sm text-muted-foreground">
          {isTauri() ? t("common.loading") : t("common.needsTauri")}
        </CardContent>
      </Card>
    );
  }

  const remaining = day.remainingKcal;
  const exercises = day.exercises;
  const minutes = exercises.reduce((s, e) => s + e.durationMin, 0);

  return (
    <Card>
      {header}
      <CardContent className="flex flex-col gap-4">
        <div className="grid grid-cols-3 text-center">
          <Stat icon={Utensils} label={t("nutrition.eaten")} value={fmtKcal(day.eaten.kcal)} />
          <Stat icon={Flame} label={t("nutrition.burned")} value={fmtKcal(day.burnedKcal)} />
          <Stat
            label={remaining !== null && remaining < 0 ? t("nutrition.over") : t("nutrition.remaining")}
            value={remaining === null ? "—" : fmtKcal(Math.abs(remaining))}
            sub={remaining === null ? t("nutrition.noGoal") : "kcal"}
            highlight
          />
        </div>
        {day.budgetKcal !== null && (
          <Progress value={Math.min(100, (day.eaten.kcal / day.budgetKcal) * 100)} aria-label={t("nutrition.eatenOfBudget")} />
        )}
        <Separator />
        <button
          type="button"
          className="flex items-center gap-3 text-left"
          onClick={() => navigate("health", "exercise")}
        >
          <Dumbbell className="size-5 text-muted-foreground" />
          {exercises.length > 0 ? (
            <>
              <span className="flex-1 truncate text-sm">{exercises.map((e) => e.name).join(", ")}</span>
              <Badge variant="secondary">{t("common.minutes", { count: minutes })}</Badge>
            </>
          ) : (
            <span className="flex-1 text-sm text-muted-foreground">{t("home.noExerciseToday")}</span>
          )}
        </button>
      </CardContent>
    </Card>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
  sub = "kcal",
  highlight,
}: {
  icon?: typeof Flame;
  label: string;
  value: string;
  sub?: string;
  highlight?: boolean;
}) {
  return (
    <div className="flex flex-col items-center gap-0.5">
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        {Icon && <Icon className="size-3.5" />}
        {label}
      </span>
      <span className={highlight ? "font-heading text-2xl font-semibold text-primary" : "font-heading text-2xl font-semibold"}>
        {value}
      </span>
      <span className="text-xs text-muted-foreground">{sub}</span>
    </div>
  );
}
