import { useEffect, useState } from "react";
import { Plus, ShoppingBasket, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/field";
import { LineDialog, type DraftLine } from "@/components/finance/line-dialog";
import { TagChip } from "@/components/tasks/tag-chip";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  financeApi,
  formatMoney,
  moneyInput,
  parseMoney,
  useFinanceMutation,
  type FinanceOverview,
  type Transaction,
  type TxInput,
  type TxKind,
  usePurchaseSuggestions,
} from "@/lib/api/finance";
import { fmtNum, unitLabel } from "@/lib/api/nutrition";
import { CURRENCIES } from "@/lib/currencies";
import { t } from "@/i18n";
import { errorText } from "@/i18n/errors";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: FinanceOverview;
  /** Transaction to edit; null = new. */
  tx: Transaction | null;
  defaultDate: string;
}

export function TransactionFormDialog({ open, onOpenChange, data, tx, defaultDate }: Props) {
  const accounts = data.accounts.filter((a) => !a.archived || a.id === tx?.accountId || a.id === tx?.toAccountId);
  const [kind, setKind] = useState<TxKind>("expense");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState(data.baseCurrency);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [toAccountId, setToAccountId] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [date, setDate] = useState(defaultDate);
  const [note, setNote] = useState("");
  const [rate, setRate] = useState("");
  const [received, setReceived] = useState("");
  const [store, setStore] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [editingLine, setEditingLine] = useState<{ index: number | null } | null>(null);
  const suggestions = usePurchaseSuggestions(open);

  const save = useFinanceMutation((input: TxInput) => financeApi.saveTx(tx?.id ?? null, input));
  const remove = useFinanceMutation(financeApi.deleteTx);

  useEffect(() => {
    if (!open) return;
    const first = accounts[0];
    setKind(tx?.kind ?? "expense");
    setAmount(tx ? moneyInput(tx.amount) : "");
    setCurrency(tx?.currency ?? first?.currency ?? data.baseCurrency);
    setAccountId(tx?.accountId ?? first?.id ?? null);
    setToAccountId(tx?.toAccountId ?? accounts.find((a) => a.id !== first?.id)?.id ?? null);
    setCategoryId(tx?.categoryId ?? null);
    setDate(tx?.occurredOn ?? defaultDate);
    setNote(tx?.note ?? "");
    setRate(tx?.fxSource === "manual" && tx.fxRate ? tx.fxRate : "");
    setReceived(tx?.toAccountAmount && tx.kind === "transfer" ? moneyInput(tx.toAccountAmount) : "");
    setStore(tx?.storeName ?? "");
    setLines(
      (tx?.lines ?? []).map((l) => ({ ...l, addToPantry: null, inPantry: !!l.storageItemId })),
    );
  }, [open, tx]); // reset each time the dialog opens (or switches transaction)

  const account = accounts.find((a) => a.id === accountId);
  const toAccount = accounts.find((a) => a.id === toAccountId);
  const categories = data.categories.filter((c) => c.kind === kind);
  const accountItems = accounts.map((a) => ({ value: a.id, label: `${a.name} (${a.currency})` }));
  const crossCurrencyTransfer = kind === "transfer" && account && toAccount && account.currency !== toAccount.currency;

  function changeAccount(id: string) {
    const next = accounts.find((a) => a.id === id);
    // Follow the account's currency unless a different one was chosen on purpose.
    if (next && (!account || currency === account.currency)) setCurrency(next.currency);
    setAccountId(id);
  }

  const itemised = kind === "expense" && lines.length > 0;
  const linesTotal = lines.reduce((s, l) => s + l.totalAmount, 0);

  function submit() {
    const minor = itemised ? linesTotal : parseMoney(amount);
    if (!minor || minor <= 0) return toast.error(t("common.enterAmount"));
    if (!accountId) return toast.error(t("finance.addAccountFirst"));
    const manualRate = rate.trim() ? Number(rate.replace(",", ".")) : null;
    const toAmount = received.trim() ? parseMoney(received) : null;
    save.mutate(
      {
        kind,
        accountId,
        toAccountId: kind === "transfer" ? toAccountId : null,
        categoryId: kind === "transfer" ? null : categoryId,
        amount: minor,
        currency,
        occurredOn: date,
        note: note || null,
        manualRate: currency !== data.baseCurrency ? manualRate : null,
        toAccountAmount: crossCurrencyTransfer ? toAmount : null,
        storeName: kind === "expense" ? store || null : null,
        lines: kind === "expense" ? lines.map(({ inPantry: _, ...l }) => l) : null,
      },
      {
        onSuccess: () => {
          toast.success(tx ? t("finance.txUpdated") : t("finance.txAdded"));
          onOpenChange(false);
        },
        onError: (e) => toast.error(errorText(e)),
      },
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{tx ? t("finance.editTransaction") : t("finance.newTransaction")}</DialogTitle>
        </DialogHeader>
        <form
          id="tx-form"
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
              if (!k) return;
              setKind(k);
              setCategoryId(null);
            }}
          >
            <ToggleGroupItem value="expense" className="flex-1">{t("finance.expense")}</ToggleGroupItem>
            <ToggleGroupItem value="income" className="flex-1">{t("finance.income")}</ToggleGroupItem>
            <ToggleGroupItem value="transfer" className="flex-1">{t("finance.transfer")}</ToggleGroupItem>
          </ToggleGroup>

          <div className="grid grid-cols-[1fr_7rem] gap-3">
            <Field label={t("common.amount")} htmlFor="tx-amount">
              <Input
                id="tx-amount"
                inputMode="decimal"
                className="text-lg"
                value={itemised ? moneyInput(linesTotal) : amount}
                readOnly={itemised}
                onChange={(e) => setAmount(e.currentTarget.value)}
                placeholder="0.00"
                autoFocus
              />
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
              <Select items={accountItems} value={accountId} onValueChange={(v) => v && changeAccount(v)}>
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
                {categories.map((c) => (
                  <button key={c.id} type="button" onClick={() => setCategoryId(c.id)} aria-pressed={categoryId === c.id}>
                    <TagChip name={c.name} color={c.color} selected={categoryId === c.id} className="h-8 px-3 text-sm" />
                  </button>
                ))}
              </div>
            </Field>
          )}

          {kind === "expense" && (
            <>
              <Field label={t("finance.storeOptional")} htmlFor="tx-store">
                <Input id="tx-store" list="tx-stores" value={store} onChange={(e) => setStore(e.currentTarget.value)} />
                <datalist id="tx-stores">
                  {suggestions.data?.stores.map((s) => <option key={s} value={s} />)}
                </datalist>
              </Field>
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">{t("finance.items")}</span>
                  <Button type="button" variant="outline" size="sm" onClick={() => setEditingLine({ index: null })}>
                    <Plus /> {t("finance.addItem")}
                  </Button>
                </div>
                {lines.length > 0 && (
                  <ul className="divide-y rounded-lg border px-3">
                    {lines.map((l, i) => (
                      <li key={l.id ?? `new-${i}`}>
                        <button
                          type="button"
                          className="flex min-h-11 w-full items-center gap-2 py-1.5 text-left"
                          onClick={() => setEditingLine({ index: i })}
                        >
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate text-sm">{l.productName}</span>
                            <span className="flex items-center gap-1 text-xs text-muted-foreground">
                              {fmtNum(l.quantity)} {unitLabel(l.unit)}
                              {(l.inPantry || l.addToPantry) && (
                                <>
                                  {" · "}
                                  <ShoppingBasket className="size-3" /> {t("finance.pantryBadge")}
                                </>
                              )}
                            </span>
                          </span>
                          <span className="text-sm tabular-nums">{formatMoney(l.totalAmount, currency)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {itemised && <p className="text-xs text-muted-foreground">{t("finance.sumOfItems")}</p>}
              </div>
            </>
          )}

          {crossCurrencyTransfer && (
            <Field label={t("finance.amountReceived", { currency: toAccount!.currency })} htmlFor="tx-received" hint={t("finance.amountReceivedHint")}>
              <Input id="tx-received" inputMode="decimal" value={received} onChange={(e) => setReceived(e.currentTarget.value)} />
            </Field>
          )}

          {currency !== data.baseCurrency && (
            <Field
              label={t("finance.rateLabel", { currency, base: data.baseCurrency })}
              htmlFor="tx-rate"
              hint={t("finance.rateHint")}
            >
              <Input id="tx-rate" inputMode="decimal" placeholder={t("finance.bnrRate")} value={rate} onChange={(e) => setRate(e.currentTarget.value)} />
            </Field>
          )}

          <div className="grid grid-cols-2 gap-3">
            <Field label={t("common.date")} htmlFor="tx-date">
              <Input id="tx-date" type="date" value={date} onChange={(e) => setDate(e.currentTarget.value)} />
            </Field>
            <Field label={t("common.note")} htmlFor="tx-note">
              <Input id="tx-note" value={note} onChange={(e) => setNote(e.currentTarget.value)} placeholder={t("common.optional")} />
            </Field>
          </div>
        </form>
        <DialogFooter>
          {tx && (
            <Button
              variant="destructive"
              className="sm:mr-auto"
              onClick={() => remove.mutate(tx.id, { onSuccess: () => onOpenChange(false), onError: (e) => toast.error(errorText(e)) })}
            >
              <Trash2 /> {t("common.delete")}
            </Button>
          )}
          <Button type="submit" form="tx-form" disabled={save.isPending}>
            {tx ? t("common.save") : t("common.add")}
          </Button>
        </DialogFooter>
      </DialogContent>
      <LineDialog
        open={editingLine !== null}
        onOpenChange={(o) => !o && setEditingLine(null)}
        line={editingLine?.index != null ? lines[editingLine.index] : null}
        currency={currency}
        suggestions={suggestions.data}
        onSave={(l) =>
          setLines((prev) =>
            editingLine?.index != null ? prev.map((x, i) => (i === editingLine.index ? l : x)) : [...prev, l],
          )
        }
        onDelete={
          editingLine?.index != null ? () => setLines((prev) => prev.filter((_, i) => i !== editingLine.index)) : undefined
        }
      />
    </Dialog>
  );
}
