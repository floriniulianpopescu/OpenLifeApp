import { CornerDownRight } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Section, SectionKind } from "@/lib/api/storage";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  sections: Section[];
  kind: SectionKind;
  /** Sections that can't be chosen (current place, or the moved section's own subtree). */
  exclude: Set<string>;
  /** Offer "Top level" (moving sections only). */
  allowRoot?: boolean;
  onPick: (sectionId: string | null) => void;
}

/** Pick a destination section: same kind only, shown as an indented tree. */
export function MoveDialog({ open, onOpenChange, title, sections, kind, exclude, allowRoot, onPick }: Props) {
  const rows: { section: Section; depth: number }[] = [];
  const walk = (parentId: string | null, depth: number) => {
    for (const s of sections.filter((x) => x.parentId === parentId)) {
      if (s.kind !== kind) continue;
      rows.push({ section: s, depth });
      walk(s.id, depth + 1);
    }
  };
  walk(null, 0);

  const pick = (id: string | null) => {
    onPick(id);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{kind === "food" ? t("storage.onlyFoodSections") : t("storage.onlyGeneralSections")}</DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col">
          {allowRoot && !exclude.has("__root__") && (
            <li>
              <button type="button" className="flex min-h-11 w-full items-center text-sm font-medium" onClick={() => pick(null)}>
                {t("storage.topLevel")}
              </button>
            </li>
          )}
          {rows.map(({ section, depth }) => {
            const disabled = exclude.has(section.id);
            return (
              <li key={section.id}>
                <button
                  type="button"
                  disabled={disabled}
                  className={cn("flex min-h-11 w-full items-center gap-1.5 text-left text-sm", disabled && "opacity-40")}
                  style={{ paddingLeft: depth * 16 }}
                  onClick={() => pick(section.id)}
                >
                  {depth > 0 && <CornerDownRight className="size-3.5 text-muted-foreground" />}
                  {section.name}
                </button>
              </li>
            );
          })}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
