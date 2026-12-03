import { useEffect, useState } from "react";
import { isPermissionGranted, requestPermission } from "@tauri-apps/plugin-notification";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/field";
import { RepeatPicker } from "@/components/repeat-picker";
import { nextTagColor, TagChip } from "@/components/tasks/tag-chip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { tagsApi, useTagMutation, useTags } from "@/lib/api/tags";
import { tasksApi, useTaskMutation, type Task, type TaskInput, type TaskKind } from "@/lib/api/tasks";
import { toLocalDate } from "@/lib/date";
import { parseRepeat, toRRule, type Repeat } from "@/lib/rrule";
import { t } from "@/i18n";
import { errorText } from "@/i18n/errors";

export const priorities = () =>
  (["0", "1", "2", "3"] as const).map((value) => ({ value, label: t(`tasks.priorities.${value}`) }));

const REMINDER_MINUTES = ["0", "5", "15", "30", "60", "1440"] as const;
type ReminderMinutes = (typeof REMINDER_MINUTES)[number];

export const reminders = () => [
  { value: "none", label: t("tasks.reminders.none") },
  ...REMINDER_MINUTES.map((value) => ({ value, label: t(`tasks.reminders.${value}`) })),
];

/** Compact reminder label for badges ("On time", "15 min", "1 day"). */
export function reminderShort(offset: number): string {
  const key = String(offset);
  return (REMINDER_MINUTES as readonly string[]).includes(key)
    ? t(`tasks.remindersShort.${key as ReminderMinutes}`)
    : t("tasks.minutesBefore", { count: offset });
}

interface FormState {
  kind: TaskKind;
  title: string;
  notes: string;
  priority: string;
  dueTime: string;
  endTime: string;
  dueOn: string;
  dtstartOn: string;
  repeat: Repeat;
  tagIds: string[];
  reminder: string; // "none" or minutes before
}

function initialState(task: Task | null, defaultKind: TaskKind): FormState {
  return {
    kind: task?.kind ?? defaultKind,
    title: task?.title ?? "",
    notes: task?.notes ?? "",
    priority: String(task?.priority ?? 0),
    dueTime: task?.dueTime ?? "",
    endTime: task?.endTime ?? "",
    dueOn: task?.dueOn ?? "",
    dtstartOn: task?.dtstartOn ?? toLocalDate(),
    repeat: parseRepeat(task?.rrule),
    tagIds: task?.tagIds ?? [],
    reminder: task?.reminderOffsets.length ? String(task.reminderOffsets[0]) : "none",
  };
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Task to edit; null = create. */
  task: Task | null;
  defaultKind?: TaskKind;
}

