import { useState, type ReactNode } from "react";
import { Flame, LayoutDashboard, Monitor, Moon, Sparkles, Sun, UserRound } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/field";
import { resolveHomeCards } from "@/components/home/registry";
import { FeedsSettings } from "@/components/news/feeds-settings";
import { Page } from "@/components/page";
import { draftFromProfile, draftToInput, type ProfileDraft } from "@/components/profile/profile-draft";
import { BodyFields, GoalFields, NameField, RegionFields } from "@/components/profile/profile-fields";
import { SortableList } from "@/components/sortable-list";
import { useTheme } from "@/components/theme-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useSubView } from "@/hooks/use-tab-navigation";
import { useHomeCardPrefs, useSaveHomeCards } from "@/lib/api/home";
import { useProfile, useSaveProfile, type Profile } from "@/lib/api/profile";
import { isTauri } from "@/lib/tauri";
import { errorText } from "@/i18n/errors";
import { locale, setLang, t } from "@/i18n";

type SettingsView = "profile" | "calories" | "home";

export function SettingsPage() {
  const profile = useProfile();
  const [view, setView] = useSubView<SettingsView>("settings", "profile");

  return (
    <Page title={t("nav.settings")}>
      <div className="mx-auto flex max-w-lg flex-col gap-4">
        <Tabs value={view} onValueChange={(v) => setView(v as SettingsView)}>
          <TabsList className="w-full">
            <TabsTrigger value="profile">
              <UserRound /> {t("settings.views.profile")}
            </TabsTrigger>
            <TabsTrigger value="calories">
              <Flame /> {t("settings.views.calories")}
            </TabsTrigger>
            <TabsTrigger value="home">
              <LayoutDashboard /> {t("settings.views.home")}
            </TabsTrigger>
          </TabsList>
        </Tabs>

        {/* One instance for both views, so unsaved edits survive switching between them. */}
        {view !== "home" && isTauri() && profile.data && (
          <ProfileSettings profile={profile.data} view={view} after={<AppearanceSettings />} />
        )}
        {view === "profile" && !isTauri() && <AppearanceSettings />}

        {view === "home" && isTauri() && (
          <>
            <HomeCardsSettings />
            <Section title={t("news.title")} description={t("settings.newsDesc")}>
              <FeedsSettings />
            </Section>
          </>
        )}
      </div>
    </Page>
  );
}

/* ---------------------------------------------------------------------------------------------- */

/**
 * Profile, goals and region share one draft and one Save bar (shown only when something changed).
 * `view` picks which cards are visible; `after` is shown at the end of the Profile view.
 */
