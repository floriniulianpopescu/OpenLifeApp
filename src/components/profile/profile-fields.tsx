import { Field } from "@/components/field";
import type { ProfileDraft } from "@/components/profile/profile-draft";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { activityLevels, weightGoals, type Locale } from "@/lib/api/profile";
import { CURRENCIES } from "@/lib/currencies";
import { t } from "@/i18n";

type SetDraft = <K extends keyof ProfileDraft>(key: K, value: ProfileDraft[K]) => void;
interface FieldsProps {
  draft: ProfileDraft;
  set: SetDraft;
}

export function NameField({ draft, set, autoFocus }: FieldsProps & { autoFocus?: boolean }) {
  return (
    <Field label={t("profile.firstName")} htmlFor="profile-name">
      <Input
        id="profile-name"
        autoComplete="given-name"
        autoFocus={autoFocus}
        value={draft.firstName}
        onChange={(e) => set("firstName", e.currentTarget.value)}
      />
    </Field>
  );
}

/** Sex, birth date, height, weight — inputs for the calorie formula. */
export function BodyFields({ draft, set }: FieldsProps) {
  return (
    <div className="flex flex-col gap-4">
      <Field label={t("profile.sex")} hint={t("profile.sexHint")}>
        <ToggleGroup
          variant="outline"
          spacing={0}
          className="w-full"
          value={draft.sex ? [draft.sex] : []}
          onValueChange={(v) => set("sex", (v[0] as ProfileDraft["sex"]) ?? "")}
        >
          <ToggleGroupItem value="female" className="flex-1">
            {t("profile.female")}
          </ToggleGroupItem>
          <ToggleGroupItem value="male" className="flex-1">
            {t("profile.male")}
          </ToggleGroupItem>
        </ToggleGroup>
      </Field>
      <Field label={t("profile.birthDate")} htmlFor="profile-birth">
        <Input
          id="profile-birth"
          type="date"
          value={draft.birthDate}
          onChange={(e) => set("birthDate", e.currentTarget.value)}
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("profile.heightCm")} htmlFor="profile-height">
          <Input
            id="profile-height"
            inputMode="decimal"
            value={draft.heightCm}
            onChange={(e) => set("heightCm", e.currentTarget.value)}
          />
        </Field>
        <Field label={t("profile.weightKg")} htmlFor="profile-weight">
          <Input
            id="profile-weight"
            inputMode="decimal"
            value={draft.weightKg}
            onChange={(e) => set("weightKg", e.currentTarget.value)}
          />
        </Field>
      </div>
    </div>
  );
}

const rates = () => ["0.25", "0.5", "0.75", "1"].map((v) => ({ value: v, label: t("profile.kgPerWeek", { kg: v }) }));

/** Activity level, weight goal and pace. */
export function GoalFields({ draft, set }: FieldsProps) {
  return (
    <div className="flex flex-col gap-4">
      <Field label={t("profile.activityLevel")}>
        <Select
          items={activityLevels()}
          value={draft.activityLevel}
          onValueChange={(v) => v && set("activityLevel", v as ProfileDraft["activityLevel"])}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {activityLevels().map((a) => (
              <SelectItem key={a.value} value={a.value}>
                <span className="flex flex-col">
                  {a.label}
                  <span className="text-xs text-muted-foreground">{a.hint}</span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field label={t("profile.goal")}>
        <ToggleGroup
          variant="outline"
          spacing={0}
          className="w-full"
          value={[draft.weightGoal]}
          onValueChange={(v) => v[0] && set("weightGoal", v[0] as ProfileDraft["weightGoal"])}
        >
          {weightGoals().map((g) => (
            <ToggleGroupItem key={g.value} value={g.value} className="flex-1 px-1 text-xs">
              {g.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Field>
      {draft.weightGoal !== "maintain" && (
        <Field label={t("profile.pace")}>
          <Select
            items={rates()}
            value={rates().some((r) => r.value === draft.weeklyRateKg) ? draft.weeklyRateKg : "0.5"}
            onValueChange={(v) => v && set("weeklyRateKg", v)}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {rates().map((r) => (
                <SelectItem key={r.value} value={r.value}>
                  {r.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
    </div>
  );
}

// Language names stay in their own language.
const LANGUAGES: { value: Locale; label: string }[] = [
  { value: "en", label: "English" },
  { value: "ro", label: "Română" },
];

export function RegionFields({ draft, set }: FieldsProps) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label={t("profile.language")}>
        <Select items={LANGUAGES} value={draft.locale} onValueChange={(v) => v && set("locale", v as Locale)}>
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LANGUAGES.map((l) => (
              <SelectItem key={l.value} value={l.value}>
                {l.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field label={t("profile.mainCurrency")}>
        <Select items={CURRENCIES} value={draft.baseCurrency} onValueChange={(v) => v && set("baseCurrency", v)}>
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CURRENCIES.map((c) => (
              <SelectItem key={c.value} value={c.value}>
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
    </div>
  );
}
