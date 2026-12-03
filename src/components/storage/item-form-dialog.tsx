import { useEffect, useRef, useState } from "react";
import { Camera, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { fmtNum, unitLabel, useFoods, type BaseUnit } from "@/lib/api/nutrition";
import {
  prepareImage,
  storageApi,
  usePhotoUrl,
  useStorageMutation,
  type Item,
  type ItemInput,
  type Section,
} from "@/lib/api/storage";
import { t } from "@/i18n";
import { errorText } from "@/i18n/errors";

const NO_FOOD = "__none__";

interface Draft {
  name: string;
  foodId: string;
  unit: BaseUnit;
  packageSize: string;
  amount: string; // packages if packageSize is set, else total in unit
  minAmount: string; // same unit as `amount`
  expiresOn: string;
  notes: string;
  photoPath: string | null;
}

const num = (v: string) => {
  const x = Number(v.replace(",", "."));
  return v.trim() === "" || Number.isNaN(x) ? null : x;
};

function toDraft(item: Partial<Item> | null): Draft {
  const pkg = item?.packageSize ?? null;
  const inUnits = (q: number | null | undefined) => (q == null ? "" : fmtNum(pkg ? q / pkg : q));
  return {
    name: item?.name ?? "",
    foodId: item?.foodId ?? NO_FOOD,
    unit: item?.unit ?? "pcs",
    packageSize: pkg ? fmtNum(pkg) : "",
    amount: inUnits(item?.quantity ?? 1) || "1",
    minAmount: inUnits(item?.minQuantity),
    expiresOn: item?.expiresOn ?? "",
    notes: item?.notes ?? "",
    photoPath: item?.photoPath ?? null,
  };
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  section: Section;
  /** Item to edit; null = create. */
  item: Item | null;
  /** Pre-fill a new item (e.g. "add another batch"). */
  template?: Partial<Item> | null;
}

export function ItemFormDialog({ open, onOpenChange, section, item, template }: Props) {
  const isFood = section.kind === "food";
  const [d, setD] = useState<Draft>(() => toDraft(item ?? template ?? null));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));

  const foods = useFoods("");
  const photo = usePhotoUrl(d.photoPath);
  const save = useStorageMutation((input: ItemInput) => storageApi.saveItem(item?.id ?? null, input));
  const remove = useStorageMutation(storageApi.deleteItem);

  useEffect(() => {
    if (open) setD(toDraft(item ?? template ?? null));
  }, [open, item, template]);

  const food = foods.data?.find((f) => f.id === d.foodId) ?? null;
  const unit: BaseUnit = !isFood ? "pcs" : food ? food.baseUnit : d.unit;
  const pkg = isFood ? num(d.packageSize) : null;
  const uLabel = unitLabel(unit);
  const foodItems = [
    { value: NO_FOOD, label: t("storage.notLinked") },
    ...(foods.data ?? []).map((f) => ({ value: f.id, label: f.brand ? `${f.name} · ${f.brand}` : f.name })),
  ];

  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      set("photoPath", await storageApi.savePhoto(await prepareImage(file)));
    } catch (e) {
      toast.error(t("common.photoFailed", { error: errorText(e) }));
    } finally {
      setUploading(false);
    }
  }

  function submit() {
    const amount = num(d.amount) ?? 0;
    const min = num(d.minAmount);
    const factor = pkg ?? 1;
    save.mutate(
      {
        sectionId: item?.sectionId ?? section.id,
        name: d.name,
        foodId: isFood && d.foodId !== NO_FOOD ? d.foodId : null,
        quantity: amount * factor,
        unit,
        packageSize: pkg,
        minQuantity: min === null ? null : min * factor,
        expiresOn: isFood && d.expiresOn ? d.expiresOn : null,
        photoPath: d.photoPath,
        notes: d.notes || null,
      },
      {
        onSuccess: () => {
          toast.success(item ? t("storage.itemUpdated") : t("storage.itemAdded"));
          onOpenChange(false);
        },
        onError: (e) => toast.error(errorText(e)),
      },
    );
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{item ? t("storage.editItem") : t("storage.addTo", { name: section.name })}</DialogTitle>
          </DialogHeader>
          <form
            id="item-form"
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            {isFood && (
              <Field label={t("storage.food")} hint={t("storage.foodLinkHint")}>
                <Select
                  items={foodItems}
                  value={d.foodId}
                  onValueChange={(v) => {
                    if (!v) return;
                    const f = foods.data?.find((x) => x.id === v);
                    setD((x) => ({ ...x, foodId: v, name: x.name || f?.name || "" }));
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {foodItems.map((f) => (
                      <SelectItem key={f.value} value={f.value}>
                        {f.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}

            <Field label={t("common.name")} htmlFor="item-name">
              <Input id="item-name" value={d.name} onChange={(e) => set("name", e.currentTarget.value)} />
            </Field>

            {isFood && !food && (
              <Field label={t("units.measuredIn")}>
                <ToggleGroup
                  variant="outline"
                  spacing={0}
                  className="w-full"
                  value={[d.unit]}
                  onValueChange={(v) => v[0] && set("unit", v[0] as BaseUnit)}
                >
                  <ToggleGroupItem value="g" className="flex-1">{t("units.grams")}</ToggleGroupItem>
                  <ToggleGroupItem value="ml" className="flex-1">{t("units.millilitres")}</ToggleGroupItem>
                  <ToggleGroupItem value="pcs" className="flex-1">{t("units.pieces")}</ToggleGroupItem>
                </ToggleGroup>
              </Field>
            )}

            <div className="grid grid-cols-2 gap-3">
              {isFood && (
                <Field label={t("storage.packageSize", { unit: uLabel })} htmlFor="item-pkg" hint={t("storage.packageSizeHint")}>
                  <Input id="item-pkg" inputMode="decimal" value={d.packageSize} onChange={(e) => set("packageSize", e.currentTarget.value)} />
                </Field>
              )}
              <Field label={pkg ? t("storage.packages") : isFood ? t("storage.amountUnit", { unit: uLabel }) : t("storage.quantity")} htmlFor="item-amount">
                <Input id="item-amount" inputMode="decimal" value={d.amount} onChange={(e) => set("amount", e.currentTarget.value)} />
              </Field>
              <Field label={pkg ? t("storage.lowStockPackages") : t("storage.lowStock")} htmlFor="item-min" hint={t("common.optional")}>
                <Input id="item-min" inputMode="decimal" value={d.minAmount} onChange={(e) => set("minAmount", e.currentTarget.value)} />
              </Field>
              {isFood && (
                <Field label={t("storage.expires")} htmlFor="item-exp">
                  <Input id="item-exp" type="date" value={d.expiresOn} onChange={(e) => set("expiresOn", e.currentTarget.value)} />
                </Field>
              )}
            </div>

            <Field label={t("common.photo")}>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  void pickPhoto(e.currentTarget.files?.[0]);
                  e.currentTarget.value = "";
                }}
              />
              {d.photoPath && photo.data ? (
                <div className="relative w-fit">
                  <img src={photo.data} alt="" className="max-h-48 rounded-lg object-cover" />
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon-sm"
                    className="absolute top-1 right-1"
                    aria-label={t("common.removePhoto")}
                    onClick={() => set("photoPath", null)}
                  >
                    <X />
                  </Button>
                </div>
              ) : (
                <Button type="button" variant="outline" className="w-full" disabled={uploading} onClick={() => fileRef.current?.click()}>
                  <Camera /> {uploading ? t("common.adding") : t("common.addPhoto")}
                </Button>
              )}
            </Field>

            <Field label={t("common.notes")} htmlFor="item-notes">
              <Textarea id="item-notes" rows={2} value={d.notes} onChange={(e) => set("notes", e.currentTarget.value)} />
            </Field>
          </form>
          <DialogFooter>
            {item && (
              <Button variant="destructive" className="sm:mr-auto" onClick={() => setConfirmDelete(true)}>
                <Trash2 /> {t("common.delete")}
              </Button>
            )}
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" form="item-form" disabled={!d.name.trim() || save.isPending || uploading}>
              {item ? t("common.save") : t("common.add")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t("common.deleteNamed", { name: item?.name })}
        confirmLabel={t("common.delete")}
        destructive
        onConfirm={() =>
          item && remove.mutate(item.id, { onSuccess: () => onOpenChange(false), onError: (e) => toast.error(errorText(e)) })
        }
      />
    </>
  );
}
