import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Field } from "@/components/field";
import { ColorDot, TAG_COLORS } from "@/components/tasks/tag-chip";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  addictionsApi,
  fromDateTimeLocal,
  toDateTimeLocal,
  useAddictionsMutation,
  type Habit,
} from "@/lib/api/addictions";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";
import { errorText } from "@/i18n/errors";

/** Create or edit a habit you're quitting. */
export function HabitFormDialog({
  open,
  onOpenChange,
  habit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  habit: Habit | null;
}) {
  const [name, setName] = useState("");
  const [since, setSince] = useState("");
  const [color, setColor] = useState<string | null>("rose");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const save = useAddictionsMutation(() =>
    addictionsApi.saveHabit(habit?.id ?? null, { name, color, trackingSinceAt: fromDateTimeLocal(since) }),
  );
  const remove = useAddictionsMutation(addictionsApi.deleteHabit);

  useEffect(() => {
    if (!open) return;
    setName(habit?.name ?? "");
    setSince(toDateTimeLocal(habit?.trackingSinceAt ?? Date.now()));
    setColor(habit?.color ?? "rose");
  }, [open, habit]);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{habit ? t("addictions.editHabit") : t("addictions.track")}</DialogTitle>
          </DialogHeader>
          <form
            id="habit-form"
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate(undefined, { onSuccess: () => onOpenChange(false), onError: (err) => toast.error(errorText(err)) });
            }}
          >
            <Field label={t("addictions.whatQuitting")} htmlFor="habit-name">
              <Input id="habit-name" value={name} onChange={(e) => setName(e.currentTarget.value)} placeholder={t("addictions.habitPlaceholder")} autoFocus />
            </Field>
            <Field label={t("addictions.cleanSince")} htmlFor="habit-since" hint={t("addictions.cleanSinceHint")}>
              <Input id="habit-since" type="datetime-local" value={since} max={toDateTimeLocal(Date.now())} onChange={(e) => setSince(e.currentTarget.value)} />
            </Field>
            <Field label={t("common.colour")}>
              <div className="flex flex-wrap gap-2">
                {Object.keys(TAG_COLORS).map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={t(`colors.${c}` as "colors.sky")}
                    aria-pressed={color === c}
                    onClick={() => setColor(c)}
                    className={cn("flex size-8 items-center justify-center rounded-full border", color === c && "ring-2 ring-ring")}
                  >
                    <ColorDot color={c} className="size-4" />
                  </button>
                ))}
              </div>
            </Field>
          </form>
          <DialogFooter>
            {habit && (
              <Button variant="destructive" className="sm:mr-auto" onClick={() => setConfirmDelete(true)}>
                <Trash2 /> {t("common.delete")}
              </Button>
            )}
            <Button type="submit" form="habit-form" disabled={!name.trim() || !since || save.isPending}>
              {habit ? t("common.save") : t("addictions.startTracking")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t("addictions.stopTracking", { name: habit?.name })}
        description={t("addictions.stopTrackingDesc")}
        confirmLabel={t("common.delete")}
        destructive
        onConfirm={() =>
          habit && remove.mutate(habit.id, { onSuccess: () => onOpenChange(false), onError: (e) => toast.error(errorText(e)) })
        }
      />
    </>
  );
}

/** Log a relapse (when, optional trigger and note). */
export function RelapseDialog({
  open,
  onOpenChange,
  habit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  habit: Habit | null;
}) {
  const [when, setWhen] = useState("");
  const [trigger, setTrigger] = useState("");
  const [note, setNote] = useState("");
  const add = useAddictionsMutation(() =>
    addictionsApi.addRelapse(habit!.id, { occurredAt: fromDateTimeLocal(when), trigger: trigger || null, note: note || null }),
  );

  useEffect(() => {
    if (!open) return;
    setWhen(toDateTimeLocal(Date.now()));
    setTrigger("");
    setNote("");
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("addictions.logRelapseTitle", { name: habit?.name })}</DialogTitle>
          <DialogDescription>{t("addictions.logRelapseDesc")}</DialogDescription>
        </DialogHeader>
        <form
          id="relapse-form"
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate(undefined, { onSuccess: () => onOpenChange(false), onError: (err) => toast.error(errorText(err)) });
          }}
        >
          <Field label={t("addictions.when")} htmlFor="relapse-when">
            <Input id="relapse-when" type="datetime-local" value={when} max={toDateTimeLocal(Date.now())} onChange={(e) => setWhen(e.currentTarget.value)} />
          </Field>
          <Field label={t("addictions.trigger")} htmlFor="relapse-trigger" hint={t("addictions.triggerHint")}>
            <Input id="relapse-trigger" value={trigger} onChange={(e) => setTrigger(e.currentTarget.value)} />
          </Field>
          <Field label={t("common.noteOptional")} htmlFor="relapse-note">
            <Textarea id="relapse-note" rows={2} value={note} onChange={(e) => setNote(e.currentTarget.value)} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="relapse-form" disabled={!when || add.isPending}>
            {t("addictions.logRelapse")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
