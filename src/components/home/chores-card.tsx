import { PartyPopper } from "lucide-react";
import { toast } from "sonner";
import { TaskRow } from "@/components/tasks/task-row";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useNavigateTab } from "@/hooks/use-tab-navigation";
import { tasksApi, timeLabel, useTaskMutation, useTasksOverview } from "@/lib/api/tasks";
import { formatDay } from "@/lib/date";
import { isTauri } from "@/lib/tauri";
import { t } from "@/i18n";
import { errorText } from "@/i18n/errors";

const VISIBLE = 3;

/** First 3 unfinished recurring tasks for today (incl. overdue), in the user's manual order. */
export function ChoresCard() {
  const navigate = useNavigateTab();
  const { data, isLoading, error } = useTasksOverview();
  const setStatus = useTaskMutation(({ id, status }: { id: string; status: "pending" | "done" }) =>
    tasksApi.setOccurrenceStatus(id, status),
  );

  const all = data?.recurring ?? [];
  const remaining = all.filter((o) => o.status === "pending");
  const shown = remaining.slice(0, VISIBLE);

  function complete(id: string, title: string) {
    setStatus.mutate(
      { id, status: "done" },
      {
        onSuccess: () =>
          toast.success(t("common.doneToast", { title }), {
            action: { label: t("common.undo"), onClick: () => setStatus.mutate({ id, status: "pending" }) },
          }),
        onError: (e) => toast.error(errorText(e)),
      },
    );
  }

  let body;
  if (!isTauri()) {
    body = <p className="text-sm text-muted-foreground">{t("common.needsTauri")}</p>;
  } else if (error) {
    body = <p className="text-sm text-destructive">{errorText(error)}</p>;
  } else if (isLoading) {
    body = <p className="text-sm text-muted-foreground">{t("common.loading")}</p>;
  } else if (all.length === 0) {
    body = (
      <Button variant="outline" className="w-full" onClick={() => navigate("tasks")}>
        {t("home.chores.addFirst")}
      </Button>
    );
  } else if (shown.length === 0) {
    body = (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <PartyPopper className="size-4" /> {t("home.chores.allDone")}
      </div>
    );
  } else {
    body = (
      <>
        <ul className="flex flex-col">
          {shown.map((o) => (
            <li key={o.id}>
              <TaskRow
                title={o.title}
                priority={o.priority}
                checked={false}
                onCheckedChange={() => complete(o.id, o.title)}
                onOpen={() => navigate("tasks")}
                meta={
                  (o.overdue || o.dueTime) && (
                    <>
                      {o.overdue && data && (
                        <Badge variant="destructive">
                          {t("tasks.overdueSince", { day: formatDay(o.overdueSince ?? o.occursOn, data.today).toLowerCase() })}
                        </Badge>
                      )}
                      {o.dueTime && <Badge variant="outline">{timeLabel(o.dueTime, o.endTime)}</Badge>}
                    </>
                  )
                }
              />
            </li>
          ))}
        </ul>
        {remaining.length > VISIBLE && (
          <p className="pt-1 text-xs text-muted-foreground">{t("common.more", { count: remaining.length - VISIBLE })}</p>
        )}
      </>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("home.chores.title")}</CardTitle>
        {all.length > 0 && (
          <CardDescription>
            {t("home.chores.left", { left: remaining.length, total: all.length })}
          </CardDescription>
        )}
        <CardAction>
          <Button variant="ghost" size="sm" onClick={() => navigate("tasks")}>
            {t("common.viewAll")}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
}
