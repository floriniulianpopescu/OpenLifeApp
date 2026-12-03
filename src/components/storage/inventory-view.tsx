import { useMemo, useState } from "react";
import {
  ChevronRight,
  CopyPlus,
  EllipsisVertical,
  FolderInput,
  FolderPlus,
  Minus,
  Package,
  Pencil,
  Plus,
  Refrigerator,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ItemFormDialog } from "@/components/storage/item-form-dialog";
import { MoveDialog } from "@/components/storage/move-dialog";
import { SectionFormDialog } from "@/components/storage/section-form-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useNow } from "@/hooks/use-now";
import {
  expiryState,
  formatStock,
  isLow,
  storageApi,
  useInventory,
  usePhotoUrl,
  useStorageMutation,
  type Item,
  type MoveReason,
  type Section,
} from "@/lib/api/storage";
import { formatDay, toLocalDate } from "@/lib/date";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";
import { errorText } from "@/i18n/errors";

const EXPANDED_KEY = "storage.expanded";

function loadExpanded(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(EXPANDED_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}

type Dialogs =
  | { type: "section"; section: Section | null; parent: Section | null }
  | { type: "item"; section: Section; item: Item | null; template?: Partial<Item> }
  | { type: "move-item"; item: Item }
  | { type: "move-section"; section: Section }
  | { type: "delete-section"; section: Section }
  | null;

export function InventoryView() {
  const inv = useInventory();
  const today = toLocalDate(useNow());
  const [expanded, setExpanded] = useState(loadExpanded);
  const [dialog, setDialog] = useState<Dialogs>(null);

  const adjust = useStorageMutation(({ id, delta, reason }: { id: string; delta: number; reason: MoveReason }) =>
    storageApi.adjustItem(id, delta, reason),
  );
  const removeItem = useStorageMutation(storageApi.deleteItem);
  const moveItem = useStorageMutation(({ id, to }: { id: string; to: string }) => storageApi.moveItem(id, to));
  const moveSection = useStorageMutation(({ id, to }: { id: string; to: string | null }) => storageApi.moveSection(id, to));
  const removeSection = useStorageMutation(storageApi.deleteSection);

  const sections = inv.data?.sections ?? [];
  const items = inv.data?.items ?? [];
  const byId = useMemo(() => new Map(sections.map((s) => [s.id, s])), [sections]);
  const childrenOf = (id: string | null) => sections.filter((s) => s.parentId === id);
  const itemsOf = (id: string) => items.filter((i) => i.sectionId === id);
  const subtreeIds = (id: string): string[] => [id, ...childrenOf(id).flatMap((c) => subtreeIds(c.id))];
  const countIn = (id: string) => {
    const ids = new Set(subtreeIds(id));
    return items.filter((i) => ids.has(i.sectionId)).length;
  };
  const pathOf = (sectionId: string): string => {
    const s = byId.get(sectionId);
    if (!s) return "";
    return s.parentId ? `${pathOf(s.parentId)} › ${s.name}` : s.name;
  };

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        localStorage.setItem(EXPANDED_KEY, JSON.stringify([...next]));
      } catch {
        /* per-device convenience only */
      }
      return next;
    });
  }

  const onError = (e: unknown) => toast.error(errorText(e));
  const itemActions = {
    edit: (item: Item) => setDialog({ type: "item", section: byId.get(item.sectionId)!, item }),
    adjust: (item: Item, delta: number, reason: MoveReason) => adjust.mutate({ id: item.id, delta, reason }, { onError }),
    addBatch: (item: Item) =>
      setDialog({
        type: "item",
        section: byId.get(item.sectionId)!,
        item: null,
        template: { name: item.name, foodId: item.foodId, unit: item.unit, packageSize: item.packageSize, minQuantity: item.minQuantity, quantity: item.packageSize ?? 1 },
      }),
    move: (item: Item) => setDialog({ type: "move-item", item }),
    remove: (item: Item) =>
      removeItem.mutate(item.id, { onSuccess: () => toast.success(t("common.deletedNamed", { name: item.name })), onError }),
  };

  // Needs attention: expired / expiring soon (food) and low stock.
  const attention = items
    .map((i) => ({ item: i, exp: expiryState(i.expiresOn, today), low: isLow(i) }))
    .filter((x) => (x.item.quantity > 0 && (x.exp === "expired" || x.exp === "soon")) || x.low)
    .sort((a, b) => (a.item.expiresOn ?? "9999").localeCompare(b.item.expiresOn ?? "9999"));

  function renderSection(section: Section, depth: number) {
    const open = expanded.has(section.id);
    const kids = childrenOf(section.id);
    const own = itemsOf(section.id);
    const Icon = section.kind === "food" ? Refrigerator : Package;
    return (
      <li key={section.id}>
        <div className="flex min-h-12 items-center gap-1" style={{ paddingLeft: depth * 16 }}>
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-2 py-2 text-left"
            aria-expanded={open}
            onClick={() => toggle(section.id)}
          >
            <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
            <Icon className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate text-sm font-medium">{section.name}</span>
            <Badge variant="secondary" className="ml-1">
              {countIn(section.id)}
            </Badge>
          </button>
          <Menu label={t("common.actionsFor", { name: section.name })}>
            <DropdownMenuItem onClick={() => setDialog({ type: "item", section, item: null })}>
              <Plus /> {t("storage.addItem")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setDialog({ type: "section", section: null, parent: section })}>
              <FolderPlus /> {t("storage.addSectionInside")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setDialog({ type: "section", section, parent: null })}>
              <Pencil /> {t("common.edit")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setDialog({ type: "move-section", section })}>
              <FolderInput /> {t("common.move")}
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={() => setDialog({ type: "delete-section", section })}>
              <Trash2 /> {t("common.delete")}
            </DropdownMenuItem>
          </Menu>
        </div>
        {open && (
          <ul>
            {kids.map((k) => renderSection(k, depth + 1))}
            {own.map((item) => (
              <ItemRow key={item.id} item={item} isFood={section.kind === "food"} depth={depth + 1} today={today} actions={itemActions} />
            ))}
            {kids.length === 0 && own.length === 0 && (
              <li className="py-2 text-xs text-muted-foreground" style={{ paddingLeft: (depth + 1) * 16 + 24 }}>
                {t("storage.empty")}{" "}
                <button type="button" className="underline" onClick={() => setDialog({ type: "item", section, item: null })}>
                  {t("storage.addAnItem")}
                </button>
              </li>
            )}
          </ul>
        )}
      </li>
    );
  }

  const roots = childrenOf(null);
  const deleting = dialog?.type === "delete-section" ? dialog.section : null;

  return (
    <div className="flex flex-col gap-4">
      {attention.length > 0 && (
        <Card size="sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TriangleAlert className="size-4 text-amber-500" /> {t("storage.needsAttention")}
            </CardTitle>
            <CardDescription>{t("storage.needsAttentionDesc")}</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y">
              {attention.map(({ item }) => (
                <li key={item.id}>
                  <button type="button" className="flex min-h-11 w-full items-center gap-2 py-1.5 text-left" onClick={() => itemActions.edit(item)}>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm">{item.name}</span>
                      <span className="truncate text-xs text-muted-foreground">{pathOf(item.sectionId)}</span>
                    </span>
                    <ItemBadges item={item} today={today} />
                  </button>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t("storage.sections")}</CardTitle>
        </CardHeader>
        <CardContent>
          {roots.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("storage.sectionsEmpty")}
            </p>
          ) : (
            <ul className="divide-y">{roots.map((s) => renderSection(s, 0))}</ul>
          )}
          <Button variant="outline" className="mt-3 w-full" onClick={() => setDialog({ type: "section", section: null, parent: null })}>
            <FolderPlus /> {t("storage.newSection")}
          </Button>
        </CardContent>
      </Card>

      {/* ---------- dialogs ---------- */}
      <SectionFormDialog
        open={dialog?.type === "section"}
        onOpenChange={(o) => !o && setDialog(null)}
        section={dialog?.type === "section" ? dialog.section : null}
        parent={dialog?.type === "section" ? dialog.parent : null}
        canChangeKind={dialog?.type === "section" && !!dialog.section && countIn(dialog.section.id) === 0 && childrenOf(dialog.section.id).length === 0}
      />
      {dialog?.type === "item" && (
        <ItemFormDialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          section={dialog.section}
          item={dialog.item}
          template={dialog.template}
        />
      )}
      <MoveDialog
        open={dialog?.type === "move-item"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={dialog?.type === "move-item" ? t("common.moveNamed", { name: dialog.item.name }) : ""}
        sections={sections}
        kind={dialog?.type === "move-item" ? byId.get(dialog.item.sectionId)?.kind ?? "food" : "food"}
        exclude={new Set(dialog?.type === "move-item" ? [dialog.item.sectionId] : [])}
        onPick={(to) => dialog?.type === "move-item" && to && moveItem.mutate({ id: dialog.item.id, to }, { onError })}
      />
      <MoveDialog
        open={dialog?.type === "move-section"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={dialog?.type === "move-section" ? t("common.moveNamed", { name: dialog.section.name }) : ""}
        sections={sections}
        kind={dialog?.type === "move-section" ? dialog.section.kind : "food"}
        exclude={
          new Set(
            dialog?.type === "move-section"
              ? [...subtreeIds(dialog.section.id), dialog.section.parentId ?? "__root__"]
              : [],
          )
        }
        allowRoot
        onPick={(to) => dialog?.type === "move-section" && moveSection.mutate({ id: dialog.section.id, to }, { onError })}
      />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDialog(null)}
        title={t("common.deleteNamed", { name: deleting?.name })}
        description={deleting ? t("storage.deleteSectionDesc", { count: countIn(deleting.id) }) : undefined}
        confirmLabel={t("common.delete")}
        destructive
        onConfirm={() => deleting && removeSection.mutate(deleting.id, { onError })}
      />
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------- */

interface ItemActions {
  edit: (i: Item) => void;
  adjust: (i: Item, delta: number, reason: MoveReason) => void;
  addBatch: (i: Item) => void;
  move: (i: Item) => void;
  remove: (i: Item) => void;
}

function ItemRow({
  item,
  isFood,
  depth,
  today,
  actions,
}: {
  item: Item;
  isFood: boolean;
  depth: number;
  today: string;
  actions: ItemActions;
}) {
  const photo = usePhotoUrl(item.photoPath);
  // One "step" = a package, or 1 piece; g/ml without packages are edited in the form.
  const step = item.packageSize ?? (item.unit === "pcs" ? 1 : null);

  return (
    <li className="flex min-h-12 items-center gap-2" style={{ paddingLeft: depth * 16 + 24 }}>
      <button type="button" className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left" onClick={() => actions.edit(item)}>
        {photo.data && <img src={photo.data} alt="" className="size-9 shrink-0 rounded-md object-cover" />}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className={cn("truncate text-sm", item.quantity === 0 && "text-muted-foreground line-through")}>{item.name}</span>
          <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            {formatStock(item)}
            <ItemBadges item={item} today={today} />
          </span>
        </span>
      </button>
      <Menu label={t("common.actionsFor", { name: item.name })}>
        {step !== null && (
          <>
            <DropdownMenuItem disabled={item.quantity <= 0} onClick={() => actions.adjust(item, -step, "used")}>
              <Minus /> {item.packageSize ? t("storage.useOnePackage") : t("storage.useOne")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => actions.adjust(item, step, "purchase")}>
              <Plus /> {item.packageSize ? t("storage.addOnePackage") : t("storage.addOne")}
            </DropdownMenuItem>
          </>
        )}
        {isFood && (
          <>
            <DropdownMenuItem onClick={() => actions.addBatch(item)}>
              <CopyPlus /> {t("storage.addBatch")}
            </DropdownMenuItem>
            {item.quantity > 0 && item.expiresOn && (
              <DropdownMenuItem onClick={() => actions.adjust(item, -item.quantity, "expired")}>
                <TriangleAlert /> {t("storage.throwAway")}
              </DropdownMenuItem>
            )}
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => actions.edit(item)}>
          <Pencil /> {t("common.edit")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => actions.move(item)}>
          <FolderInput /> {t("common.move")}
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={() => actions.remove(item)}>
          <Trash2 /> {t("common.delete")}
        </DropdownMenuItem>
      </Menu>
    </li>
  );
}

function ItemBadges({ item, today }: { item: Item; today: string }) {
  const exp = item.quantity > 0 ? expiryState(item.expiresOn, today) : null;
  return (
    <>
      {exp === "expired" && <Badge variant="destructive">{t("storage.expired", { day: formatDay(item.expiresOn!, today).toLowerCase() })}</Badge>}
      {exp === "soon" && (
        <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-300">
          {t("storage.expiresOn", { day: formatDay(item.expiresOn!, today).toLowerCase() })}
        </Badge>
      )}
      {exp === "ok" && <Badge variant="outline">{t("storage.expShort", { day: formatDay(item.expiresOn!, today) })}</Badge>}
      {isLow(item) && <Badge variant="secondary">{t("storage.low")}</Badge>}
    </>
  );
}

function Menu({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={label} />}>
        <EllipsisVertical />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}
