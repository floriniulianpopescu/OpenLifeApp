import { invoke } from "@tauri-apps/api/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNow } from "@/hooks/use-now";
import { startOfLocalDay, toLocalDate } from "@/lib/date";
import { isTauri } from "@/lib/tauri";

/* Types mirror src-tauri/src/tasks.rs */

export type TaskKind = "one_off" | "recurring";
export type OccurrenceStatus = "pending" | "done" | "missed" | "skipped";

export interface Task {
  id: string;
  kind: TaskKind;
  title: string;
  notes: string | null;
  priority: number; // 0 none … 3 high
  sortOrder: number;
  dueTime: string | null; // 'HH:MM' (start)
  endTime: string | null; // 'HH:MM' end of a range, or null
  dueOn: string | null; // one-off deadline
  completedAt: number | null;
  rrule: string | null;
  dtstartOn: string | null;
  carryOver: "merge" | "separate" | null;
  createdAt: number;
  tagIds: string[];
  reminderOffsets: number[]; // minutes before dueTime
}

export interface Occurrence {
  id: string;
  taskId: string;
  title: string;
  priority: number;
  sortOrder: number;
  occursOn: string;
  dueTime: string | null;
  endTime: string | null;
  status: OccurrenceStatus;
  overdueSince: string | null;
  completedAt: number | null;
  overdue: boolean;
  tagIds: string[];
}

export interface TasksOverview {
  today: string;
  recurring: Occurrence[];
  oneOffs: Task[];
}

export interface TaskInput {
  kind: TaskKind;
  title: string;
  notes?: string | null;
  priority?: number;
  dueTime?: string | null;
  endTime?: string | null;
  dueOn?: string | null;
  rrule?: string | null;
  dtstartOn?: string | null;
  tagIds?: string[];
  reminderOffsets?: number[];
}

const today = () => toLocalDate();

/** One task on one calendar day ("planned" = future occurrence of a repeating task). */
export interface CalendarItem {
  date: string;
  taskId: string;
  /** Recorded occurrence (repeating tasks up to today); null for planned days and one-offs. */
  occurrenceId: string | null;
  title: string;
  kind: TaskKind;
  priority: number;
  dueTime: string | null;
  endTime: string | null;
  status: OccurrenceStatus | "planned";
}

export const tasksApi = {
  overview: () => invoke<TasksOverview>("tasks_overview", { today: today(), dayStartMs: startOfLocalDay() }),
  list: () => invoke<Task[]>("tasks_list"),
  calendar: (from: string, to: string) => invoke<CalendarItem[]>("tasks_calendar", { from, to, today: today() }),
  create: (input: TaskInput) => invoke<Task>("task_create", { input, today: today() }),
  update: (id: string, input: TaskInput) => invoke<Task>("task_update", { id, input, today: today() }),
  remove: (id: string) => invoke<void>("task_delete", { id }),
  setCompleted: (id: string, completed: boolean) => invoke<void>("task_set_completed", { id, completed }),
  setOccurrenceStatus: (id: string, status: "pending" | "done" | "skipped") =>
    invoke<void>("occurrence_set_status", { id, status }),
  move: (id: string, sortOrder: number) => invoke<void>("task_move", { id, sortOrder }),
};

/* ---------- React Query hooks ---------- */

const KEY = ["tasks"] as const;

/** Today's recurring occurrences + open to-dos. Re-fetches automatically when the day changes. */
export function useTasksOverview() {
  const day = toLocalDate(useNow());
  return useQuery({
    queryKey: [...KEY, "overview", day],
    queryFn: tasksApi.overview,
    enabled: isTauri(),
    placeholderData: (prev) => prev, // keep showing the old day while re-fetching
  });
}

export function useTaskList() {
  return useQuery({ queryKey: [...KEY, "list"], queryFn: tasksApi.list, enabled: isTauri() });
}

/** Wraps a tasks API call so every task view refreshes afterwards. */
export function useTaskMutation<A>(fn: (args: A) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries({ queryKey: KEY }) });
}

/** Calendar items for a date range (one visible month). */
export function useTasksCalendar(from: string, to: string) {
  return useQuery({
    queryKey: [...KEY, "calendar", from, to],
    queryFn: () => tasksApi.calendar(from, to),
    enabled: isTauri(),
    placeholderData: (prev) => prev,
  });
}

/** "10:00" or "10:00–11:00". */
export const timeLabel = (start: string | null, end: string | null) => (start ? (end ? `${start}–${end}` : start) : "");
