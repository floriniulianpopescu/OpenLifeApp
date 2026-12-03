import { useMemo, useState } from "react";
import { enGB, ro } from "react-day-picker/locale";
import { Check, Clock, Pencil, Repeat, X } from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { DayTimeline } from "@/components/tasks/day-timeline";
import { PriorityFlag } from "@/components/tasks/task-row";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { t } from "@/i18n";
import { errorText } from "@/i18n/errors";
import { tasksApi, timeLabel, useTaskMutation, useTasksCalendar, type CalendarItem } from "@/lib/api/tasks";
import { formatDay, parseLocalDate, toLocalDate } from "@/lib/date";
import { cn } from "@/lib/utils";

/** Month view of tasks: dots on days with tasks, the selected day's tasks listed below. */
export function TasksCalendar({ today, onOpen }: { today: string; onOpen: (taskId: string) => void }) {
  const { i18n } = useTranslation();
  const [month, setMonth] = useState(() => parseLocalDate(today));
  const [selected, setSelected] = useState(() => parseLocalDate(today));

  // Whole visible grid (Monday-first weeks), so greyed-out days of the neighbouring months get dots too.
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
  const from = toLocalDate(new Date(first.getFullYear(), first.getMonth(), first.getDate() - ((first.getDay() + 6) % 7)));
  const to = toLocalDate(new Date(last.getFullYear(), last.getMonth(), last.getDate() + ((7 - last.getDay()) % 7)));
  const { data = [] } = useTasksCalendar(from, to);

  const byDay = useMemo(() => {
    const m = new Map<string, CalendarItem[]>();
    for (const item of data) m.set(item.date, [...(m.get(item.date) ?? []), item]);
    return m;
  }, [data]);

  const datesWith = (pred: (items: CalendarItem[]) => boolean) =>
    [...byDay.entries()].filter(([, items]) => pred(items)).map(([d]) => parseLocalDate(d));
  const selectedKey = toLocalDate(selected);

  const setOccurrence = useTaskMutation(({ id, status }: { id: string; status: "pending" | "done" }) =>
    tasksApi.setOccurrenceStatus(id, status),
  );
  const setCompleted = useTaskMutation(({ id, completed }: { id: string; completed: boolean }) =>
    tasksApi.setCompleted(id, completed),
  );

  /** Repeating tasks can be ticked once their day exists (today or earlier); one-offs always. */
  const canToggle = (i: CalendarItem) => i.kind === "one_off" || !!i.occurrenceId;

  function toggle(i: CalendarItem) {
    const done = i.status !== "done";
    const onError = (e: unknown) => toast.error(errorText(e));
    const undo = () =>
      i.kind === "one_off"
        ? setCompleted.mutate({ id: i.taskId, completed: !done }, { onError })
        : setOccurrence.mutate({ id: i.occurrenceId!, status: done ? "pending" : "done" }, { onError });
    const onSuccess = () =>
      done && toast.success(t("common.doneToast", { title: i.title }), { action: { label: t("common.undo"), onClick: undo } });
    if (i.kind === "one_off") setCompleted.mutate({ id: i.taskId, completed: done }, { onSuccess, onError });
    else setOccurrence.mutate({ id: i.occurrenceId!, status: done ? "done" : "pending" }, { onSuccess, onError });
  }
  const items = byDay.get(selectedKey) ?? [];

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardContent className="flex justify-center">
          <Calendar
            mode="single"
            required
            selected={selected}
            onSelect={(day) => {
              setSelected(day);
              // Tapping a greyed-out day of the previous/next month jumps to that month (and loads its tasks).
              if (day.getMonth() !== month.getMonth() || day.getFullYear() !== month.getFullYear()) {
                setMonth(new Date(day.getFullYear(), day.getMonth(), 1));
              }
            }}
            month={month}
            onMonthChange={(m) => {
              setMonth(m);
              // Keep the selected day inside the shown month: today if it's there, else the 1st.
              const t0 = parseLocalDate(today);
              const sameMonth = t0.getFullYear() === m.getFullYear() && t0.getMonth() === m.getMonth();
              setSelected(sameMonth ? t0 : new Date(m.getFullYear(), m.getMonth(), 1));
            }}
            weekStartsOn={1}
            locale={i18n.language === "ro" ? ro : enGB}
            className="w-full [--cell-size:--spacing(11)]"
            classNames={{ month: "flex w-full flex-col gap-4", weekdays: "flex", week: "mt-1 flex w-full" }}
            modifiers={{
              hasTasks: datesWith(() => true),
              hasMissed: datesWith((l) => l.some((i) => i.status === "missed" || (i.status === "pending" && i.date < today))),
            }}
            modifiersClassNames={{
              hasTasks:
                "relative after:absolute after:bottom-1 after:left-1/2 after:size-1.5 after:-translate-x-1/2 after:rounded-full after:bg-primary",
              hasMissed: "after:bg-destructive",
            }}
          />
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader>
          <CardTitle className="capitalize">{formatDay(selectedKey, today)}</CardTitle>
          <CardDescription>
            {items.length === 0 ? t("tasks.calendar.empty") : t("tasks.calendar.count", { count: items.length })}
          </CardDescription>
        </CardHeader>
        {items.length > 0 && (
          <CardContent>
            <ul className="divide-y">
              {items.map((i) => (
                <li key={`${i.taskId}-${i.date}`} className="flex items-center gap-1">
                  <button
                    type="button"
                    className="flex min-h-12 min-w-0 flex-1 items-center gap-2 py-1.5 text-left disabled:cursor-default"
                    disabled={!canToggle(i)}
                    onClick={() => toggle(i)}
                  >
                    <Checkbox
                      checked={i.status === "done"}
                      disabled={!canToggle(i)}
                      tabIndex={-1}
                      aria-hidden
                      className="pointer-events-none"
                    />
                    <PriorityFlag priority={i.priority} />
                    {i.kind === "recurring" && <Repeat className="size-3.5 shrink-0 text-muted-foreground" />}
                    <span className={cn("min-w-0 flex-1 truncate text-sm", i.status === "done" && "text-muted-foreground line-through")}>
                      {i.title}
                    </span>
                    {i.dueTime && (
                      <Badge variant="outline">
                        <Clock /> {timeLabel(i.dueTime, i.endTime)}
                      </Badge>
                    )}
                    <StatusBadge item={i} today={today} />
                  </button>
                  <Button variant="ghost" size="icon-sm" aria-label={t("tasks.editTask")} onClick={() => onOpen(i.taskId)}>
                    <Pencil />
                  </Button>
                </li>
              ))}
            </ul>
          </CardContent>
        )}
      </Card>

      <DayTimeline date={selectedKey} today={today} items={items} canToggle={canToggle} onToggle={toggle} />
    </div>
  );
}

function StatusBadge({ item, today }: { item: CalendarItem; today: string }) {
  if (item.status === "done")
    return (
      <Badge variant="secondary">
        <Check /> {t("tasks.calendar.done")}
      </Badge>
    );
  if (item.status === "missed" || (item.status === "pending" && item.date < today))
    return (
      <Badge variant="destructive">
        <X /> {t("tasks.calendar.missed")}
      </Badge>
    );
  if (item.status === "skipped") return <Badge variant="outline">{t("tasks.calendar.skipped")}</Badge>;
  return null;
}
