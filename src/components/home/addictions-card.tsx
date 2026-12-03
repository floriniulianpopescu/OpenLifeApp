import { ChevronRight, Trophy } from "lucide-react";
import { ColorDot } from "@/components/tasks/tag-chip";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { useNow } from "@/hooks/use-now";
import { useNavigateTab } from "@/hooks/use-tab-navigation";
import { formatDuration, milestoneLabel, streakProgress, useHabits } from "@/lib/api/addictions";
import { isTauri } from "@/lib/tauri";
import { t } from "@/i18n";

/** Time since last relapse for each tracked habit. */
export function AddictionsCard() {
  const now = useNow().getTime();
  const navigate = useNavigateTab();
  const { data: habits } = useHabits();
  const open = () => navigate("health", "addictions");

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("addictions.title")}</CardTitle>
        <CardDescription>{t("addictions.sinceLastRelapse")}</CardDescription>
        <CardAction>
          <Button variant="ghost" size="icon-sm" aria-label={t("home.openAddictions")} onClick={open}>
            <ChevronRight />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!isTauri() && <p className="text-sm text-muted-foreground">{t("common.needsTauri")}</p>}
        {isTauri() && habits?.length === 0 && (
          <Button variant="outline" className="w-full" onClick={open}>
            {t("addictions.track")}
          </Button>
        )}
        {habits?.map((h) => {
          const p = streakProgress(h.streakStartAt, now);
          const record = h.relapseCount > 0 && p.ms >= h.bestStreakMs;
          return (
            <button key={h.id} type="button" className="flex flex-col gap-1.5 text-left" onClick={open}>
              <span className="flex items-baseline justify-between gap-2">
                <span className="flex items-center gap-2 text-sm font-medium">
                  <ColorDot color={h.color} /> {h.name}
                </span>
                <span className="font-heading text-lg font-semibold tabular-nums">{formatDuration(p.ms)}</span>
              </span>
              <Progress value={p.pct} aria-label={t("addictions.progressTo", { name: h.name, milestone: milestoneLabel(p.next) })} />
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                {record ? (
                  <>
                    <Trophy className="size-3.5 text-primary" /> {t("addictions.newBest")}
                  </>
                ) : (
                  <>{t("addictions.next", { milestone: milestoneLabel(p.next) })}</>
                )}
              </span>
            </button>
          );
        })}
      </CardContent>
    </Card>
  );
}
