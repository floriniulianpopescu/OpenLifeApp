import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Bell, CalendarDays, Clock, EllipsisVertical, ListChecks, Pencil, Plus, SkipForward, Tags, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Page } from "@/components/page";
import { Placeholder } from "@/components/placeholder";
import { fractionalOrder, SortableList } from "@/components/sortable-list";
import { ManageTagsDialog } from "@/components/tasks/manage-tags-dialog";
import { TagChip } from "@/components/tasks/tag-chip";
import { TasksCalendar } from "@/components/tasks/tasks-calendar";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useSubView } from "@/hooks/use-tab-navigation";
import { reminderShort, TaskFormDialog } from "@/components/tasks/task-form-dialog";
import { PriorityFlag, TaskRow } from "@/components/tasks/task-row";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useTags, type Tag } from "@/lib/api/tags";
import {
  tasksApi,
  timeLabel,
  useTaskList,
  useTaskMutation,
  useTasksOverview,
  type Occurrence,
  type Task,
  type TaskKind,
} from "@/lib/api/tasks";
import { formatDay, toLocalDate } from "@/lib/date";
import { describeRepeat } from "@/lib/rrule";
import { isTauri } from "@/lib/tauri";
import { t } from "@/i18n";
import { errorText } from "@/i18n/errors";

type TagsById = Map<string, Tag>;

export function TasksPage() {
  const [editing, setEditing] = useState<{ task: Task | null; kind: TaskKind } | null>(null);
  const [deleting, setDeleting] = useState<Task | null>(null);
  const [filter, setFilter] = useState<string | null>(null);
  const [manageTags, setManageTags] = useState(false);
  const [view, setView] = useSubView<"list" | "calendar">("tasks", "list");

  const overview = useTasksOverview();
  const list = useTaskList();
  const { data: tags = [] } = useTags();
  const remove = useTaskMutation(tasksApi.remove);

  if (!isTauri()) {
    return (
      <Page title={t("nav.tasks")}>
        <Placeholder icon={ListChecks} text={t("common.needsTauri")} />
      </Page>
    );
  }

  const tagsById: TagsById = new Map(tags.map((item) => [item.id, item]));
  const byId = new Map((list.data ?? []).map((item) => [item.id, item]));
  const openTask = (id: string) => {
    const task = byId.get(id);
    if (task) setEditing({ task, kind: task.kind });
  };
  // A deleted tag can't stay selected.
  const activeFilter = filter && tagsById.has(filter) ? filter : null;
  const matches = (tagIds: string[]) => !activeFilter || tagIds.includes(activeFilter);

  const today = overview.data?.today ?? "";
  const occurrences = (overview.data?.recurring ?? []).filter((o) => matches(o.tagIds));
  const todos = (overview.data?.oneOffs ?? []).filter((item) => matches(item.tagIds));
  const recurringTasks = (list.data ?? []).filter((item) => item.kind === "recurring" && matches(item.tagIds));

  const addButton = (
    <Button size="icon" aria-label={t("tasks.new")} onClick={() => setEditing({ task: null, kind: "recurring" })}>
      <Plus />
    </Button>
  );

  return (
    <Page title={t("nav.tasks")} actions={addButton}>
      <div className="mx-auto flex max-w-lg flex-col gap-4">
        <Tabs value={view} onValueChange={(v) => setView(v as "list" | "calendar")}>
          <TabsList className="w-full">
            <TabsTrigger value="list">
              <ListChecks /> {t("tasks.views.list")}
            </TabsTrigger>
            <TabsTrigger value="calendar">
              <CalendarDays /> {t("tasks.views.calendar")}
            </TabsTrigger>
          </TabsList>
        </Tabs>
        {view === "calendar" ? (
          <TasksCalendar today={today || toLocalDate()} onOpen={openTask} />
        ) : (
          <>
            {tags.length > 0 && (
              <TagFilter tags={tags} value={activeFilter} onChange={setFilter} onManage={() => setManageTags(true)} />
            )}
            <TodayCard occurrences={occurrences} today={today} tagsById={tagsById} onOpen={openTask} />
            <TodosCard
              todos={todos}
              today={today}
              tagsById={tagsById}
              onOpen={(item) => setEditing({ task: item, kind: "one_off" })}
              onDelete={setDeleting}
              onAdd={() => setEditing({ task: null, kind: "one_off" })}
            />
            <RecurringCard
              tasks={recurringTasks}
              tagsById={tagsById}
              reorderable={!activeFilter}
              onOpen={(item) => setEditing({ task: item, kind: "recurring" })}
              onDelete={setDeleting}
            />
          </>
        )}
      </div>

      <TaskFormDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        task={editing?.task ?? null}
        defaultKind={editing?.kind}
      />
      <ManageTagsDialog open={manageTags} onOpenChange={setManageTags} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={t("common.deleteNamed", { name: deleting?.title })}
        description={deleting?.kind === "recurring" ? t("tasks.deleteRecurringDesc") : undefined}
        confirmLabel={t("common.delete")}
        destructive
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, {
            onSuccess: () => toast.success(t("tasks.deleted")),
            onError: (e) => toast.error(errorText(e)),
          })
        }
      />
    </Page>
  );
}

