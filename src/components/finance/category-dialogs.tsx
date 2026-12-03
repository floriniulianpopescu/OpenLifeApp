import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/field";
import { ColorDot, nextTagColor } from "@/components/tasks/tag-chip";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { financeApi, moneyInput, parseMoney, useFinanceMutation, type Category } from "@/lib/api/finance";
import { errorText } from "@/i18n/errors";
import { locale, t } from "@/i18n";

/** Add, rename and delete income/expense categories. */
export function ManageCategoriesDialog({
  open,
  onOpenChange,
  categories,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  categories: Category[];
}) {
  const [drafts, setDrafts] = useState<Record<"income" | "expense", string>>({ income: "", expense: "" });
  const save = useFinanceMutation(({ id, kind, name, color }: { id: string | null; kind: "income" | "expense"; name: string; color: string | null }) =>
    financeApi.saveCategory(id, { kind, name, color }),
  );
  const remove = useFinanceMutation(financeApi.deleteCategory);
  const onError = (e: unknown) => toast.error(errorText(e));

  const section = (kind: "income" | "expense", title: string) => {
    const list = categories.filter((c) => c.kind === kind);
    return (
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">{title}</h3>
        <ul className="flex flex-col divide-y">
          {list.map((c) => (
            <li key={c.id} className="flex min-h-11 items-center gap-2">
              <ColorDot color={c.color} />
              <Input
                aria-label={t("finance.categoryName")}
                defaultValue={c.name}
                className="h-8 border-transparent px-1 shadow-none"
                onBlur={(e) => {
                  const name = e.currentTarget.value.trim();
                  if (name && name !== c.name) save.mutate({ id: c.id, kind, name, color: c.color }, { onError });
                }}
              />
              <Button variant="ghost" size="icon-sm" aria-label={t("common.deleteNamedShort", { name: c.name })} onClick={() => remove.mutate(c.id, { onError })}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const name = drafts[kind].trim();
            if (!name) return;
            save.mutate(
              { id: null, kind, name, color: nextTagColor(list.length) },
              { onSuccess: () => setDrafts((d) => ({ ...d, [kind]: "" })), onError },
            );
          }}
        >
          <Input
            placeholder={kind === "income" ? t("finance.newIncomeCategory") : t("finance.newExpenseCategory")}
            value={drafts[kind]}
            onChange={(e) => {
              const v = e.currentTarget.value;
              setDrafts((d) => ({ ...d, [kind]: v }));
            }}
          />
          <Button type="submit" variant="outline" size="icon" aria-label={t("finance.addCategory")}>
            <Plus />
          </Button>
        </form>
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("finance.categories")}</DialogTitle>
          <DialogDescription>{t("finance.categoriesDesc")}</DialogDescription>
        </DialogHeader>
        {section("expense", t("finance.expenses"))}
        {section("income", t("finance.income"))}
      </DialogContent>
    </Dialog>
  );
}

/** Monthly budget for one category, effective from `month` onwards. */
export function BudgetDialog({
  open,
  onOpenChange,
  category,
  month,
  current,
  currency,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  category: Category | null;
  month: string;
  current: number | null;
  currency: string;
}) {
  const [value, setValue] = useState("");
  const save = useFinanceMutation((amount: number) => financeApi.setBudget(category!.id, month, amount));

  useEffect(() => {
    if (open) setValue(current ? moneyInput(current) : "");
  }, [open, current]);

  function submit(amount: number) {
    save.mutate(amount, { onSuccess: () => onOpenChange(false), onError: (e) => toast.error(errorText(e)) });
  }

  const monthLabel = new Date(`${month}-01T00:00`).toLocaleDateString(locale(), { month: "long", year: "numeric" });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("finance.budgetTitle", { name: category?.name })}</DialogTitle>
          <DialogDescription>{t("finance.budgetDesc", { month: monthLabel })}</DialogDescription>
        </DialogHeader>
        <form
          id="budget-form"
          onSubmit={(e) => {
            e.preventDefault();
            const minor = parseMoney(value);
            if (minor === null || minor < 0) return toast.error(t("common.enterAmount"));
            submit(minor);
          }}
        >
          <Field label={t("finance.monthlyBudget", { currency })} htmlFor="budget-amount">
            <Input id="budget-amount" inputMode="decimal" value={value} onChange={(e) => setValue(e.currentTarget.value)} autoFocus />
          </Field>
        </form>
        <DialogFooter>
          {current !== null && (
            <Button variant="outline" className="sm:mr-auto" onClick={() => submit(0)}>
              {t("finance.removeBudget")}
            </Button>
          )}
          <Button type="submit" form="budget-form" disabled={save.isPending}>
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
