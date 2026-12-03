import { useState } from "react";
import { Plus, RotateCcw, ShieldCheck } from "lucide-react";
import { HabitDetailDialog } from "@/components/addictions/habit-detail-dialog";
import { HabitFormDialog, RelapseDialog } from "@/components/addictions/habit-dialogs";
import { PhoneSection } from "@/components/addictions/phone-section";
import { ColorDot } from "@/components/tasks/tag-chip";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { useNow } from "@/hooks/use-now";
import { formatDuration, milestoneLabel, streakProgress, useHabits, type Habit } from "@/lib/api/addictions";
import { t } from "@/i18n";

type Dialog = { type: "form"; habit: Habit | null } | { type: "relapse"; habit: Habit } | { type: "detail"; habitId: string } | null;

export function AddictionsView() {
  const habits = useHabits();
  const now = useNow().getTime();
  const [dialog, setDialog] = useState<Dialog>(null);
  const list = habits.data ?? [];
  const detail = dialog?.type === "detail" ? (list.find((h) => h.id === dialog.habitId) ?? null) : null;

  return (
    <div className="flex flex-col gap-4">
      {list.length === 0 && !habits.isPending && (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-6 text-center">
            <ShieldCheck className="size-10 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">{t("addictions.emptyHint")}</p>
          </CardContent>
        </Card>
      )}

      {list.map((h) => {
        const p = streakProgress(h.streakStartAt, now);
        const best = Math.max(h.bestStreakMs, p.ms);
        return (
          <Card key={h.id} size="sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ColorDot color={h.color} /> {h.name}
              </CardTitle>
              <CardDescription>
                {p.ms >= h.bestStreakMs && h.relapseCount > 0 ? `${t("addictions.personalBest")} ` : ""}
                {t("addictions.best", { duration: formatDuration(best) })}
              </CardDescription>
              <CardAction>
                <Button variant="outline" size="sm" onClick={() => setDialog({ type: "relapse", habit: h })}>
                  <RotateCcw /> {t("addictions.relapsed")}
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent>
              <button type="button" className="flex w-full flex-col gap-2 text-left" onClick={() => setDialog({ type: "detail", habitId: h.id })}>
                <span className="font-heading text-3xl font-semibold tabular-nums">{formatDuration(p.ms)}</span>
                <Progress value={p.pct} aria-label={t("addictions.progressToNext", { milestone: milestoneLabel(p.next) })} />
                <span className="text-xs text-muted-foreground">
                  {t("addictions.nextToGo", { milestone: milestoneLabel(p.next), duration: formatDuration(h.streakStartAt + p.next * 86_400_000 - now) })}
                </span>
              </button>
            </CardContent>
          </Card>
        );
      })}

      <Button variant="outline" onClick={() => setDialog({ type: "form", habit: null })}>
        <Plus /> {t("addictions.track")}
      </Button>

      <PhoneSection />

      <HabitFormDialog
        open={dialog?.type === "form"}
        onOpenChange={(o) => !o && setDialog(null)}
        habit={dialog?.type === "form" ? dialog.habit : null}
      />
      <RelapseDialog
        open={dialog?.type === "relapse"}
        onOpenChange={(o) => !o && setDialog(null)}
        habit={dialog?.type === "relapse" ? dialog.habit : null}
      />
      <HabitDetailDialog
        open={dialog?.type === "detail"}
        onOpenChange={(o) => !o && setDialog(null)}
        habit={detail}
        onEdit={() => detail && setDialog({ type: "form", habit: detail })}
      />
    </div>
  );
}
