import type { ReactNode } from "react";
import { Flag } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";

const PRIORITY_COLOR = ["", "text-sky-500", "text-amber-500", "text-destructive"];

export function PriorityFlag({ priority }: { priority: number }) {
  if (!priority) return null;
  return <Flag className={cn("size-3.5 shrink-0 fill-current", PRIORITY_COLOR[priority])} aria-label={t("tasks.priorityN", { n: priority })} />;
}

interface Props {
  title: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  priority?: number;
  /** Small badges under the title (due, overdue, repeat, …). */
  meta?: ReactNode;
  /** Trailing actions (e.g. a menu). */
  actions?: ReactNode;
  onOpen?: () => void;
}

/** A tappable task line: checkbox · title + meta · actions. Rows are ≥ 48px for touch. */
export function TaskRow({ title, checked, onCheckedChange, priority = 0, meta, actions, onOpen }: Props) {
  return (
    <div className="flex min-h-12 items-center gap-3 py-1.5">
      <Checkbox
        checked={checked}
        onCheckedChange={(v) => onCheckedChange(v === true)}
        aria-label={checked ? t("tasks.markNotDone", { title }) : t("tasks.markDone", { title })}
      />
      <button type="button" className="flex min-w-0 flex-1 flex-col items-start gap-1 text-left" onClick={onOpen}>
        <span className={cn("flex w-full items-center gap-1.5 text-sm", checked && "text-muted-foreground line-through")}>
          <PriorityFlag priority={priority} />
          <span className="truncate">{title}</span>
        </span>
        {meta && <span className="flex flex-wrap items-center gap-1.5">{meta}</span>}
      </button>
      {actions}
    </div>
  );
}
