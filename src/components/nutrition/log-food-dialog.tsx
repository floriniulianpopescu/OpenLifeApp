import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, Plus, Search, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/field";
import { FoodFormDialog } from "@/components/nutrition/food-form-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  fmtKcal,
  fmtNum,
  meals,
  nutritionApi,
  unitLabel,
  useFoods,
  useNutritionMutation,
  type BaseUnit,
  type Food,
  type LogEntry,
  type Meal,
  type Portion,
  type Totals,
} from "@/lib/api/nutrition";
import { formatStock, useFoodStock } from "@/lib/api/storage";
import { formatDay, toLocalDate } from "@/lib/date";
import { t } from "@/i18n";
import { errorText } from "@/i18n/errors";

const BASE = "__base__";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  date: string;
  meal: Meal;
  /** Edit an existing entry (amount / meal) instead of adding. */
  entry?: LogEntry | null;
}

/** Add: search the food library → pick amount + meal. Edit: amount + meal of an existing entry. */
export function LogFoodDialog({ open, onOpenChange, date, meal: initialMeal, entry }: Props) {
  const [query, setQuery] = useState("");
  const [food, setFood] = useState<Food | null>(null);
  const [unit, setUnit] = useState(BASE);
  const [amount, setAmount] = useState("");
  const [meal, setMeal] = useState<Meal>(initialMeal);
  const [newFood, setNewFood] = useState(false);
  const [fromPantry, setFromPantry] = useState(true);
  const [batchId, setBatchId] = useState<string | null>(null);
  const stock = useFoodStock(!entry ? food?.id : null);
  const batches = stock.data ?? [];

  // Default to the soonest-expiring batch whenever the food (or its stock) changes.
  useEffect(() => {
    setBatchId(batches[0]?.itemId ?? null);
  }, [stock.data]); // batches is derived from stock.data

  const foods = useFoods(open && !entry ? query.trim() : "");
  const allFoods = useFoods(""); // to find portions when editing

  const add = useNutritionMutation(nutritionApi.addLog);
  const update = useNutritionMutation(({ id, qty, portionId, meal }: { id: string; qty: number; portionId: string | null; meal: Meal }) =>
    nutritionApi.updateLog(id, qty, portionId, meal),
  );
  const remove = useNutritionMutation(nutritionApi.deleteLog);

  // Reset on open.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setFromPantry(true);
    setMeal(entry?.meal ?? initialMeal);
    setFood(null);
    if (entry) {
      setUnit(entry.portionId ?? BASE);
      setAmount(fmtNum(entry.portionQty ? entry.qty / entry.portionQty : entry.qty));
    }
  }, [open, entry, initialMeal]);

  // What the amount step works with: the picked food, or (editing) the entry's snapshot.
  const subject = useMemo(() => {
    if (entry) {
      const lib = allFoods.data?.find((f) => f.id === entry.foodId);
      const portions: Portion[] = lib?.portions ?? (entry.portionId && entry.portionName && entry.portionQty
        ? [{ id: entry.portionId, name: entry.portionName, qty: entry.portionQty }]
        : []);
      // Scale from the entry's own values, exactly like the backend does.
      const per: Totals = { kcal: entry.kcal / entry.qty, proteinG: entry.proteinG / entry.qty, carbsG: entry.carbsG / entry.qty, fatG: entry.fatG / entry.qty };
      return { name: entry.foodName, brand: entry.brand, baseUnit: entry.baseUnit, portions, per };
    }
    if (food) {
      const per: Totals = { kcal: food.kcal / food.perQty, proteinG: food.proteinG / food.perQty, carbsG: food.carbsG / food.perQty, fatG: food.fatG / food.perQty };
      return { name: food.name, brand: food.brand, baseUnit: food.baseUnit, portions: food.portions, per };
    }
    return null;
  }, [entry, food, allFoods.data]);

  function pick(f: Food) {
    setFood(f);
    const first = f.portions[0];
    if (first?.id) {
      setUnit(first.id);
      setAmount("1");
    } else {
      setUnit(BASE);
      setAmount(fmtNum(f.perQty));
    }
  }

  const portion = subject?.portions.find((p) => p.id === unit) ?? null;
  const count = Number(amount.replace(",", "."));
  const qty = Number.isFinite(count) && count > 0 ? count * (portion ? portion.qty : 1) : 0;
  const preview = subject && {
    kcal: subject.per.kcal * qty,
    proteinG: subject.per.proteinG * qty,
    carbsG: subject.per.carbsG * qty,
    fatG: subject.per.fatG * qty,
  };

  function submit() {
    if (!qty) return toast.error(t("common.enterAmount"));
    const opts = { onSuccess: () => onOpenChange(false), onError: (e: unknown) => toast.error(errorText(e)) };
    const portionId = portion?.id ?? null;
    if (entry) update.mutate({ id: entry.id, qty, portionId, meal }, opts);
    else if (food) {
      const takeFromItemId = fromPantry && batches.length > 0 ? batchId : null;
      add.mutate({ foodId: food.id, qty, portionId, meal, eatenOn: date, takeFromItemId }, opts);
    }
  }

  const searching = !entry && !food;
  const unitItems = subject
    ? [
        { value: BASE, label: unitLabel(subject.baseUnit as BaseUnit) },
        ...subject.portions.filter((p) => p.id).map((p) => ({ value: p.id!, label: `${p.name} (${fmtNum(p.qty)} ${unitLabel(subject.baseUnit)})` })),
      ]
    : [];

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-1">
              {!entry && food && (
                <Button variant="ghost" size="icon-sm" aria-label={t("nutrition.backToSearch")} onClick={() => setFood(null)}>
                  <ChevronLeft />
                </Button>
              )}
              {entry ? t("nutrition.editEntry") : food ? food.name : t("nutrition.addFood")}
            </DialogTitle>
          </DialogHeader>

          {searching ? (
            <div className="flex flex-col gap-3">
              <div className="relative">
                <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="pl-8"
                  placeholder={t("nutrition.searchFoods")}
                  value={query}
                  onChange={(e) => setQuery(e.currentTarget.value)}
                  autoFocus
                />
              </div>
              <ul className="flex max-h-[50dvh] flex-col divide-y overflow-y-auto">
                {(foods.data ?? []).map((f) => (
                  <li key={f.id}>
                    <button type="button" className="flex min-h-12 w-full items-center gap-2 py-2 text-left" onClick={() => pick(f)}>
                      {f.isFavorite && <Star className="size-3.5 shrink-0 fill-amber-400 text-amber-400" />}
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-sm">{f.name}</span>
                        {f.brand && <span className="truncate text-xs text-muted-foreground">{f.brand}</span>}
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {t("nutrition.kcalPer", { kcal: fmtKcal(f.kcal), qty: fmtNum(f.perQty), unit: unitLabel(f.baseUnit) })}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {foods.data?.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  {query.trim() ? t("nutrition.noMatch", { query: query.trim() }) : t("nutrition.libraryEmpty")}
                </p>
              )}
              <Button variant="outline" onClick={() => setNewFood(true)}>
                <Plus /> {query.trim() ? t("nutrition.createNamed", { name: query.trim() }) : t("nutrition.newFood")}
              </Button>
            </div>
          ) : (
            subject && (
              <form
                id="log-form"
                className="flex flex-col gap-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  submit();
                }}
              >
                {entry && <p className="text-sm font-medium">{subject.name}</p>}
                <div className="grid grid-cols-2 gap-3">
                  <Field label={t("common.amount")} htmlFor="log-amount">
                    <Input id="log-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.currentTarget.value)} autoFocus />
                  </Field>
                  <Field label={t("units.unit")}>
                    <Select items={unitItems} value={unit} onValueChange={(v) => v && setUnit(v)}>
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {unitItems.map((u) => (
                          <SelectItem key={u.value} value={u.value}>
                            {u.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
                <Field label={t("nutrition.meal")}>
                  <Select items={meals()} value={meal} onValueChange={(v) => v && setMeal(v as Meal)}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {meals().map((m) => (
                        <SelectItem key={m.value} value={m.value}>
                          {m.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                {!entry && batches.length > 0 && (
                  <div className="flex flex-col gap-2 rounded-lg border p-3">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="log-pantry">{t("nutrition.takeFromPantry")}</Label>
                      <Switch id="log-pantry" checked={fromPantry} onCheckedChange={setFromPantry} />
                    </div>
                    {fromPantry && (
                      <Select
                        items={batches.map((b) => ({ value: b.itemId, label: batchLabel(b) }))}
                        value={batchId}
                        onValueChange={(v) => v && setBatchId(v)}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {batches.map((b) => (
                            <SelectItem key={b.itemId} value={b.itemId}>
                              {batchLabel(b)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                    {fromPantry && (
                      <p className="text-xs text-muted-foreground">
                        {t("nutrition.takeFromPantryHint")}
                      </p>
                    )}
                  </div>
                )}
                {preview && (
                  <div className="grid grid-cols-4 rounded-lg bg-muted/50 p-3 text-center text-xs">
                    <PreviewStat label="kcal" value={fmtKcal(preview.kcal)} />
                    <PreviewStat label={t("nutrition.protein")} value={`${fmtNum(preview.proteinG)} g`} />
                    <PreviewStat label={t("nutrition.carbs")} value={`${fmtNum(preview.carbsG)} g`} />
                    <PreviewStat label={t("nutrition.fat")} value={`${fmtNum(preview.fatG)} g`} />
                  </div>
                )}
              </form>
            )
          )}

          {!searching && (
            <DialogFooter>
              {entry && (
                <Button
                  variant="destructive"
                  className="sm:mr-auto"
                  onClick={() =>
                    remove.mutate(entry.id, { onSuccess: () => onOpenChange(false), onError: (e) => toast.error(errorText(e)) })
                  }
                >
                  <Trash2 /> {t("common.remove")}
                </Button>
              )}
              <Button type="submit" form="log-form" disabled={!qty || add.isPending || update.isPending}>
                {entry ? t("common.save") : t("common.add")}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
      <FoodFormDialog open={newFood} onOpenChange={setNewFood} food={null} initialName={query.trim()} onSaved={pick} />
    </>
  );
}

function PreviewStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <span className="font-semibold">{value}</span>
      <span className="text-muted-foreground">{label}</span>
    </div>
  );
}

function batchLabel(b: { sectionPath: string; quantity: number; unit: BaseUnit; packageSize: number | null; expiresOn: string | null }) {
  const today = toLocalDate();
  const exp = b.expiresOn ? ` · ${t("storage.expShort", { day: formatDay(b.expiresOn, today).toLowerCase() })}` : "";
  return `${b.sectionPath} · ${formatStock(b)}${exp}`;
}
