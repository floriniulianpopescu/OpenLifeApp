import { useState } from "react";
import { Plus, Search, Star } from "lucide-react";
import { FoodFormDialog } from "@/components/nutrition/food-form-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { fmtKcal, fmtNum, unitLabel, useFoods, type Food } from "@/lib/api/nutrition";
import { t } from "@/i18n";

/** Browse, add and edit foods in the personal library. */
export function FoodLibraryDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<{ food: Food | null } | null>(null);
  const foods = useFoods(open ? query.trim() : "");

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("nutrition.myFoods")}</DialogTitle>
          </DialogHeader>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-8" placeholder={t("common.search")} value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
            </div>
            <Button size="icon" aria-label={t("nutrition.newFood")} onClick={() => setEditing({ food: null })}>
              <Plus />
            </Button>
          </div>
          <ul className="flex flex-col divide-y">
            {(foods.data ?? []).map((f) => (
              <li key={f.id}>
                <button type="button" className="flex min-h-12 w-full items-center gap-2 py-2 text-left" onClick={() => setEditing({ food: f })}>
                  {f.isFavorite && <Star className="size-3.5 shrink-0 fill-amber-400 text-amber-400" aria-label={t("nutrition.favourite")} />}
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm">{f.name}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {[f.brand, f.portions.map((p) => p.name).join(", ")].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {t("nutrition.kcalPer", { kcal: fmtKcal(f.kcal), qty: fmtNum(f.perQty), unit: unitLabel(f.baseUnit) })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {foods.data?.length === 0 && <p className="text-sm text-muted-foreground">{t("nutrition.noFoods")}</p>}
        </DialogContent>
      </Dialog>
      <FoodFormDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        food={editing?.food ?? null}
        initialName={query.trim()}
      />
    </>
  );
}
