import { Field } from "@/components/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { weekdayName, WEEKDAYS, type Repeat, type Weekday } from "@/lib/rrule";
import { t } from "@/i18n";

const repeatTypes = () =>
  (["daily", "weekly", "monthly", "custom"] as const).map((value) => ({ value, label: t(`repeat.types.${value}`) }));

function defaultRepeat(type: Repeat["type"]): Repeat {
  switch (type) {
    case "daily":
      return { type, interval: 1 };
    case "weekly":
      return { type, days: [WEEKDAYS[(new Date().getDay() + 6) % 7].code] };
    case "monthly":
      return { type, day: new Date().getDate() };
    case "custom":
      return { type, rule: "FREQ=DAILY" };
  }
}

/** Repeat-rule editor (daily / weekly days / monthly day / raw RRULE), shared by tasks and finance. */
export function RepeatPicker({ id, value: r, onChange }: { id: string; value: Repeat; onChange: (r: Repeat) => void }) {
  return (
    <>
      <Field label={t("repeat.repeats")}>
        <Select items={repeatTypes()} value={r.type} onValueChange={(v) => v && onChange(defaultRepeat(v as Repeat["type"]))}>
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {repeatTypes().map((rt) => (
              <SelectItem key={rt.value} value={rt.value}>
                {rt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      {r.type === "daily" && (
        <Field label={t("repeat.everyHowManyDays")} htmlFor={`${id}-interval`}>
          <Input
            id={`${id}-interval`}
            type="number"
            inputMode="numeric"
            min={1}
            value={r.interval}
            onChange={(e) => onChange({ type: "daily", interval: Math.max(1, Number(e.currentTarget.value) || 1) })}
          />
        </Field>
      )}

      {r.type === "weekly" && (
        <ToggleGroup
          multiple
          variant="outline"
          spacing={1}
          className="w-full"
          value={r.days}
          onValueChange={(v) => onChange({ type: "weekly", days: v as Weekday[] })}
        >
          {WEEKDAYS.map((w) => (
            <ToggleGroupItem key={w.code} value={w.code} className="flex-1 px-0 text-xs">
              {weekdayName(w.code)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}

      {r.type === "monthly" && (
        <Field label={t("repeat.dayOfMonth")} htmlFor={`${id}-monthday`}>
          <Input
            id={`${id}-monthday`}
            type="number"
            inputMode="numeric"
            min={1}
            max={31}
            value={r.day}
            onChange={(e) =>
              onChange({ type: "monthly", day: Math.min(31, Math.max(1, Number(e.currentTarget.value) || 1)) })
            }
          />
        </Field>
      )}

      {r.type === "custom" && (
        <Field label="RRULE" htmlFor={`${id}-rrule`} hint={t("repeat.rruleHint")}>
          <Input
            id={`${id}-rrule`}
            className="font-mono"
            value={r.rule}
            onChange={(e) => onChange({ type: "custom", rule: e.currentTarget.value })}
          />
        </Field>
      )}
    </>
  );
}
