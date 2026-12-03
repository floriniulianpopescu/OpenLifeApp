import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  nutritionApi,
  useNutritionMutation,
  useRecentExercises,
  type ExerciseInput,
  type ExerciseSession,
} from "@/lib/api/nutrition";
import { t } from "@/i18n";
import { errorText } from "@/i18n/errors";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  date: string;
  /** Session to edit; null = log a new one. */
  session: ExerciseSession | null;
}

export function ExerciseFormDialog({ open, onOpenChange, date, session }: Props) {
  const [name, setName] = useState("");
  const [duration, setDuration] = useState("");
  const [kcal, setKcal] = useState("");
  const [note, setNote] = useState("");
  const recent = useRecentExercises();
  const save = useNutritionMutation((input: ExerciseInput) => nutritionApi.saveExercise(session?.id ?? null, input));
  const remove = useNutritionMutation(nutritionApi.deleteExercise);

  useEffect(() => {
    if (!open) return;
    setName(session?.name ?? "");
    setDuration(session ? String(session.durationMin) : "");
    setKcal(session?.kcalBurned != null ? String(Math.round(session.kcalBurned)) : "");
    setNote(session?.note ?? "");
  }, [open, session]);

  function submit() {
    const durationMin = Math.round(Number(duration));
    const kcalBurned = kcal.trim() ? Number(kcal.replace(",", ".")) : null;
    save.mutate(
      { name, doneOn: session?.doneOn ?? date, durationMin, kcalBurned, note: note || null },
      {
        onSuccess: () => {
          toast.success(session ? t("exercise.updated") : t("exercise.logged"));
          onOpenChange(false);
        },
        onError: (e) => toast.error(errorText(e)),
      },
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{session ? t("exercise.edit") : t("exercise.logTitle")}</DialogTitle>
        </DialogHeader>
        <form
          id="exercise-form"
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field label={t("exercise.exercise")} htmlFor="ex-name">
            <Input id="ex-name" value={name} onChange={(e) => setName(e.currentTarget.value)} placeholder={t("exercise.namePlaceholder")} autoFocus />
          </Field>
          {!session && (recent.data?.length ?? 0) > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {recent.data!.map((r) => (
                <button
                  key={r.name}
                  type="button"
                  onClick={() => {
                    setName(r.name);
                    setDuration(String(r.durationMin));
                    setKcal(r.kcalBurned != null ? String(Math.round(r.kcalBurned)) : "");
                  }}
                >
                  <Badge variant="secondary" className="h-7 px-3 text-sm">
                    {r.name}
                  </Badge>
                </button>
              ))}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("exercise.duration")} htmlFor="ex-duration">
              <Input id="ex-duration" inputMode="numeric" value={duration} onChange={(e) => setDuration(e.currentTarget.value)} />
            </Field>
            <Field label={t("exercise.kcalBurned")} htmlFor="ex-kcal" hint={t("common.optional")}>
              <Input id="ex-kcal" inputMode="decimal" value={kcal} onChange={(e) => setKcal(e.currentTarget.value)} />
            </Field>
          </div>
          <Field label={t("common.note")} htmlFor="ex-note">
            <Textarea id="ex-note" rows={2} value={note} onChange={(e) => setNote(e.currentTarget.value)} />
          </Field>
        </form>
        <DialogFooter>
          {session && (
            <Button
              variant="destructive"
              className="sm:mr-auto"
              onClick={() =>
                remove.mutate(session.id, { onSuccess: () => onOpenChange(false), onError: (e) => toast.error(errorText(e)) })
              }
            >
              <Trash2 /> {t("common.delete")}
            </Button>
          )}
          <Button type="submit" form="exercise-form" disabled={save.isPending || !name.trim() || !Number(duration)}>
            {session ? t("common.save") : t("exercise.log")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
