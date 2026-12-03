import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, ChevronLeft, ChevronRight, CalendarClock, Plus, Repeat, Settings2, Wallet } from "lucide-react";
import { AccountFormDialog } from "@/components/finance/account-form-dialog";
import { BudgetDialog, ManageCategoriesDialog } from "@/components/finance/category-dialogs";
import { ConfirmDueDialog, RecurringFormDialog } from "@/components/finance/recurring-dialogs";
import { TransactionFormDialog } from "@/components/finance/transaction-form-dialog";
import { ColorDot, TagChip } from "@/components/tasks/tag-chip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { useNow } from "@/hooks/use-now";
import {
  accountKinds,
  financeApi,
  formatMoney,
  shiftMonth,
  useFinance,
  type Account,
  type Category,
  type DueRecurring,
  type Recurring,
  type Transaction,
} from "@/lib/api/finance";
import { formatDay, toLocalDate } from "@/lib/date";
import { describeRepeat } from "@/lib/rrule";
import { cn } from "@/lib/utils";
import { locale, t } from "@/i18n";

type Dialog =
  | { type: "tx"; tx: Transaction | null }
  | { type: "account"; account: Account | null }
  | { type: "categories" }
  | { type: "budget"; category: Category; current: number | null }
  | { type: "recurring"; recurring: Recurring | null }
  | { type: "due"; due: DueRecurring }
  | null;

