import { locale, t } from "@/i18n";

/**
 * Small helpers around the RRULE subset the repeat picker offers.
 * Anything else is kept as a raw "custom" rule (Rust validates it).
 */

export const WEEKDAYS = [
  { code: "MO" },
  { code: "TU" },
  { code: "WE" },
  { code: "TH" },
  { code: "FR" },
  { code: "SA" },
  { code: "SU" },
] as const;

/** Localised weekday name ("Mon" / "lun."), Monday-first index from the code. */
export function weekdayName(code: Weekday, style: "short" | "long" = "short"): string {
  const i = WEEKDAYS.findIndex((w) => w.code === code);
  return new Date(2024, 0, 1 + i).toLocaleDateString(locale(), { weekday: style }); // 2024-01-01 was a Monday
}

export type Weekday = (typeof WEEKDAYS)[number]["code"];

export type Repeat =
  | { type: "daily"; interval: number }
  | { type: "weekly"; days: Weekday[] }
  | { type: "monthly"; day: number }
  | { type: "custom"; rule: string };

function parts(rule: string): Record<string, string> {
  return Object.fromEntries(
    rule
      .replace(/^RRULE:/i, "")
      .toUpperCase()
      .split(";")
      .filter(Boolean)
      .map((p) => p.split("=") as [string, string]),
  );
}

export function parseRepeat(rule: string | null | undefined): Repeat {
  if (!rule) return { type: "daily", interval: 1 };
  const p = parts(rule);
  const keys = Object.keys(p).sort().join(",");
  if (p.FREQ === "DAILY" && (keys === "FREQ" || keys === "FREQ,INTERVAL")) {
    return { type: "daily", interval: Number(p.INTERVAL ?? 1) };
  }
  if (p.FREQ === "WEEKLY" && keys === "BYDAY,FREQ" && p.BYDAY.split(",").every((d) => WEEKDAYS.some((w) => w.code === d))) {
    return { type: "weekly", days: p.BYDAY.split(",") as Weekday[] };
  }
  if (p.FREQ === "MONTHLY" && keys === "BYMONTHDAY,FREQ" && /^\d+$/.test(p.BYMONTHDAY)) {
    return { type: "monthly", day: Number(p.BYMONTHDAY) };
  }
  return { type: "custom", rule: rule.replace(/^RRULE:/i, "") };
}

export function toRRule(r: Repeat): string {
  switch (r.type) {
    case "daily":
      return r.interval > 1 ? `FREQ=DAILY;INTERVAL=${r.interval}` : "FREQ=DAILY";
    case "weekly": {
      const days = WEEKDAYS.filter((w) => r.days.includes(w.code)).map((w) => w.code);
      return `FREQ=WEEKLY;BYDAY=${days.join(",")}`;
    }
    case "monthly":
      return `FREQ=MONTHLY;BYMONTHDAY=${r.day}`;
    case "custom":
      return r.rule.trim();
  }
}

export function describeRepeat(rule: string | null | undefined): string {
  const r = parseRepeat(rule);
  switch (r.type) {
    case "daily":
      return r.interval > 1 ? t("repeat.everyNDays", { count: r.interval }) : t("repeat.daily");
    case "weekly":
      return r.days.length === 7
        ? t("repeat.everyDay")
        : t("repeat.weeklyOn", {
            days: WEEKDAYS.filter((w) => r.days.includes(w.code))
              .map((w) => weekdayName(w.code))
              .join(", "),
          });
    case "monthly":
      return t("repeat.monthlyOn", { day: r.day });
    case "custom":
      return r.rule;
  }
}
