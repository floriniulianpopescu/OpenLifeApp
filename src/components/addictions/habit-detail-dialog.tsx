import { useRef, useState } from "react";
import { Camera, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useNow } from "@/hooks/use-now";
import {
  addictionsApi,
  formatDuration,
  useAddictionsMutation,
  useRelapses,
  useWhys,
  type Habit,
  type Why,
} from "@/lib/api/addictions";
import { prepareImage, storageApi, usePhotoUrl } from "@/lib/api/storage";
import { errorText } from "@/i18n/errors";
import { locale, t } from "@/i18n";

/** Stats, WHYs and relapse history of one habit. */
export function HabitDetailDialog({
  open,
  onOpenChange,
  habit,
  onEdit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  habit: Habit | null;
  onEdit: () => void;
}) {
  const now = useNow().getTime();
  const relapses = useRelapses(open ? (habit?.id ?? null) : null);
  const deleteRelapse = useAddictionsMutation(addictionsApi.deleteRelapse);
  if (!habit) return null;

  const current = now - habit.streakStartAt;
  const best = Math.max(habit.bestStreakMs, current);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {habit.name}
            <Button variant="ghost" size="icon-sm" aria-label={t("addictions.editHabit")} onClick={onEdit}>
              <Pencil />
            </Button>
          </DialogTitle>
          <DialogDescription>
            {t("addictions.trackingSince", { date: new Date(habit.trackingSinceAt).toLocaleDateString(locale(), { day: "numeric", month: "long", year: "numeric" }) })}
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-2">
          <Stat label={t("addictions.currentStreak")} value={formatDuration(current)} />
          <Stat label={t("addictions.bestStreak")} value={formatDuration(best)} />
          <Stat label={t("addictions.averageStreak")} value={habit.averageStreakMs !== null ? formatDuration(habit.averageStreakMs) : "—"} />
          <Stat label={t("addictions.relapses")} value={String(habit.relapseCount)} />
        </div>

        <WhysEditor habitId={habit.id} />

        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">{t("addictions.history")}</h3>
          {(relapses.data ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("addictions.noRelapses")}</p>
          ) : (
            <ul className="divide-y">
              {relapses.data!.map((r) => (
                <li key={r.id} className="flex min-h-11 items-center gap-2 py-1.5">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-sm">
                      {new Date(r.occurredAt).toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short" })}
                    </span>
                    {(r.trigger || r.note) && (
                      <span className="truncate text-xs text-muted-foreground">{[r.trigger, r.note].filter(Boolean).join(" · ")}</span>
                    )}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("addictions.deleteRelapse")}
                    onClick={() => deleteRelapse.mutate(r.id, { onError: (e) => toast.error(errorText(e)) })}
                  >
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </DialogContent>
    </Dialog>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-muted/50 p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-heading text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}

/** Reasons to quit: text with an optional photo. `habitId` null = phone addiction. */
export function WhysEditor({ habitId }: { habitId: string | null }) {
  const whys = useWhys(habitId);
  const [draft, setDraft] = useState("");
  const save = useAddictionsMutation(({ id, text, photoPath }: { id: string | null; text: string; photoPath: string | null }) =>
    addictionsApi.saveWhy(id, { habitId, text, photoPath }),
  );
  const remove = useAddictionsMutation(addictionsApi.deleteWhy);
  const onError = (e: unknown) => toast.error(errorText(e));

  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">{t("addictions.myWhys")}</h3>
      <ul className="flex flex-col gap-2">
        {(whys.data ?? []).map((w) => (
          <WhyRow
            key={w.id}
            why={w}
            onPhoto={(photoPath) => save.mutate({ id: w.id, text: w.text, photoPath }, { onError })}
            onDelete={() => remove.mutate(w.id, { onError })}
          />
        ))}
      </ul>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!draft.trim()) return;
          save.mutate({ id: null, text: draft, photoPath: null }, { onSuccess: () => setDraft(""), onError });
        }}
      >
        <Input placeholder={t("addictions.whyPlaceholder")} value={draft} onChange={(e) => setDraft(e.currentTarget.value)} />
        <Button type="submit" variant="outline" size="icon" aria-label={t("addictions.addReason")} disabled={!draft.trim()}>
          <Plus />
        </Button>
      </form>
    </section>
  );
}

function WhyRow({ why, onPhoto, onDelete }: { why: Why; onPhoto: (path: string | null) => void; onDelete: () => void }) {
  const photo = usePhotoUrl(why.photoPath);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function pick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      onPhoto(await storageApi.savePhoto(await prepareImage(file)));
    } catch (e) {
      toast.error(t("common.photoFailed", { error: errorText(e) }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="flex items-center gap-2 rounded-lg border p-2">
      {photo.data ? (
        <button type="button" aria-label={t("common.removePhoto")} onClick={() => onPhoto(null)}>
          <img src={photo.data} alt="" className="size-12 rounded-md object-cover" />
        </button>
      ) : (
        <Button variant="ghost" size="icon" aria-label={t("common.addPhoto")} disabled={busy} onClick={() => fileRef.current?.click()}>
          <Camera />
        </Button>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          void pick(e.currentTarget.files?.[0]);
          e.currentTarget.value = "";
        }}
      />
      <span className="flex-1 text-sm">{why.text}</span>
      <Button variant="ghost" size="icon-sm" aria-label={t("addictions.deleteReason")} onClick={onDelete}>
        <Trash2 />
      </Button>
    </li>
  );
}
