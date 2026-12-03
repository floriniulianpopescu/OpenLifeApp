import { useEffect, useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatMoney, unitPrice, usePriceHistory } from "@/lib/api/finance";
import { fmtNum, nutritionApi, unitLabel, useNutritionMutation, type BaseUnit, type Food, type FoodInput } from "@/lib/api/nutrition";
import { errorText } from "@/i18n/errors";
import { locale, t } from "@/i18n";

interface Draft {
  name: string;
  brand: string;
  baseUnit: BaseUnit;
  perQty: string;
  kcal: string;
  proteinG: string;
  carbsG: string;
  fatG: string;
  fiberG: string;
  sugarG: string;
  saltG: string;
  isFavorite: boolean;
  portions: { id: string | null; name: string; qty: string }[];
}

const s = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));
const n = (v: string) => {
  const x = Number(v.replace(",", "."));
  return v.trim() === "" || Number.isNaN(x) ? null : x;
};

function toDraft(f: Food | null, name = ""): Draft {
  return {
    name: f?.name ?? name,
    brand: f?.brand ?? "",
    baseUnit: f?.baseUnit ?? "g",
    perQty: s(f?.perQty ?? 100),
    kcal: s(f?.kcal),
    proteinG: s(f?.proteinG),
    carbsG: s(f?.carbsG),
    fatG: s(f?.fatG),
    fiberG: s(f?.fiberG),
    sugarG: s(f?.sugarG),
    saltG: s(f?.saltG),
    isFavorite: f?.isFavorite ?? false,
    portions: (f?.portions ?? []).map((p) => ({ id: p.id, name: p.name, qty: s(p.qty) })),
  };
}

function toInput(d: Draft): FoodInput {
  return {
    name: d.name,
    brand: d.brand || null,
    baseUnit: d.baseUnit,
    perQty: n(d.perQty) ?? 0,
    kcal: n(d.kcal) ?? 0,
    proteinG: n(d.proteinG) ?? 0,
    carbsG: n(d.carbsG) ?? 0,
    fatG: n(d.fatG) ?? 0,
    fiberG: n(d.fiberG),
    sugarG: n(d.sugarG),
    saltG: n(d.saltG),
    isFavorite: d.isFavorite,
    notes: null,
    portions: d.portions.map((p) => ({ id: p.id, name: p.name, qty: n(p.qty) ?? 0 })),
  };
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Food to edit; null = create. */
  food: Food | null;
  /** Pre-fills the name when creating from a search. */
  initialName?: string;
  onSaved?: (food: Food) => void;
}

