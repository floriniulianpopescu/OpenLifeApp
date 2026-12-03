import { useState } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { TagChip } from "@/components/tasks/tag-chip";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { tagsApi, useTagMutation, useTags, type Tag } from "@/lib/api/tags";
import { t } from "@/i18n";
import { errorText } from "@/i18n/errors";

export function ManageTagsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { data: tags = [] } = useTags();
  const [deleting, setDeleting] = useState<Tag | null>(null);
  const remove = useTagMutation(tagsApi.remove);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("tags.title")}</DialogTitle>
            <DialogDescription>{t("tags.createdFromForm")}</DialogDescription>
          </DialogHeader>
          {tags.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("tags.none")}</p>
          ) : (
            <ul className="divide-y">
              {tags.map((tag) => (
                <li key={tag.id} className="flex min-h-11 items-center justify-between gap-2">
                  <TagChip name={tag.name} color={tag.color} />
                  <Button variant="ghost" size="icon-sm" aria-label={t("tags.deleteNamed", { name: tag.name })} onClick={() => setDeleting(tag)}>
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={t("tags.deleteConfirm", { name: deleting?.name })}
        description={t("tags.deleteDesc")}
        confirmLabel={t("common.delete")}
        destructive
        onConfirm={() =>
          deleting && remove.mutate(deleting.id, { onError: (e) => toast.error(errorText(e)) })
        }
      />
    </>
  );
}
