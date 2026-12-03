import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { storageApi, useStorageMutation, type Section, type SectionKind } from "@/lib/api/storage";
import { t } from "@/i18n";
import { errorText } from "@/i18n/errors";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Section to rename/edit; null = create. */
  section: Section | null;
  /** Parent for a new sub-section (its kind is inherited). */
  parent: Section | null;
  /** Kind can only change while the section is empty. */
  canChangeKind: boolean;
}

export function SectionFormDialog({ open, onOpenChange, section, parent, canChangeKind }: Props) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<SectionKind>("food");
  const save = useStorageMutation(() =>
    storageApi.saveSection(section?.id ?? null, {
      parentId: section ? section.parentId : (parent?.id ?? null),
      kind,
      name,
      isPrivate: section?.isPrivate ?? false,
    }),
  );

  useEffect(() => {
    if (!open) return;
    setName(section?.name ?? "");
    setKind(section?.kind ?? parent?.kind ?? "food");
  }, [open, section, parent]);

  const inherits = !!(section ? section.parentId : parent);
  const title = section ? t("storage.editSection") : parent ? t("storage.newSectionIn", { name: parent.name }) : t("storage.newSection");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form
          id="section-form"
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(undefined, { onSuccess: () => onOpenChange(false), onError: (err) => toast.error(errorText(err)) });
          }}
        >
          <Field label={t("common.name")} htmlFor="section-name">
            <Input
              id="section-name"
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
              placeholder={parent ? t("storage.subsectionPlaceholder") : t("storage.sectionPlaceholder")}
              autoFocus
            />
          </Field>
          {!inherits && (
            <Field
              label={t("common.type")}
              hint={
                kind === "food"
                  ? t("storage.foodKindHint")
                  : t("storage.generalKindHint")
              }
            >
              <ToggleGroup
                variant="outline"
                spacing={0}
                className="w-full"
                value={[kind]}
                disabled={!!section && !canChangeKind}
                onValueChange={(v) => v[0] && setKind(v[0] as SectionKind)}
              >
                <ToggleGroupItem value="food" className="flex-1">
                  {t("storage.kinds.food")}
                </ToggleGroupItem>
                <ToggleGroupItem value="general" className="flex-1">
                  {t("storage.kinds.general")}
                </ToggleGroupItem>
              </ToggleGroup>
            </Field>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="section-form" disabled={!name.trim() || save.isPending}>
            {section ? t("common.save") : t("common.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
