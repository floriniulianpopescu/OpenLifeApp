import { useEffect, useMemo, useRef } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useNow } from "@/hooks/use-now";
import { t } from "@/i18n";
import { timeLabel, type CalendarItem } from "@/lib/api/tasks";
import { cn } from "@/lib/utils";

/** Pixels per hour. */
const HOUR = 52;
/** Single-time tasks (no end) are drawn as this many minutes. */
const POINT_MINUTES = 30;
const GUTTER = "3rem";

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

interface Block {
  item: CalendarItem;
  start: number;
  end: number;
  col: number;
  cols: number;
}

/** Side-by-side layout for overlapping blocks: greedy columns per overlapping cluster. */
function layout(items: CalendarItem[]): Block[] {
  const events = items
    .filter((i) => i.dueTime)
    .map((item) => {
      const start = toMinutes(item.dueTime!);
      const end = item.endTime ? toMinutes(item.endTime) : start + POINT_MINUTES;
      return { item, start, end: Math.max(end, start + 15), col: 0, cols: 1 };
    })
    .sort((a, b) => a.start - b.start || b.end - a.end);

  const out: Block[] = [];
  let cluster: Block[] = [];
  let columnsEnd: number[] = [];
  let clusterEnd = -1;
  const flush = () => {
    for (const b of cluster) b.cols = columnsEnd.length;
    out.push(...cluster);
    cluster = [];
    columnsEnd = [];
  };
  for (const ev of events) {
    if (ev.start >= clusterEnd) flush();
    let col = columnsEnd.findIndex((end) => end <= ev.start);
    if (col === -1) {
      col = columnsEnd.length;
      columnsEnd.push(ev.end);
    } else {
      columnsEnd[col] = ev.end;
    }
    ev.col = col;
    cluster.push(ev);
    clusterEnd = Math.max(clusterEnd, ev.end);
  }
  flush();
  return out;
}

interface Props {
  date: string;
  today: string;
  items: CalendarItem[];
  canToggle: (i: CalendarItem) => boolean;
  onToggle: (i: CalendarItem) => void;
}

/** Hour-by-hour view of the selected day: ranges span their hours, overlaps sit side by side. */
export function DayTimeline({ date, today, items, canToggle, onToggle }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const now = useNow();
  const blocks = useMemo(() => layout(items), [items]);
  const untimed = items.filter((i) => !i.dueTime);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  // Open at the current time (today) or the first task, else 07:00.
  useEffect(() => {
    const first = date === today ? nowMinutes : (blocks[0]?.start ?? 7 * 60);
    scrollRef.current?.scrollTo({ top: Math.max(0, ((first - 45) / 60) * HOUR) });
  }, [date, blocks.length]); // only when the day or its tasks change

  const status = (i: CalendarItem) =>
    i.status === "done"
      ? "done"
      : i.status === "missed" || (i.status === "pending" && i.date < today)
        ? "missed"
        : "open";

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("tasks.timeline.title")}</CardTitle>
        <CardDescription>{t("tasks.timeline.desc")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {untimed.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="w-12 text-xs text-muted-foreground">{t("tasks.timeline.allDay")}</span>
            {untimed.map((i) => (
              <button
                key={`${i.taskId}-${i.date}`}
                type="button"
                disabled={!canToggle(i)}
                onClick={() => onToggle(i)}
                className={cn(
                  "rounded-md bg-primary/10 px-2 py-1 text-xs font-medium",
                  status(i) === "done" && "text-muted-foreground line-through",
                  status(i) === "missed" && "bg-destructive/10 text-destructive",
                )}
              >
                {i.title}
              </button>
            ))}
          </div>
        )}

        <div ref={scrollRef} className="relative h-[26rem] overflow-y-auto rounded-lg border">
          <div className="relative" style={{ height: 24 * HOUR }}>
            {Array.from({ length: 24 }, (_, h) => (
              <div key={h} className="absolute inset-x-0 flex border-t border-border/60" style={{ top: h * HOUR, height: HOUR }}>
                <span className="w-12 shrink-0 -translate-y-2 bg-card pl-1.5 text-[11px] tabular-nums text-muted-foreground">
                  {h > 0 ? `${String(h).padStart(2, "0")}:00` : ""}
                </span>
              </div>
            ))}

            {blocks.map((b) => {
              const s = status(b.item);
              return (
                <button
                  key={`${b.item.taskId}-${b.item.date}`}
                  type="button"
                  disabled={!canToggle(b.item)}
                  onClick={() => onToggle(b.item)}
                  className={cn(
                    "absolute overflow-hidden rounded-md border-l-4 border-primary bg-primary/15 px-1.5 py-0.5 text-left",
                    s === "done" && "border-muted-foreground bg-muted text-muted-foreground",
                    s === "missed" && "border-destructive bg-destructive/10",
                  )}
                  style={{
                    top: (b.start / 60) * HOUR + 1,
                    height: ((b.end - b.start) / 60) * HOUR - 2,
                    left: `calc(${GUTTER} + (100% - ${GUTTER}) * ${b.col / b.cols})`,
                    width: `calc((100% - ${GUTTER}) / ${b.cols} - 4px)`,
                  }}
                >
                  {b.end - b.start < 45 ? (
                    // Short block: title and time on one line.
                    <span className={cn("block truncate text-xs", s === "done" && "line-through")}>
                      <span className="font-medium">{b.item.title}</span>
                      <span className="text-muted-foreground"> · {timeLabel(b.item.dueTime, b.item.endTime)}</span>
                    </span>
                  ) : (
                    <>
                      <span className={cn("block truncate text-xs font-medium", s === "done" && "line-through")}>{b.item.title}</span>
                      <span className="block truncate text-[10px] text-muted-foreground">
                        {timeLabel(b.item.dueTime, b.item.endTime)}
                      </span>
                    </>
                  )}
                </button>
              );
            })}

            {date === today && (
              <div
                className="pointer-events-none absolute right-0 h-0.5 bg-destructive"
                style={{ top: (nowMinutes / 60) * HOUR, left: GUTTER }}
                aria-label={t("tasks.timeline.now")}
              >
                <span className="absolute -top-1 -left-1 size-2.5 rounded-full bg-destructive" />
              </div>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