export function FinanceView() {
  const today = toLocalDate(useNow());
  const thisMonth = today.slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [dialog, setDialog] = useState<Dialog>(null);
  const fin = useFinance(month);
  const qc = useQueryClient();

  // Keep BNR rates fresh in the background; offline is fine (cached rates are used).
  useEffect(() => {
    financeApi
      .refreshRates()
      .then(() => qc.invalidateQueries({ queryKey: ["finance"] }))
      .catch(() => {});
  }, [qc]);

  const data = fin.data;
  const categoriesById = useMemo(() => new Map(data?.categories.map((c) => [c.id, c])), [data]);
  const accountsById = useMemo(() => new Map(data?.accounts.map((a) => [a.id, a])), [data]);
  const recurringById = useMemo(() => new Map(data?.recurring.map((r) => [r.id, r])), [data]);
  if (!data) return null;

  const base = data.baseCurrency;
  const money = (minor: number, opts?: { sign?: boolean }) => formatMoney(minor, base, opts);
  const monthLabel = new Date(`${month}-01T00:00`).toLocaleDateString(locale(), { month: "long", year: "numeric" });
  const defaultDate = month === thisMonth ? today : `${month}-01`;
  const close = (o: boolean) => !o && setDialog(null);
  const activeAccounts = data.accounts.filter((a) => !a.archived);
  const expenses = data.report.byCategory.filter((c) => c.kind === "expense");
  const incomes = data.report.byCategory.filter((c) => c.kind === "income");

  // Transactions grouped by day (already sorted newest first).
  const days: [string, Transaction[]][] = [];
  for (const txn of data.transactions) {
    const last = days[days.length - 1];
    if (last?.[0] === txn.occurredOn) last[1].push(txn);
    else days.push([txn.occurredOn, [txn]]);
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <Button variant="ghost" size="icon" aria-label={t("dates.previousMonth")} onClick={() => setMonth(shiftMonth(month, -1))}>
          <ChevronLeft />
        </Button>
        <button type="button" className="text-sm font-medium capitalize" onClick={() => setMonth(thisMonth)}>
          {monthLabel}
        </button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("dates.nextMonth")}
          disabled={month >= thisMonth}
          onClick={() => setMonth(shiftMonth(month, 1))}
        >
          <ChevronRight />
        </Button>
      </div>

      {activeAccounts.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-6 text-center">
            <Wallet className="size-10 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">{t("finance.noAccounts")}</p>
            <Button onClick={() => setDialog({ type: "account", account: null })}>
              <Plus /> {t("finance.addAccount")}
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Button onClick={() => setDialog({ type: "tx", tx: null })}>
          <Plus /> {t("finance.addTransaction")}
        </Button>
      )}

      {data.due.length > 0 && (
        <Card size="sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CalendarClock className="size-4 text-amber-500" /> {t("finance.toConfirm")}
            </CardTitle>
            <CardDescription>{t("finance.toConfirmDesc")}</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y">
              {data.due.map((d) => {
                const r = recurringById.get(d.recurringId);
                if (!r) return null;
                return (
                  <li key={d.recurringId}>
                    <button
                      type="button"
                      className="flex min-h-11 w-full items-center gap-2 py-1.5 text-left"
                      onClick={() => setDialog({ type: "due", due: d })}
                    >
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-sm">{r.name}</span>
                        <span className="text-xs text-muted-foreground">
                          {formatDay(d.date, today)}
                          {d.more > 0 && ` · ${t("finance.moreDue", { count: d.more })}`}
                        </span>
                      </span>
                      <span className="text-sm tabular-nums">{formatMoney(r.amount, r.currency)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="grid grid-cols-3 text-center">
          <Stat label={t("finance.income")} value={money(data.report.income)} className="text-emerald-600 dark:text-emerald-400" />
          <Stat label={t("finance.spent")} value={money(data.report.expense)} />
          <Stat
            label={t("finance.leftOver")}
            value={money(data.report.net, { sign: true })}
            className={data.report.net < 0 ? "text-destructive" : "text-primary"}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("finance.byCategory")}</CardTitle>
          <CardDescription>{t("finance.byCategoryDesc")}</CardDescription>
          <CardAction>
            <Button variant="ghost" size="icon-sm" aria-label={t("finance.manageCategories")} onClick={() => setDialog({ type: "categories" })}>
              <Settings2 />
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {expenses.length === 0 && <p className="text-sm text-muted-foreground">{t("finance.noSpending")}</p>}
          {expenses.map((c) => {
            const cat = c.categoryId ? categoriesById.get(c.categoryId) : undefined;
            const over = c.budget !== null && c.total > c.budget;
            return (
              <button
                key={c.categoryId ?? "none"}
                type="button"
                className="flex flex-col gap-1.5 text-left"
                disabled={!cat}
                onClick={() => cat && setDialog({ type: "budget", category: cat, current: c.budget })}
              >
                <span className="flex items-center justify-between gap-2 text-sm">
                  <TagChip name={cat?.name ?? t("finance.deletedCategory")} color={cat?.color ?? null} />
                  <span className={cn("tabular-nums", over && "text-destructive")}>
                    {money(c.total)}
                    {c.budget !== null && <span className="text-muted-foreground"> / {money(c.budget)}</span>}
                  </span>
                </span>
                {c.budget !== null && (
                  <Progress
                    value={Math.min(100, (c.total / c.budget) * 100)}
                    className={cn(over && "[&_[data-slot=progress-indicator]]:bg-destructive")}
                    aria-label={t("finance.budgetUsed", { name: cat?.name })}
                  />
                )}
              </button>
            );
          })}
          {incomes.length > 0 && (
            <div className="flex flex-col gap-1.5 border-t pt-3">
              <span className="text-xs font-medium text-muted-foreground">{t("finance.income")}</span>
              {incomes.map((c) => {
                const cat = c.categoryId ? categoriesById.get(c.categoryId) : undefined;
                return (
                  <span key={c.categoryId ?? "none"} className="flex items-center justify-between text-sm">
                    <TagChip name={cat?.name ?? t("finance.deletedCategory")} color={cat?.color ?? null} />
                    <span className="tabular-nums">{money(c.total)}</span>
                  </span>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("finance.transactions")}</CardTitle>
          <CardDescription>{t("finance.thisMonth", { count: data.transactions.length })}</CardDescription>
        </CardHeader>
        <CardContent>
          {days.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("finance.nothingRecorded", { month: monthLabel })}</p>
          ) : (
            <div className="flex flex-col gap-3">
              {days.map(([day, txs]) => (
                <div key={day}>
                  <p className="pb-1 text-xs font-medium text-muted-foreground">{formatDay(day, today)}</p>
                  <ul className="divide-y">
                    {txs.map((txn) => (
                      <TxRow
                        key={txn.id}
                        tx={txn}
                        base={base}
                        category={txn.categoryId ? categoriesById.get(txn.categoryId) : undefined}
                        account={accountsById.get(txn.accountId)}
                        toAccount={txn.toAccountId ? accountsById.get(txn.toAccountId) : undefined}
                        onClick={() => setDialog({ type: "tx", tx: txn })}
                      />
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("finance.accounts")}</CardTitle>
          <CardAction>
            <Button variant="ghost" size="icon-sm" aria-label={t("finance.addAccount")} onClick={() => setDialog({ type: "account", account: null })}>
              <Plus />
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          <ul className="divide-y">
            {data.accounts.map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  className={cn("flex min-h-11 w-full items-center gap-2 py-1.5 text-left", a.archived && "opacity-50")}
                  onClick={() => setDialog({ type: "account", account: a })}
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm">{a.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {accountKinds().find((k) => k.value === a.kind)?.label}
                      {a.archived && ` · ${t("finance.archived")}`}
                    </span>
                  </span>
                  <span className={cn("text-sm font-medium tabular-nums", a.balance < 0 && "text-destructive")}>
                    {formatMoney(a.balance, a.currency)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("finance.recurring")}</CardTitle>
          <CardDescription>{t("finance.recurringDesc")}</CardDescription>
          <CardAction>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("finance.addRecurring")}
              disabled={activeAccounts.length === 0}
              onClick={() => setDialog({ type: "recurring", recurring: null })}
            >
              <Plus />
            </Button>
          </CardAction>
        </CardHeader>
        {data.recurring.length > 0 && (
          <CardContent>
            <ul className="divide-y">
              {data.recurring.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    className="flex min-h-11 w-full items-center gap-2 py-1.5 text-left"
                    onClick={() => setDialog({ type: "recurring", recurring: r })}
                  >
                    <Repeat className="size-4 shrink-0 text-muted-foreground" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm">{r.name}</span>
                      <span className="truncate text-xs text-muted-foreground">{describeRepeat(r.rrule)}</span>
                    </span>
                    <span className="text-sm tabular-nums">{formatMoney(r.amount, r.currency)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </CardContent>
        )}
      </Card>

      <p className="text-center text-xs text-muted-foreground">
        {data.ratesOn
          ? t("finance.footer", { base, day: formatDay(data.ratesOn, today).toLowerCase() })
          : t("finance.footerNoRates", { base })}
      </p>

      {/* ---------- dialogs ---------- */}
      <TransactionFormDialog
        open={dialog?.type === "tx"}
        onOpenChange={close}
        data={data}
        tx={dialog?.type === "tx" ? dialog.tx : null}
        defaultDate={defaultDate}
      />
      <AccountFormDialog
        open={dialog?.type === "account"}
        onOpenChange={close}
        account={dialog?.type === "account" ? dialog.account : null}
        baseCurrency={base}
      />
      <ManageCategoriesDialog open={dialog?.type === "categories"} onOpenChange={close} categories={data.categories} />
      <BudgetDialog
        open={dialog?.type === "budget"}
        onOpenChange={close}
        category={dialog?.type === "budget" ? dialog.category : null}
        current={dialog?.type === "budget" ? dialog.current : null}
        month={month}
        currency={base}
      />
      <RecurringFormDialog
        open={dialog?.type === "recurring"}
        onOpenChange={close}
        data={data}
        recurring={dialog?.type === "recurring" ? dialog.recurring : null}
      />
      <ConfirmDueDialog
        open={dialog?.type === "due"}
        onOpenChange={close}
        due={dialog?.type === "due" ? dialog.due : null}
        recurring={dialog?.type === "due" ? (recurringById.get(dialog.due.recurringId) ?? null) : null}
      />
    </div>
  );
}

function Stat({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className="flex min-w-0 flex-col items-center gap-0.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={cn("truncate font-heading text-base font-semibold tabular-nums", className)}>{value}</span>
    </div>
  );
}

function TxRow({
  tx,
  base,
  category,
  account,
  toAccount,
  onClick,
}: {
  tx: Transaction;
  base: string;
  category?: Category;
  account?: Account;
  toAccount?: Account;
  onClick: () => void;
}) {
  const transfer = tx.kind === "transfer";
  const sign = tx.kind === "income" ? 1 : tx.kind === "expense" ? -1 : 0;
  const title = tx.note || (transfer ? t("finance.transfer") : (category?.name ?? t("finance.uncategorized")));
  return (
    <li>
      <button type="button" className="flex min-h-12 w-full items-center gap-2 py-1.5 text-left" onClick={onClick}>
        {transfer ? (
          <ArrowLeftRight className="size-4 shrink-0 text-muted-foreground" />
        ) : (
          <ColorDot color={category?.color ?? null} />
        )}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm">{title}</span>
          <span className="truncate text-xs text-muted-foreground">
            {transfer ? `${account?.name ?? "?"} → ${toAccount?.name ?? "?"}` : [tx.note && category?.name, account?.name].filter(Boolean).join(" · ")}
            {tx.recurringId && (
              <Badge variant="outline" className="ml-1.5">
                {t("finance.recurringBadge")}
              </Badge>
            )}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end">
          <span className={cn("text-sm font-medium tabular-nums", sign > 0 && "text-emerald-600 dark:text-emerald-400")}>
            {formatMoney(sign === 0 ? tx.amount : sign * tx.amount, tx.currency, { sign: sign !== 0 })}
          </span>
          {tx.currency !== base && (
            <span className="text-xs text-muted-foreground tabular-nums">{formatMoney(tx.baseAmount, base)}</span>
          )}
        </span>
      </button>
    </li>
  );
}
