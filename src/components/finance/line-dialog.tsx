import { useEffect, useMemo, useState } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { moneyInput, parseMoney, type LineInput, type LineUnit, type PurchaseSuggestions } from "@/lib/api/finance";
import { fmtNum, useFoods } from "@/lib/api/nutrition";
import { useInventory } from "@/lib/api/storage";
import { t } from "@/i18n";

const NO_FOOD = "__none__";

/** A receipt line being edited in the transaction form (not saved until the transaction is). */
export type DraftLine = LineInput & { inPantry?: boolean };

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  line: DraftLine | null;
  currency: string;
  suggestions: PurchaseSuggestions | undefined;
  onSave: (line: DraftLine) => void;
  onDelete?: () => void;
}

export function LineDialog({ open, onOpenChange, line, currency, suggestions, onSave, onDelete }: Props) {
  const [name, setName] = useState("");
  const [foodId, setFoodId] = useState(NO_FOOD);
  const [qty, setQty] = useState("1");
  const [unit, setUnit] = useState<LineUnit>("pcs");
  const [price, setPrice] = useState("");
  const [toPantry, setToPantry] = useState(false);
  const [sectionId, setSectionId] = useState<string | null>(null);
  const [pkg, setPkg] = useState("");
  const [expires, setExpires] = useState("");

  const foods = useFoods("");
  const inv = useInventory();
  const isNew = !line?.id;

  // Food sections, shown with their path ("Kitchen › Fridge").
  const foodSections = useMemo(() => {
    const secs = inv.data?.sections ?? [];
    const path = (id: string): string => {
      const s = secs.find((x) => x.id === id);
      return !s ? "" : s.parentId ? `${path(s.parentId)} › ${s.name}` : s.name;
    };
    return secs.filter((s) => s.kind === "food").map((s) => ({ value: s.id, label: path(s.id) }));
  }, [inv.data]);

  useEffect(() => {
    if (!open) return;
    setName(line?.productName ?? "");
    setFoodId(line?.foodId ?? NO_FOOD);
    setQty(line ? fmtNum(line.quantity) : "1");
    setUnit(line?.unit ?? "pcs");
    setPrice(line ? moneyInput(line.totalAmount) : "");
    setToPantry(!!line?.addToPantry);
    setSectionId(line?.addToPantry?.sectionId ?? null);
    setPkg(line?.addToPantry?.packageSize ? fmtNum(line.addToPantry.packageSize) : "");
    setExpires(line?.addToPantry?.expiresOn ?? "");
  }, [open, line]);

  useEffect(() => {
    if (toPantry && !sectionId && foodSections[0]) setSectionId(foodSections[0].value);
  }, [toPantry, sectionId, foodSections]);

  const food = foods.data?.find((f) => f.id === foodId);
  const effectiveUnit: LineUnit = food ? food.baseUnit : unit;
  const foodItems = [
    { value: NO_FOOD, label: t("storage.notLinked") },
    ...(foods.data ?? []).map((f) => ({ value: f.id, label: f.brand ? `${f.name} · ${f.brand}` : f.name })),
  ];

  /** Picking a known product fills in its food link, unit and last price. */
  function pickName(v: string) {
    setName(v);
    const p = suggestions?.products.find((x) => x.name.toLowerCase() === v.trim().toLowerCase());
    if (!p) return;
    if (p.foodId) setFoodId(p.foodId);
    setUnit(p.unit);
    setQty(fmtNum(p.lastQuantity));
    if (!price) setPrice(moneyInput(p.lastTotal));
  }

  function submit() {
    const quantity = Number(qty.replace(",", "."));
    const total = parseMoney(price);
    if (!name.trim()) return toast.error(t("finance.enterProduct"));
    if (!(quantity > 0)) return toast.error(t("finance.enterAmountBought"));
    if (total === null || total < 0) return toast.error(t("finance.enterPrice"));
    if (toPantry && !sectionId) return toast.error(t("finance.createFoodSectionFirst"));
    const packageSize = pkg.trim() ? Number(pkg.replace(",", ".")) : null;
    onSave({
      id: line?.id ?? null,
      productName: name.trim(),
      foodId: foodId === NO_FOOD ? null : foodId,
      quantity,
      unit: effectiveUnit,
      totalAmount: total,
      addToPantry: isNew && toPantry && sectionId ? { sectionId, expiresOn: expires || null, packageSize } : null,
      inPantry: line?.inPantry,
    });
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{line ? t("storage.editItem") : t("finance.addItem")}</DialogTitle>
        </DialogHeader>
        <form
          id="line-form"
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field label={t("finance.product")} htmlFor="line-name">
            <Input id="line-name" list="line-products" value={name} onChange={(e) => pickName(e.currentTarget.value)} autoFocus />
            <datalist id="line-products">
              {suggestions?.products.map((p) => <option key={p.name} value={p.name} />)}
            </datalist>
          </Field>
          <Field label={t("finance.foodOptional")} hint={t("finance.foodLinkHint")}>
            <Select items={foodItems} value={foodId} onValueChange={(v) => v && setFoodId(v)}>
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
          {!food && (
            <ToggleGroup variant="outline" spacing={0} className="w-full" value={[unit]} onValueChange={(v) => v[0] && setUnit(v[0] as LineUnit)}>
              <ToggleGroupItem value="pcs" className="flex-1">{t("units.pieces")}</ToggleGroupItem>
              <ToggleGroupItem value="g" className="flex-1">{t("units.grams")}</ToggleGroupItem>
              <ToggleGroupItem value="ml" className="flex-1">{t("units.millilitres")}</ToggleGroupItem>
            </ToggleGroup>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("common.amountIn", { unit: effectiveUnit === "pcs" ? t("units.pieces").toLowerCase() : effectiveUnit })} htmlFor="line-qty">
              <Input id="line-qty" inputMode="decimal" value={qty} onChange={(e) => setQty(e.currentTarget.value)} />
            </Field>
            <Field label={t("finance.pricePaid", { currency })} htmlFor="line-price">
              <Input id="line-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.currentTarget.value)} />
            </Field>
          </div>

          {isNew ? (
            <div className="flex flex-col gap-3 rounded-lg border p-3">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="line-pantry">{t("finance.addToPantry")}</Label>
                <Switch id="line-pantry" checked={toPantry} onCheckedChange={setToPantry} />
              </div>
              {toPantry &&
                (foodSections.length === 0 ? (
                  <p className="text-xs text-muted-foreground">{t("finance.createFoodSectionFirst")}</p>
                ) : (
                  <>
                    <Select items={foodSections} value={sectionId} onValueChange={(v) => v && setSectionId(v)}>
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {foodSections.map((s) => (
                          <SelectItem key={s.value} value={s.value}>
                            {s.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <div className="grid grid-cols-2 gap-3">
                      <Field label={t("storage.packageSize", { unit: effectiveUnit })} htmlFor="line-pkg" hint={t("common.optional")}>
                        <Input id="line-pkg" inputMode="decimal" value={pkg} onChange={(e) => setPkg(e.currentTarget.value)} />
                      </Field>
                      <Field label={t("storage.expires")} htmlFor="line-exp">
                        <Input id="line-exp" type="date" value={expires} onChange={(e) => setExpires(e.currentTarget.value)} />
                      </Field>
                    </div>
                  </>
                ))}
            </div>
          ) : (
            line?.inPantry && <p className="text-xs text-muted-foreground">{t("finance.alreadyInPantry")}</p>
          )}
        </form>
        <DialogFooter>
          {onDelete && (
            <Button
              variant="destructive"
              className="sm:mr-auto"
              onClick={() => {
                onDelete();
                onOpenChange(false);
              }}
            >
              <Trash2 /> {t("common.remove")}
            </Button>
          )}
          <Button type="submit" form="line-form">
            {line ? t("common.update") : t("common.add")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