export function FoodFormDialog({ open, onOpenChange, food, initialName, onSaved }: Props) {
  const [d, setD] = useState(() => toDraft(food, initialName));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const save = useNutritionMutation((input: FoodInput) => nutritionApi.saveFood(food?.id ?? null, input));
  const remove = useNutritionMutation(nutritionApi.deleteFood);

  useEffect(() => {
    if (open) setD(toDraft(food, initialName));
  }, [open, food, initialName]);

  const unit = d.baseUnit === "pcs" ? t("units.pieces").toLowerCase() : d.baseUnit;

  function submit() {
    save.mutate(toInput(d), {
      onSuccess: (f) => {
        toast.success(food ? t("nutrition.foodUpdated") : t("nutrition.foodAdded"));
        onOpenChange(false);
        onSaved?.(f);
      },
      onError: (e) => toast.error(errorText(e)),
    });
  }

  const num = (key: "kcal" | "proteinG" | "carbsG" | "fatG" | "fiberG" | "sugarG" | "saltG", label: string) => (
    <Field label={label} htmlFor={`food-${key}`}>
      <Input id={`food-${key}`} inputMode="decimal" value={d[key]} onChange={(e) => set(key, e.currentTarget.value)} />
    </Field>
  );

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{food ? t("nutrition.editFood") : t("nutrition.newFood")}</DialogTitle>
          </DialogHeader>
          <form
            id="food-form"
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("common.name")} htmlFor="food-name">
                <Input id="food-name" value={d.name} onChange={(e) => set("name", e.currentTarget.value)} autoFocus />
              </Field>
              <Field label={t("nutrition.brandOptional")} htmlFor="food-brand">
                <Input id="food-brand" value={d.brand} onChange={(e) => set("brand", e.currentTarget.value)} />
              </Field>
            </div>

            <Field label={t("units.measuredIn")}>
              <ToggleGroup
                variant="outline"
                spacing={0}
                className="w-full"
                value={[d.baseUnit]}
                onValueChange={(v) => {
                  const u = v[0] as BaseUnit | undefined;
                  if (!u) return;
                  setD((x) => ({ ...x, baseUnit: u, perQty: u === "pcs" ? "1" : x.perQty === "1" ? "100" : x.perQty }));
                }}
              >
                <ToggleGroupItem value="g" className="flex-1">{t("units.grams")}</ToggleGroupItem>
                <ToggleGroupItem value="ml" className="flex-1">{t("units.millilitres")}</ToggleGroupItem>
                <ToggleGroupItem value="pcs" className="flex-1">{t("units.pieces")}</ToggleGroupItem>
              </ToggleGroup>
            </Field>

            <Field label={t("nutrition.nutritionPer", { unit })} htmlFor="food-per" hint={t("nutrition.nutritionPerHint")}>
              <Input id="food-per" inputMode="decimal" value={d.perQty} onChange={(e) => set("perQty", e.currentTarget.value)} />
            </Field>

            <div className="grid grid-cols-2 gap-3">
              {num("kcal", t("nutrition.fields.kcal"))}
              {num("proteinG", t("nutrition.fields.protein"))}
              {num("carbsG", t("nutrition.fields.carbs"))}
              {num("fatG", t("nutrition.fields.fat"))}
              {num("fiberG", t("nutrition.fields.fiber"))}
              {num("sugarG", t("nutrition.fields.sugar"))}
              {num("saltG", t("nutrition.fields.salt"))}
            </div>

            <div className="flex flex-col gap-2">
              <Label>{t("nutrition.portions")}</Label>
              {d.portions.map((p, i) => (
                <div key={p.id ?? `new-${i}`} className="flex items-center gap-2">
                  <Input
                    aria-label={t("nutrition.portionName")}
                    placeholder={t("nutrition.portionPlaceholder")}
                    value={p.name}
                    onChange={(e) => {
                      const name = e.currentTarget.value;
                      set("portions", d.portions.map((x, j) => (j === i ? { ...x, name } : x)));
                    }}
                  />
                  <Input
                    aria-label={t("nutrition.amountIn", { unit: d.baseUnit })}
                    className="w-24"
                    inputMode="decimal"
                    placeholder={d.baseUnit}
                    value={p.qty}
                    onChange={(e) => {
                      const qty = e.currentTarget.value;
                      set("portions", d.portions.map((x, j) => (j === i ? { ...x, qty } : x)));
                    }}
                  />
                  <span className="w-6 text-xs text-muted-foreground">{d.baseUnit === "pcs" ? "pc" : d.baseUnit}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("nutrition.removePortion")}
                    onClick={() => set("portions", d.portions.filter((_, j) => j !== i))}
                  >
                    <X />
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={() => set("portions", [...d.portions, { id: null, name: "", qty: "" }])}
              >
                <Plus /> {t("nutrition.addPortion")}
              </Button>
            </div>

            {food && <PriceHistory foodId={food.id} />}

            <div className="flex items-center justify-between">
              <Label htmlFor="food-fav">{t("nutrition.favourite")}</Label>
              <Switch id="food-fav" checked={d.isFavorite} onCheckedChange={(v) => set("isFavorite", v)} />
            </div>
          </form>
          <DialogFooter>
            {food && (
              <Button variant="destructive" className="sm:mr-auto" onClick={() => setConfirmDelete(true)}>
                <Trash2 /> {t("common.delete")}
              </Button>
            )}
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" form="food-form" disabled={save.isPending || !d.name.trim()}>
              {food ? t("common.save") : t("nutrition.addFood")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t("common.deleteNamed", { name: food?.name })}
        description={t("nutrition.deleteFoodDesc")}
        confirmLabel={t("common.delete")}
        destructive
        onConfirm={() =>
          food &&
          remove.mutate(food.id, {
            onSuccess: () => onOpenChange(false),
            onError: (e) => toast.error(errorText(e)),
          })
        }
      />
    </>
  );
}

/** Past purchases of this food (from itemised receipts), with comparable unit prices. */
function PriceHistory({ foodId }: { foodId: string }) {
  const prices = usePriceHistory(foodId);
  if (!prices.data?.length) return null;
  const cheapest = prices.data.reduce((a, b) => (b.totalAmount / b.quantity < a.totalAmount / a.quantity ? b : a));
  return (
    <div className="flex flex-col gap-2">
      <Label>{t("finance.pricesPaid")}</Label>
      <ul className="divide-y rounded-lg border px-3 text-sm">
        {prices.data.slice(0, 10).map((p, i) => (
          <li key={i} className="flex min-h-10 items-center gap-2 py-1">
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">{p.store ?? t("finance.unknownStore")}</span>
              <span className="text-xs text-muted-foreground">
                {new Date(p.date).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" })} · {fmtNum(p.quantity)}{" "}
                {unitLabel(p.unit)} · {formatMoney(p.totalAmount, p.currency)}
              </span>
            </span>
            <span className={p === cheapest ? "font-medium text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}>
              {unitPrice(p)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