function ProfileSettings({ profile, view, after }: { profile: Profile; view: "profile" | "calories"; after: ReactNode }) {
  const [draft, setDraft] = useState<ProfileDraft>(() => draftFromProfile(profile));
  const set = <K extends keyof ProfileDraft>(key: K, value: ProfileDraft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const save = useSaveProfile();
  const saved = draftFromProfile(profile);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  function submit() {
    save.mutate(draftToInput(draft, true), {
      onSuccess: (p) => {
        setLang(p.locale);
        setDraft(draftFromProfile(p));
        toast.success(t("settings.saved"));
      },
      onError: (e) => toast.error(errorText(e)),
    });
  }

  return (
    <>
      {view === "profile" && (
        <>
          <Section title={t("settings.profile")} description={t("settings.profileDesc")}>
            <NameField draft={draft} set={set} />
          </Section>
          <Section title={t("settings.languageCurrency")}>
            <RegionFields draft={draft} set={set} />
          </Section>
          {after}
        </>
      )}

      {view === "calories" && (
        <Section title={t("settings.body")} description={t("settings.bodyDesc")}>
          <BodyFields draft={draft} set={set} />
        </Section>
      )}

      {view === "calories" && (
        <Section title={t("settings.goals")}>
          <GoalFields draft={draft} set={set} />
          <div className="rounded-lg bg-muted/50 p-3 text-sm">
            {profile.calculatedKcal ? (
              <>
                {t("settings.calculatedGoal")}{" "}
                <span className="font-semibold">{t("settings.kcalPerDay", { kcal: profile.calculatedKcal.toLocaleString(locale()) })}</span>
              </>
            ) : (
              <span className="text-muted-foreground">
                {t("settings.fillBody")}
              </span>
            )}
          </div>
          <Field
            label={t("settings.customGoal")}
            htmlFor="profile-override"
            hint={t("settings.customGoalHint")}
          >
            <Input
              id="profile-override"
              inputMode="numeric"
              placeholder={profile.calculatedKcal?.toString() ?? t("settings.customGoalPlaceholder")}
              value={draft.kcalGoalOverride}
              onChange={(e) => set("kcalGoalOverride", e.currentTarget.value)}
            />
          </Field>
          <SwitchRow
            id="profile-exercise"
            label={t("settings.addExercise")}
            hint={t("settings.addExerciseHint")}
            checked={draft.addExerciseKcal}
            onCheckedChange={(v) => set("addExerciseKcal", v)}
          />
        </Section>
      )}

      {dirty && (
        <div className="sticky bottom-2 z-10 flex gap-2 rounded-xl border bg-background/95 p-2 shadow-lg backdrop-blur">
          <Button variant="ghost" className="flex-1" onClick={() => setDraft(saved)}>
            {t("common.discard")}
          </Button>
          <Button className="flex-1" disabled={save.isPending} onClick={submit}>
            {t("common.saveChanges")}
          </Button>
        </div>
      )}
    </>
  );
}

/** Show/hide and drag-reorder the Home cards. Saves immediately. */
function HomeCardsSettings() {
  const prefs = useHomeCardPrefs();
  const save = useSaveHomeCards();
  const cards = resolveHomeCards(prefs.data).map((c) => ({ ...c, id: c.key }));

  const persist = (next: { key: string; visible: boolean }[]) =>
    save.mutate(
      next.map(({ key, visible }) => ({ key, visible })),
      { onError: (e) => toast.error(errorText(e)) },
    );

  return (
    <Section title={t("settings.homeScreen")} description={t("settings.homeScreenDesc")}>
      <SortableList
        items={cards}
        onReorder={(from, to) => {
          const next = [...cards];
          const [moved] = next.splice(from, 1);
          next.splice(to, 0, moved);
          persist(next);
        }}
        renderItem={(c) => (
          <>
            <Label htmlFor={`card-${c.key}`} className="flex-1 font-normal">
              {c.label}
            </Label>
            <Switch
              id={`card-${c.key}`}
              checked={c.visible}
              onCheckedChange={(visible) => persist(cards.map((x) => (x.key === c.key ? { ...x, visible } : x)))}
            />
          </>
        )}
      />
    </Section>
  );
}

const THEMES = [
  { value: "light", icon: Sun },
  { value: "dark", icon: Moon },
  { value: "system", icon: Monitor },
  { value: "frutiger", icon: Sparkles },
] as const;

function AppearanceSettings() {
  const { theme, setTheme } = useTheme();
  return (
    <Section title={t("settings.appearance")}>
      <div className="grid grid-cols-2 gap-2">
        {THEMES.map(({ value, icon: Icon }) => (
          <Button key={value} variant={theme === value ? "default" : "outline"} onClick={() => setTheme(value)}>
            <Icon /> {t(`settings.themes.${value}`)}
          </Button>
        ))}
      </div>
    </Section>
  );
}

/* ---------------------------------------------------------------------------------------------- */

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">{children}</CardContent>
    </Card>
  );
}

function SwitchRow({
  id,
  label,
  hint,
  checked,
  onCheckedChange,
}: {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex flex-col gap-0.5">
        <Label htmlFor={id}>{label}</Label>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
}
