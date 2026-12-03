import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/field";
import { RepeatPicker } from "@/components/repeat-picker";
import { TagChip } from "@/components/tasks/tag-chip";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  financeApi,
  formatMoney,
  moneyInput,
  parseMoney,
  useFinanceMutation,
  type DueRecurring,
  type FinanceOverview,
  type Recurring,
  type RecurringInput,
  type TxKind,
} from "@/lib/api/finance";
import { CURRENCIES } from "@/lib/currencies";
import { formatDay, toLocalDate } from "@/lib/date";
import { parseRepeat, toRRule, type Repeat } from "@/lib/rrule";
import { t } from "@/i18n";
import { errorText } from "@/i18n/errors";

/** Define a recurring transaction (rent, subscription, salary…). */
export function RecurringFormDialog({
  open,
  onOpenChange,
  data,
  recurring,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: FinanceOverview;
  recurring: Recurring | null;
}) {
  const accounts = data.accounts.filter((a) => !a.archived);
  const [kind, setKind] = useState<TxKind>("expense");
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState(data.baseCurrency);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [toAccountId, setToAccountId] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [repeat, setRepeat] = useState<Repeat>({ type: "monthly", day: 1 });
  const [start, setStart] = useState(toLocalDate());

  const save = useFinanceMutation((input: RecurringInput) => financeApi.saveRecurring(recurring?.id ?? null, input));
  const remove = useFinanceMutation(financeApi.deleteRecurring);

  useEffect(() => {
    if (!open) return;
    setKind(recurring?.kind ?? "expense");
    setName(recurring?.name ?? "");
    setAmount(recurring ? moneyInput(recurring.amount) : "");
    setCurrency(recurring?.currency ?? accounts[0]?.currency ?? data.baseCurrency);
    setAccountId(recurring?.accountId ?? accounts[0]?.id ?? null);
    setToAccountId(recurring?.toAccountId ?? null);
    setCategoryId(recurring?.categoryId ?? null);
    setRepeat(recurring ? parseRepeat(recurring.rrule) : { type: "monthly", day: new Date().getDate() });
    setStart(recurring?.dtstartOn ?? toLocalDate());
  }, [open, recurring]); // reset each time the dialog opens

  const accountItems = accounts.map((a) => ({ value: a.id, label: `${a.name} (${a.currency})` }));

  function submit() {
    const minor = parseMoney(amount);
    if (!minor || minor <= 0) return toast.error(t("common.enterAmount"));
    if (!accountId) return toast.error(t("finance.addAccountFirst"));
    if (repeat.type === "weekly" && repeat.days.length === 0) return toast.error(t("repeat.pickDay"));
    save.mutate(
      {
        kind,
        name,
        accountId,
        toAccountId: kind === "transfer" ? toAccountId : null,
        categoryId: kind === "transfer" ? null : categoryId,
        amount: minor,
        currency,
        rrule: toRRule(repeat),
        dtstartOn: start,
      },
      { onSuccess: () => onOpenChange(false), onError: (e) => toast.error(errorText(e)) },
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{recurring ? t("finance.editRecurring") : t("finance.newRecurring")}</DialogTitle>
          <DialogDescription>{t("finance.recurringFormDesc")}</DialogDescription>
        </DialogHeader>
        <form
          id="recurring-form"
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <ToggleGroup
            variant="outline"
            spacing={0}
            className="w-full"
            value={[kind]}
            onValueChange={(v) => {
              const k = v[0] as TxKind | undefined;
              if (k) {
                setKind(k);
                setCategoryId(null);
              }
            }}
          >
            <ToggleGroupItem value="expense" className="flex-1">{t("finance.expense")}</ToggleGroupItem>
            <ToggleGroupItem value="income" className="flex-1">{t("finance.income")}</ToggleGroupItem>
            <ToggleGroupItem value="transfer" className="flex-1">{t("finance.transfer")}</ToggleGroupItem>
          </ToggleGroup>
          <Field label={t("common.name")} htmlFor="rec-name">
            <Input id="rec-name" value={name} onChange={(e) => setName(e.currentTarget.value)} placeholder={t("finance.recurringPlaceholder")} autoFocus />
          </Field>
          <div className="grid grid-cols-[1fr_7rem] gap-3">
            <Field label={t("finance.usualAmount")} htmlFor="rec-amount">
              <Input id="rec-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.currentTarget.value)} />
            </Field>
            <Field label={t("finance.currency")}>
              <Select items={CURRENCIES} value={currency} onValueChange={(v) => v && setCurrency(v)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CURRENCIES.map((c) => (
                    <SelectItem key={c.value} value={c.value}>
                      {c.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <div className={kind === "transfer" ? "grid grid-cols-2 gap-3" : ""}>
            <Field label={kind === "transfer" ? t("finance.from") : t("finance.account")}>
              <Select items={accountItems} value={accountId} onValueChange={(v) => v && setAccountId(v)}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder={t("finance.chooseAccount")} />
                </SelectTrigger>
                <SelectContent>
                  {accountItems.map((a) => (
                    <SelectItem key={a.value} value={a.value}>
                      {a.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {kind === "transfer" && (
              <Field label={t("finance.to")}>
                <Select items={accountItems} value={toAccountId} onValueChange={(v) => v && setToAccountId(v)}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder={t("finance.chooseAccount")} />
                  </SelectTrigger>
                  <SelectContent>
                    {accountItems.map((a) => (
                      <SelectItem key={a.value} value={a.value}>
                        {a.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
          </div>
          {kind !== "transfer" && (
            <Field label={t("finance.category")}>
              <div className="flex flex-wrap gap-1.5">
                {data.categories
                  .filter((c) => c.kind === kind)
                  .map((c) => (
                    <button key={c.id} type="button" onClick={() => setCategoryId(c.id)} aria-pressed={categoryId === c.id}>
                      <TagChip name={c.name} color={c.color} selected={categoryId === c.id} className="h-8 px-3 text-sm" />
                    </button>
                  ))}
              </div>
            </Field>
          )}
          <RepeatPicker id="rec" value={repeat} onChange={setRepeat} />
          <Field label={t("finance.firstTime")} htmlFor="rec-start">
            <Input id="rec-start" type="date" value={start} onChange={(e) => setStart(e.currentTarget.value)} />
          </Field>
        </form>
        <DialogFooter>
          {recurring && (
            <Button
              variant="destructive"
              className="sm:mr-auto"
              onClick={() =>
                remove.mutate(recurring.id, { onSuccess: () => onOpenChange(false), onError: (e) => toast.error(errorText(e)) })
              }
            >
              <Trash2 /> {t("common.delete")}
            </Button>
          )}
          <Button type="submit" form="recurring-form" disabled={!name.trim() || save.isPending}>
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Confirm (with an editable amount) or skip one due occurrence. */
export function ConfirmDueDialog({
  open,
  onOpenChange,
  due,
  recurring,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  due: DueRecurring | null;
  recurring: Recurring | null;
}) {
  const [amount, setAmount] = useState("");
  const post = useFinanceMutation(({ id, date, minor }: { id: string; date: string; minor: number }) =>
    financeApi.postRecurring(id, date, minor),
  );
  const skip = useFinanceMutation(({ id, date }: { id: string; date: string }) => financeApi.skipRecurring(id, date));

  useEffect(() => {
    if (open && recurring) setAmount(moneyInput(recurring.amount));
  }, [open, recurring]);

  if (!due || !recurring) return null;
  const opts = { onSuccess: () => onOpenChange(false), onError: (e: unknown) => toast.error(errorText(e)) };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{recurring.name}</DialogTitle>
          <DialogDescription>
            {t("finance.dueUsually", { day: formatDay(due.date, toLocalDate()).toLowerCase(), amount: formatMoney(recurring.amount, recurring.currency) })}
          </DialogDescription>
        </DialogHeader>
        <form
          id="due-form"
          onSubmit={(e) => {
            e.preventDefault();
            const minor = parseMoney(amount);
            if (!minor || minor <= 0) return toast.error(t("common.enterAmount"));
            post.mutate({ id: recurring.id, date: due.date, minor }, opts);
          }}
        >
          <Field label={t("common.amountIn", { unit: recurring.currency })} htmlFor="due-amount">
            <Input id="due-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.currentTarget.value)} autoFocus />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" className="sm:mr-auto" onClick={() => skip.mutate({ id: recurring.id, date: due.date }, opts)}>
            {t("tasks.skipThisTime")}
          </Button>
          <Button type="submit" form="due-form" disabled={post.isPending}>
            {t("finance.addTransaction")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
