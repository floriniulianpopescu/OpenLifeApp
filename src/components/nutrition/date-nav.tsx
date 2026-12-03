import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDay, parseLocalDate, toLocalDate } from "@/lib/date";
import { locale, t } from "@/i18n";

function shift(date: string, days: number) {
  const d = parseLocalDate(date);
  d.setDate(d.getDate() + days);
  return toLocalDate(d);
}

/** ‹ Today › day switcher. Can't go past today. */
export function DateNav({ date, today, onChange }: { date: string; today: string; onChange: (date: string) => void }) {
  const full = parseLocalDate(date).toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" });
  return (
    <div className="flex items-center justify-between gap-2">
      <Button variant="ghost" size="icon" aria-label={t("dates.previousDay")} onClick={() => onChange(shift(date, -1))}>
        <ChevronLeft />
      </Button>
      <button
        type="button"
        className="flex flex-col items-center"
        onClick={() => onChange(today)}
        aria-label={date === today ? full : t("dates.tapForToday", { date: full })}
      >
        <span className="text-sm font-medium">{formatDay(date, today)}</span>
        {date !== today && <span className="text-xs text-muted-foreground">{full}</span>}
      </button>
      <Button
        variant="ghost"
        size="icon"
        aria-label={t("dates.nextDay")}
        disabled={date >= today}
        onClick={() => onChange(shift(date, 1))}
      >
        <ChevronRight />
      </Button>
    </div>
  );
}
