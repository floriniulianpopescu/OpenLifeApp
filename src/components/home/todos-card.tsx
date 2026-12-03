import { CircleCheckBig } from "lucide-react";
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

/** First 3 open one-off tasks: overdue and earliest deadlines first, then those without a date. */
export function TodosCard() {
  const navigate = useNavigateTab();
  const { data, isLoading, error } = useTasksOverview();
  const setCompleted = useTaskMutation(({ id, completed }: { id: string; completed: boolean }) =>
    tasksApi.setCompleted(id, completed),
  );

  const today = data?.today ?? "";
  const open = (data?.oneOffs ?? []).filter((task) => !task.completedAt);
  const overdue = open.filter((task) => task.dueOn && task.dueOn < today).length;
  const shown = open.slice(0, VISIBLE);

  function complete(id: string, title: string) {
    setCompleted.mutate(
      { id, completed: true },
      {
        onSuccess: () =>
          toast.success(t("common.doneToast", { title }), {
            action: { label: t("common.undo"), onClick: () => setCompleted.mutate({ id, completed: false }) },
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
  } else if (shown.length === 0) {
    body = (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <CircleCheckBig className="size-4" /> {t("home.todos.none")}
      </div>
    );
  } else {
    body = (
      <>
        <ul className="flex flex-col">
          {shown.map((task) => {
            const isOverdue = !!task.dueOn && task.dueOn < today;
            return (
              <li key={task.id}>
                <TaskRow
                  title={task.title}
                  priority={task.priority}
                  checked={false}
                  onCheckedChange={() => complete(task.id, task.title)}
                  onOpen={() => navigate("tasks")}
                  meta={
                    (task.dueOn || task.dueTime) && (
                      <>
                        {task.dueOn && (
                          <Badge variant={isOverdue ? "destructive" : "outline"}>
                            {isOverdue ? t("tasks.overduePrefix") : ""}
                            {formatDay(task.dueOn, today)}
                          </Badge>
                        )}
                        {task.dueTime && <Badge variant="outline">{timeLabel(task.dueTime, task.endTime)}</Badge>}
                      </>
                    )
                  }
                />
              </li>
            );
          })}
        </ul>
        {open.length > VISIBLE && (
          <p className="pt-1 text-xs text-muted-foreground">{t("common.more", { count: open.length - VISIBLE })}</p>
        )}
      </>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("home.todos.title")}</CardTitle>
        {open.length > 0 && (
          <CardDescription>
            {t("home.todos.open", { count: open.length })}
            {overdue > 0 && ` · ${t("home.todos.overdue", { count: overdue })}`}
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