/* ---------------------------------------------------------------------------------------------- */

function TagFilter({
  tags,
  value,
  onChange,
  onManage,
}: {
  tags: Tag[];
  value: string | null;
  onChange: (id: string | null) => void;
  onManage: () => void;
}) {
  return (
    <div className="-mx-4 flex items-center gap-1.5 overflow-x-auto px-4 pb-1">
      <button type="button" onClick={() => onChange(null)} aria-pressed={value === null}>
        <Badge variant={value === null ? "default" : "outline"} className="h-7 px-3 text-sm">
          {t("common.all")}
        </Badge>
      </button>
      {tags.map((item) => (
        <button key={item.id} type="button" onClick={() => onChange(value === item.id ? null : item.id)} aria-pressed={value === item.id}>
          <TagChip name={item.name} color={item.color} selected={value === item.id} className="h-7 px-3 text-sm" />
        </button>
      ))}
      <Button variant="ghost" size="icon-sm" className="shrink-0" aria-label={t("tags.manage")} onClick={onManage}>
        <Tags />
      </Button>
    </div>
  );
}

function TodayCard({
  occurrences,
  today,
  tagsById,
  onOpen,
}: {
  occurrences: Occurrence[];
  today: string;
  tagsById: TagsById;
  onOpen: (taskId: string) => void;
}) {
  const setStatus = useTaskMutation(({ id, status }: { id: string; status: "pending" | "done" | "skipped" }) =>
    tasksApi.setOccurrenceStatus(id, status),
  );
  const left = occurrences.filter((o) => o.status === "pending").length;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("dates.today")}</CardTitle>
        <CardDescription>
          {occurrences.length === 0 ? t("tasks.noneDue") : t("tasks.left", { left, total: occurrences.length })}
        </CardDescription>
      </CardHeader>
      {occurrences.length > 0 && (
        <CardContent>
          <ul className="divide-y">
            {occurrences.map((o) => (
              <li key={o.id}>
                <TaskRow
                  title={o.title}
                  priority={o.priority}
                  checked={o.status === "done"}
                  onCheckedChange={(done) => setStatus.mutate({ id: o.id, status: done ? "done" : "pending" })}
                  onOpen={() => onOpen(o.taskId)}
                  meta={
                    (o.overdue || o.dueTime || o.tagIds.length > 0) && (
                      <>
                        {o.overdue && (
                          <Badge variant="destructive">
                            {t("tasks.overdueSince", { day: formatDay(o.overdueSince ?? o.occursOn, today).toLowerCase() })}
                          </Badge>
                        )}
                        {o.dueTime && <TimeBadge time={timeLabel(o.dueTime, o.endTime)} />}
                        <TagChips ids={o.tagIds} tagsById={tagsById} />
                      </>
                    )
                  }
                  actions={
                    o.status === "pending" && (
                      <RowMenu>
                        <DropdownMenuItem onClick={() => setStatus.mutate({ id: o.id, status: "skipped" })}>
                          <SkipForward /> {t("tasks.skipThisTime")}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => onOpen(o.taskId)}>
                          <Pencil /> {t("tasks.editTask")}
                        </DropdownMenuItem>
                      </RowMenu>
                    )
                  }
                />
              </li>
            ))}
          </ul>
        </CardContent>
      )}
    </Card>
  );
}

