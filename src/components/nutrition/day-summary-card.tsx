import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { fmtKcal, fmtNum, type DaySummary } from "@/lib/api/nutrition";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";

/** Remaining calories + eaten/burned, and macro progress against the goal. */
export function DaySummaryCard({ day }: { day: DaySummary }) {
  const { goal, eaten, burnedKcal, budgetKcal, remainingKcal } = day;
  const over = remainingKcal !== null && remainingKcal < 0;

  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <div className="grid grid-cols-3 items-end text-center">
          <Stat label={t("nutrition.eaten")} value={fmtKcal(eaten.kcal)} />
          <div className="flex flex-col items-center">
            <span className="text-xs text-muted-foreground">{over ? t("nutrition.over") : t("nutrition.remaining")}</span>
            <span className={cn("font-heading text-3xl font-semibold", over ? "text-destructive" : "text-primary")}>
              {remainingKcal === null ? "—" : fmtKcal(Math.abs(remainingKcal))}
            </span>
            <span className="text-xs text-muted-foreground">
              {budgetKcal === null ? t("nutrition.setGoal") : t("nutrition.ofKcal", { kcal: fmtKcal(budgetKcal) })}
            </span>
          </div>
          <Stat label={t("nutrition.burned")} value={fmtKcal(burnedKcal)} />
        </div>
        {budgetKcal !== null && (
          <Progress value={Math.min(100, (eaten.kcal / budgetKcal) * 100)} aria-label={t("nutrition.eatenOfBudget")} />
        )}
        <div className="grid grid-cols-3 gap-3">
          <Macro label={t("nutrition.protein")} value={eaten.proteinG} goal={goal?.proteinG} />
          <Macro label={t("nutrition.carbs")} value={eaten.carbsG} goal={goal?.carbsG} />
          <Macro label={t("nutrition.fat")} value={eaten.fatG} goal={goal?.fatG} />
        </div>
      </CardContent>
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col items-center">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="font-heading text-xl font-semibold">{value}</span>
      <span className="text-xs text-muted-foreground">kcal</span>
    </div>
  );
}

function Macro({ label, value, goal }: { label: string; value: number; goal?: number }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between text-xs">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground tabular-nums">
          {fmtNum(value)}
          {goal ? `/${goal}` : ""} g
        </span>
      </div>
      {goal ? <Progress value={Math.min(100, (value / goal) * 100)} aria-label={t("nutrition.ofGoal", { label })} /> : null}
    </div>
  );
}
