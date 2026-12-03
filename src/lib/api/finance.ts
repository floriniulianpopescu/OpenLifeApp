import { invoke } from "@tauri-apps/api/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toLocalDate } from "@/lib/date";
import { isTauri } from "@/lib/tauri";
import { locale, t } from "@/i18n";

/* Mirrors src-tauri/src/finance.rs. Money is in minor units (bani / cents). */

export type TxKind = "income" | "expense" | "transfer";
export type AccountKind = "cash" | "bank" | "card" | "savings" | "other";

export interface Account {
  id: string;
  name: string;
  kind: AccountKind;
  currency: string;
  openingBalance: number;
  balance: number;
  archived: boolean;
}

export interface Category {
  id: string;
  kind: "income" | "expense";
  name: string;
  color: string | null;
}

export interface Transaction {
  id: string;
  kind: TxKind;
  accountId: string;
  toAccountId: string | null;
  categoryId: string | null;
  amount: number;
  currency: string;
  accountAmount: number;
  toAccountAmount: number | null;
  baseAmount: number;
  fxRate: string | null;
  fxSource: "bnr" | "manual" | null;
  occurredOn: string;
  note: string | null;
  recurringId: string | null;
  storeName: string | null;
  lines: Line[];
}

export type LineUnit = "g" | "ml" | "pcs";

export interface Line {
  id: string;
  productName: string;
  foodId: string | null;
  storageItemId: string | null;
  quantity: number;
  unit: LineUnit;
  totalAmount: number;
}

export interface LineInput {
  id: string | null;
  productName: string;
  foodId: string | null;
  quantity: number;
  unit: LineUnit;
  totalAmount: number;
  /** New lines only. */
  addToPantry: { sectionId: string; expiresOn: string | null; packageSize: number | null } | null;
}

export interface PurchaseSuggestions {
  stores: string[];
  products: { name: string; foodId: string | null; unit: LineUnit; lastQuantity: number; lastTotal: number; currency: string }[];
}

export interface PricePoint {
  date: string;
  store: string | null;
  quantity: number;
  unit: LineUnit;
  totalAmount: number;
  currency: string;
}

export interface TxInput {
  kind: TxKind;
  accountId: string;
  toAccountId: string | null;
  categoryId: string | null;
  amount: number;
  currency: string;
  occurredOn: string;
  note: string | null;
  manualRate: number | null;
  toAccountAmount: number | null;
  storeName: string | null;
  /** null = leave lines unchanged. */
  lines: LineInput[] | null;
}

export interface Recurring {
  id: string;
  kind: TxKind;
  name: string;
  accountId: string;
  toAccountId: string | null;
  categoryId: string | null;
  amount: number;
  currency: string;
  rrule: string;
  dtstartOn: string;
  postedUntilOn: string | null;
}

export type RecurringInput = Omit<Recurring, "id" | "postedUntilOn">;

export interface DueRecurring {
  recurringId: string;
  date: string;
  more: number;
}

export interface CategoryTotal {
  categoryId: string | null;
  kind: "income" | "expense";
  total: number;
  budget: number | null;
}

export interface FinanceOverview {
  baseCurrency: string;
  accounts: Account[];
  categories: Category[];
  report: { month: string; income: number; expense: number; net: number; byCategory: CategoryTotal[] };
  transactions: Transaction[];
  recurring: Recurring[];
  due: DueRecurring[];
  ratesOn: string | null;
}

const today = () => toLocalDate();

export const financeApi = {
  overview: (month: string) => invoke<FinanceOverview>("finance_overview", { month, today: today() }),
  saveAccount: (id: string | null, input: { name: string; kind: AccountKind; currency: string; openingBalance: number }) =>
    invoke<string>("account_save", { id, input }),
  deleteAccount: (id: string) => invoke<void>("account_delete", { id }),
  saveCategory: (id: string | null, input: { kind: "income" | "expense"; name: string; color: string | null }) =>
    invoke<string>("category_save", { id, input }),
  deleteCategory: (id: string) => invoke<void>("category_delete", { id }),
  saveTx: (id: string | null, input: TxInput) => invoke<string>("tx_save", { id, input, today: today() }),
  deleteTx: (id: string) => invoke<void>("tx_delete", { id }),
  setBudget: (categoryId: string, month: string, amount: number) => invoke<void>("budget_set", { categoryId, month, amount }),
  saveRecurring: (id: string | null, input: RecurringInput) => invoke<string>("recurring_save", { id, input, today: today() }),
  deleteRecurring: (id: string) => invoke<void>("recurring_delete", { id }),
  postRecurring: (id: string, date: string, amount: number) =>
    invoke<void>("recurring_post", { id, date, amount, today: today() }),
  skipRecurring: (id: string, date: string) => invoke<void>("recurring_skip", { id, date }),
  refreshRates: () => invoke<string | null>("fx_refresh"),
  suggestions: () => invoke<PurchaseSuggestions>("purchase_suggestions_get"),
  priceHistory: (foodId: string | null, productName: string | null) =>
    invoke<PricePoint[]>("price_history_get", { foodId, productName }),
};

export function useFinance(month: string) {
  return useQuery({
    queryKey: ["finance", month],
    queryFn: () => financeApi.overview(month),
    enabled: isTauri(),
    placeholderData: (prev) => prev,
  });
}

export function useFinanceMutation<A, R>(fn: (args: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries({ queryKey: ["finance"] }) });
}

/* ---------- money helpers ---------- */

/** Minor units → "1.234,56 lei" style, using the device locale. */
export function formatMoney(minor: number, currency: string, opts: { sign?: boolean } = {}): string {
  const s = new Intl.NumberFormat(locale(), { style: "currency", currency, signDisplay: opts.sign ? "exceptZero" : "auto" });
  return s.format(minor / 100);
}

/** "12,5" / "12.50" / "1 234.5" → minor units; null if not a number. */
export function parseMoney(input: string): number | null {
  const cleaned = input.replace(/\s/g, "").replace(",", ".");
  if (!/^-?\d*\.?\d{0,2}$/.test(cleaned) || cleaned === "" || cleaned === "." || cleaned === "-") return null;
  return Math.round(Number(cleaned) * 100);
}

/** Minor units → editable string ("12.5" → "12.50"). */
export const moneyInput = (minor: number) => (minor / 100).toFixed(2);

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export const accountKinds = () =>
  (["card", "bank", "cash", "savings", "other"] as AccountKind[]).map((value) => ({
    value,
    label: t(`finance.accountKinds.${value}`),
  }));

export function usePurchaseSuggestions(enabled = true) {
  return useQuery({ queryKey: ["finance", "suggestions"], queryFn: financeApi.suggestions, enabled: isTauri() && enabled });
}

export function usePriceHistory(foodId: string | null) {
  return useQuery({
    queryKey: ["finance", "prices", foodId],
    queryFn: () => financeApi.priceHistory(foodId, null),
    enabled: isTauri() && !!foodId,
  });
}

/** "12.40 lei/kg", "3.20 lei/l", "1.50 lei/pc" — comparable unit price. */
export function unitPrice(p: { quantity: number; unit: LineUnit; totalAmount: number; currency: string }): string {
  const per = p.unit === "pcs" ? 1 : 1000;
  const label = p.unit === "g" ? "kg" : p.unit === "ml" ? "l" : t("units.pc");
  return `${formatMoney(Math.round((p.totalAmount / p.quantity) * per), p.currency)}/${label}`;
}