function TodosCard({
  todos,
  today,
  tagsById,
  onOpen,
  onDelete,
  onAdd,
}: {
  todos: Task[];
  today: string;
  tagsById: TagsById;
  onOpen: (item: Task) => void;
  onDelete: (item: Task) => void;
  onAdd: () => void;
}) {
  const setCompleted = useTaskMutation(({ id, completed }: { id: string; completed: boolean }) =>
    tasksApi.setCompleted(id, completed),
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("tasks.todos")}</CardTitle>
        <CardDescription>{t("tasks.oneOffTasks")}</CardDescription>
      </CardHeader>
      <CardContent>
        {todos.length === 0 ? (
          <Button variant="outline" className="w-full" onClick={onAdd}>
            <Plus /> {t("tasks.addTodo")}
          </Button>
        ) : (
          <ul className="divide-y">
            {todos.map((item) => {
              const overdue = !item.completedAt && !!item.dueOn && item.dueOn < today;
              return (
                <li key={item.id}>
                  <TaskRow
                    title={item.title}
                    priority={item.priority}
                    checked={!!item.completedAt}
                    onCheckedChange={(completed) => setCompleted.mutate({ id: item.id, completed })}
                    onOpen={() => onOpen(item)}
                    meta={
                      (item.dueOn || item.dueTime || item.tagIds.length > 0) && (
                        <>
                          {item.dueOn && (
                            <Badge variant={overdue ? "destructive" : "outline"}>
                              {overdue ? t("tasks.overduePrefix") : ""}
                              {formatDay(item.dueOn, today)}
                            </Badge>
                          )}
                          {item.dueTime && <TimeBadge time={timeLabel(item.dueTime, item.endTime)} />}
                          {item.reminderOffsets.length > 0 && <ReminderBadge offset={item.reminderOffsets[0]} />}
                          <TagChips ids={item.tagIds} tagsById={tagsById} />
                        </>
                      )
                    }
                    actions={
                      <RowMenu>
                        <DropdownMenuItem onClick={() => onOpen(item)}>
                          <Pencil /> {t("common.edit")}
                        </DropdownMenuItem>
                        <DropdownMenuItem variant="destructive" onClick={() => onDelete(item)}>
                          <Trash2 /> {t("common.delete")}
                        </DropdownMenuItem>
                      </RowMenu>
                    }
                  />
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function RecurringCard({
  tasks,
  tagsById,
  reorderable,
  onOpen,
  onDelete,
}: {
  tasks: Task[];
  tagsById: TagsById;
  reorderable: boolean;
  onOpen: (item: Task) => void;
  onDelete: (item: Task) => void;
}) {
  const qc = useQueryClient();
  const move = useTaskMutation(({ id, sortOrder }: { id: string; sortOrder: number }) => tasksApi.move(id, sortOrder));

  function handleReorder(from: number, to: number) {
    const task = tasks[from];
    const sortOrder = fractionalOrder(tasks, from, to);
    // Optimistic: reorder immediately; the mutation refetches afterwards.
    qc.setQueryData<Task[]>(["tasks", "list"], (old) =>
      old
        ?.map((item) => (item.id === task.id ? { ...item, sortOrder } : item))
        .sort((a, b) => (a.kind === b.kind ? a.sortOrder - b.sortOrder : a.kind === "recurring" ? -1 : 1)),
    );
    move.mutate({ id: task.id, sortOrder }, { onError: (e) => toast.error(errorText(e)) });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("tasks.recurringTasks")}</CardTitle>
        <CardDescription>
          {reorderable ? t("tasks.dragHint") : t("tasks.clearFilterToReorder")}
        </CardDescription>
      </CardHeader>
      {tasks.length > 0 && (
        <CardContent>
          <SortableList
            items={tasks}
            disabled={!reorderable}
            onReorder={handleReorder}
            renderItem={(item) => (
              <>
                <button type="button" className="flex min-w-0 flex-1 flex-col items-start gap-1 text-left" onClick={() => onOpen(item)}>
                  <span className="flex w-full items-center gap-1.5 text-sm">
                    <PriorityFlag priority={item.priority} />
                    <span className="truncate">{item.title}</span>
                  </span>
                  <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    {describeRepeat(item.rrule)}
                    {item.dueTime && ` · ${timeLabel(item.dueTime, item.endTime)}`}
                    {item.reminderOffsets.length > 0 && <Bell className="size-3" aria-label={t("tasks.hasReminder")} />}
                    <TagChips ids={item.tagIds} tagsById={tagsById} />
                  </span>
                </button>
                <RowMenu>
                  <DropdownMenuItem onClick={() => onOpen(item)}>
                    <Pencil /> {t("common.edit")}
                  </DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" onClick={() => onDelete(item)}>
                    <Trash2 /> {t("common.delete")}
                  </DropdownMenuItem>
                </RowMenu>
              </>
            )}
          />
        </CardContent>
      )}
    </Card>
  );
}

/* ---------------------------------------------------------------------------------------------- */

function RowMenu({ children }: { children: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={t("common.moreActions")} />}>
        <EllipsisVertical />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}

function TimeBadge({ time }: { time: string }) {
  return (
    <Badge variant="outline">
      <Clock /> {time}
    </Badge>
  );
}

function ReminderBadge({ offset }: { offset: number }) {
  const label = reminderShort(offset);
  return (
    <Badge variant="outline" aria-label={t("tasks.reminderLabel", { label })}>
      <Bell /> {label}
    </Badge>
  );
}

function TagChips({ ids, tagsById }: { ids: string[]; tagsById: TagsById }) {
  return ids.map((id) => {
    const tag = tagsById.get(id);
    return tag ? <TagChip key={id} name={tag.name} color={tag.color} /> : null;
  });
}