export function TaskFormDialog({ open, onOpenChange, task, defaultKind = "recurring" }: Props) {
  const [form, setForm] = useState(() => initialState(task, defaultKind));
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  // Reset whenever the dialog opens for a (different) task.
  useEffect(() => {
    if (open) setForm(initialState(task, defaultKind));
  }, [open, task, defaultKind]);

  const save = useTaskMutation((input: TaskInput) =>
    task ? tasksApi.update(task.id, input) : tasksApi.create(input),
  );

  async function submit() {
    if (form.repeat.type === "weekly" && form.repeat.days.length === 0) {
      toast.error(t("repeat.pickDay"));
      return;
    }
    if (form.endTime && form.dueTime && form.endTime <= form.dueTime) {
      toast.error(t("tasks.endAfterStart"));
      return;
    }
    const reminderOffsets = form.reminder === "none" ? [] : [Number(form.reminder)];
    if (reminderOffsets.length && !form.dueTime) {
      toast.error(t("tasks.reminderNeedsTime"));
      return;
    }
    if (reminderOffsets.length && !(await ensureNotificationPermission())) {
      toast.warning(t("tasks.notificationsOff"));
    }
    const input: TaskInput = {
      kind: form.kind,
      title: form.title,
      notes: form.notes || null,
      priority: Number(form.priority),
      dueTime: form.dueTime || null,
      endTime: form.dueTime && form.endTime ? form.endTime : null,
      tagIds: form.tagIds,
      reminderOffsets,
      ...(form.kind === "one_off"
        ? { dueOn: form.dueOn || null }
        : { rrule: toRRule(form.repeat), dtstartOn: form.dtstartOn || null }),
    };
    save.mutate(input, {
      onSuccess: () => {
        toast.success(task ? t("tasks.updated") : t("tasks.added"));
        onOpenChange(false);
      },
      onError: (e) => toast.error(errorText(e)),
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{task ? t("tasks.editTask") : t("tasks.new")}</DialogTitle>
        </DialogHeader>

        <form
          id="task-form"
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {!task && (
            <ToggleGroup
              variant="outline"
              spacing={0}
              className="w-full"
              value={[form.kind]}
              onValueChange={(v) => v[0] && set("kind", v[0] as TaskKind)}
            >
              <ToggleGroupItem value="recurring" className="flex-1">
                {t("tasks.recurring")}
              </ToggleGroupItem>
              <ToggleGroupItem value="one_off" className="flex-1">
                {t("tasks.oneOff")}
              </ToggleGroupItem>
            </ToggleGroup>
          )}

          <Field label={t("tasks.title")} htmlFor="task-title">
            <Input
              id="task-title"
              value={form.title}
              onChange={(e) => set("title", e.currentTarget.value)}
              placeholder={form.kind === "recurring" ? t("tasks.titlePlaceholderRecurring") : t("tasks.titlePlaceholderOneOff")}
              autoFocus
            />
          </Field>

          {form.kind === "recurring" ? (
            <>
              <RepeatPicker id="task" value={form.repeat} onChange={(r) => set("repeat", r)} />

              <div>
                <Field label={t("tasks.starts")} htmlFor="task-start">
                  <Input
                    id="task-start"
                    type="date"
                    value={form.dtstartOn}
                    onChange={(e) => set("dtstartOn", e.currentTarget.value)}
                  />
                </Field>
              </div>
              <TimeRange form={form} set={set} />
            </>
          ) : (
            <>
              <Field label={t("tasks.dueDate")} htmlFor="task-due">
                <Input
                  id="task-due"
                  type="date"
                  value={form.dueOn}
                  onChange={(e) => set("dueOn", e.currentTarget.value)}
                />
              </Field>
              <TimeRange form={form} set={set} />
            </>
          )}

          <Field label={t("tasks.reminder")} hint={form.dueTime ? undefined : t("tasks.needsTime")}>
            <Select
              items={reminders()}
              value={form.reminder}
              onValueChange={(v) => v && set("reminder", v)}
              disabled={!form.dueTime}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {reminders().map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {r.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          <Field label={t("tags.title")}>
            <TagPicker value={form.tagIds} onChange={(ids) => set("tagIds", ids)} />
          </Field>

          <Field label={t("tasks.priority")}>
            <Select items={priorities()} value={form.priority} onValueChange={(v) => v && set("priority", v)}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {priorities().map((p) => (
                  <SelectItem key={p.value} value={p.value}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          <Field label={t("common.notes")} htmlFor="task-notes">
            <Textarea
              id="task-notes"
              value={form.notes}
              onChange={(e) => set("notes", e.currentTarget.value)}
              rows={3}
            />
          </Field>
        </form>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="task-form" disabled={save.isPending || !form.title.trim()}>
            {task ? t("common.save") : t("common.add")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


async function ensureNotificationPermission(): Promise<boolean> {
  try {
    if (await isPermissionGranted()) return true;
    return (await requestPermission()) === "granted";
  } catch {
    return false;
  }
}

/** Toggle existing tags; create a new one inline. */
function TagPicker({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const { data: tags = [] } = useTags();
  const [draft, setDraft] = useState("");
  const create = useTagMutation(({ name, color }: { name: string; color: string }) => tagsApi.create(name, color));

  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);

  function add() {
    const name = draft.trim();
    if (!name) return;
    create.mutate(
      { name, color: nextTagColor(tags.length) },
      {
        onSuccess: (tag) => {
          onChange([...value, tag.id]);
          setDraft("");
        },
        onError: (e) => toast.error(errorText(e)),
      },
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <button key={tag.id} type="button" onClick={() => toggle(tag.id)} aria-pressed={value.includes(tag.id)}>
              <TagChip name={tag.name} color={tag.color} selected={value.includes(tag.id)} className="h-7 px-3 text-sm" />
            </button>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault(); // don't submit the task form
              add();
            }
          }}
          placeholder={t("tags.new")}
        />
        <Button type="button" variant="outline" size="icon" aria-label={t("tags.add")} onClick={add} disabled={!draft.trim()}>
          <Plus />
        </Button>
      </div>
    </div>
  );
}

/** "From" time plus optional "To" time: a single moment (10:00) or a range (10:00–11:00). */
function TimeRange({
  form,
  set,
}: {
  form: { dueTime: string; endTime: string };
  set: (key: "dueTime" | "endTime", value: string) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label={t("tasks.fromOptional")} htmlFor="task-time">
        <Input id="task-time" type="time" value={form.dueTime} onChange={(e) => set("dueTime", e.currentTarget.value)} />
      </Field>
      <Field label={t("tasks.toOptional")} htmlFor="task-end" hint={form.dueTime ? undefined : t("tasks.toNeedsFrom")}>
        <Input
          id="task-end"
          type="time"
          disabled={!form.dueTime}
          value={form.endTime}
          onChange={(e) => set("endTime", e.currentTarget.value)}
        />
      </Field>
    </div>
  );
}
