import { locale, t } from "@/i18n";

/** Local calendar date as 'YYYY-MM-DD' (what Rust expects for "today"). */
export function toLocalDate(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Local midnight of the given day, as epoch ms. */
export function startOfLocalDay(d: Date = new Date()): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Parses 'YYYY-MM-DD' as a local date (not UTC). */
export function parseLocalDate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** "Today", "Tomorrow", "Yesterday", weekday within a week, else "5 Dec". */
export function formatDay(s: string, today: string): string {
  const diff = Math.round((parseLocalDate(s).getTime() - parseLocalDate(today).getTime()) / 86_400_000);
  if (diff === 0) return t("dates.today");
  if (diff === 1) return t("dates.tomorrow");
  if (diff === -1) return t("dates.yesterday");
  const date = parseLocalDate(s);
  if (Math.abs(diff) < 7) return date.toLocaleDateString(locale(), { weekday: "short" });
  return date.toLocaleDateString(locale(), { day: "numeric", month: "short" });
}
