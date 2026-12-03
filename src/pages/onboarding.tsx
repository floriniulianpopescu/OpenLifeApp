import { useState, type ReactNode } from "react";
import { Sparkles } from "lucide-react";
import { toast } from "sonner";
import { draftFromProfile, draftToInput, type ProfileDraft } from "@/components/profile/profile-draft";
import { BodyFields, GoalFields, NameField, RegionFields } from "@/components/profile/profile-fields";
import { Button } from "@/components/ui/button";
import { useSaveProfile, type Profile } from "@/lib/api/profile";
import { cn } from "@/lib/utils";
import { errorText } from "@/i18n/errors";
import { locale, setLang, t, type Lang } from "@/i18n";

const STEPS = 4;

/** First-run flow: name → body → goals → summary. Everything stays editable in Settings. */
export function Onboarding({ profile }: { profile: Profile | null }) {
  // Resume at the summary if a previous run saved everything but didn't finish.
  const [step, setStep] = useState(profile ? 3 : 0);
  const [draft, setDraft] = useState<ProfileDraft>(() => draftFromProfile(profile));
  const set = <K extends keyof ProfileDraft>(key: K, value: ProfileDraft[K]) => {
    if (key === "locale") setLang(value as Lang);
    setDraft((d) => ({ ...d, [key]: value }));
  };
  const save = useSaveProfile();

  function persist(onboarded: boolean, next?: number) {
    save.mutate(draftToInput(draft, onboarded), {
      onSuccess: () => next !== undefined && setStep(next),
      onError: (e) => toast.error(errorText(e)),
    });
  }

  const goal = save.data?.goal ?? profile?.goal ?? null;

  return (
    <div className="flex h-full flex-col pt-safe pb-safe pl-safe pr-safe">
      <div className="flex justify-center gap-1.5 pt-6" aria-label={t("onboarding.step", { step: step + 1, total: STEPS })}>
        {Array.from({ length: STEPS }, (_, i) => (
          <span key={i} className={cn("h-1.5 w-8 rounded-full bg-muted", i <= step && "bg-primary")} />
        ))}
      </div>

      <div className="mx-auto flex w-full max-w-md flex-1 flex-col overflow-y-auto px-4 py-8">
        {step === 0 && (
          <Step title={t("onboarding.welcome")} subtitle={t("onboarding.welcomeSub")}>
            <NameField draft={draft} set={set} autoFocus />
            <RegionFields draft={draft} set={set} />
          </Step>
        )}
        {step === 1 && (
          <Step title={t("onboarding.aboutYou")} subtitle={t("onboarding.aboutYouSub")}>
            <BodyFields draft={draft} set={set} />
          </Step>
        )}
        {step === 2 && (
          <Step title={t("onboarding.yourGoal")} subtitle={t("onboarding.yourGoalSub")}>
            <GoalFields draft={draft} set={set} />
          </Step>
        )}
        {step === 3 && (
          <Step title={t("onboarding.allSet", { name: draft.firstName.trim() })}>
            {goal ? (
              <div className="rounded-xl border p-4">
                <p className="text-sm text-muted-foreground">{t("onboarding.dailyGoal")}</p>
                <p className="font-heading text-4xl font-semibold">
                  {goal.kcal.toLocaleString(locale())} <span className="text-lg font-normal">kcal</span>
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t("nutrition.macroLine", { protein: goal.proteinG, carbs: goal.carbsG, fat: goal.fatG })}
                </p>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {t("onboarding.noGoal")}
              </p>
            )}
            <p className="flex items-start gap-2 text-sm text-muted-foreground">
              <Sparkles className="mt-0.5 size-4 shrink-0" />
              {t("onboarding.changeLater")}
            </p>
          </Step>
        )}
      </div>

      <div className="mx-auto flex w-full max-w-md gap-2 px-4 pb-4">
        {step > 0 && step < 3 && (
          <Button variant="outline" className="flex-1" onClick={() => setStep(step - 1)}>
            {t("common.back")}
          </Button>
        )}
        {step === 1 && (
          <Button variant="ghost" className="flex-1" onClick={() => setStep(2)}>
            {t("common.skip")}
          </Button>
        )}
        {step < 2 && (
          <Button className="flex-1" disabled={!draft.firstName.trim()} onClick={() => setStep(step + 1)}>
            {t("common.continue")}
          </Button>
        )}
        {step === 2 && (
          <Button className="flex-1" disabled={save.isPending} onClick={() => persist(false, 3)}>
            {t("common.continue")}
          </Button>
        )}
        {step === 3 && (
          <Button className="flex-1" disabled={save.isPending} onClick={() => persist(true)}>
            {t("onboarding.start")}
          </Button>
        )}
      </div>
    </div>
  );
}

function Step({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold">{title}</h1>
        {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}
