import { useEffect, useState } from "react";
import { Archive } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  accountKinds,
  financeApi,
  moneyInput,
  parseMoney,
  useFinanceMutation,
  type Account,
  type AccountKind,
} from "@/lib/api/finance";
import { CURRENCIES } from "@/lib/currencies";
import { t } from "@/i18n";
import { errorText } from "@/i18n/errors";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  account: Account | null;
  baseCurrency: string;
}

export function AccountFormDialog({ open, onOpenChange, account, baseCurrency }: Props) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<AccountKind>("card");
  const [currency, setCurrency] = useState(baseCurrency);
  const [opening, setOpening] = useState("0.00");
  const save = useFinanceMutation(() =>
    financeApi.saveAccount(account?.id ?? null, { name, kind, currency, openingBalance: parseMoney(opening) ?? 0 }),
  );
  const remove = useFinanceMutation(financeApi.deleteAccount);

  useEffect(() => {
    if (!open) return;
    setName(account?.name ?? "");
    setKind(account?.kind ?? "card");
    setCurrency(account?.currency ?? baseCurrency);
    setOpening(moneyInput(account?.openingBalance ?? 0));
  }, [open, account, baseCurrency]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{account ? t("finance.editAccount") : t("finance.newAccount")}</DialogTitle>
        </DialogHeader>
        <form
          id="account-form"
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (parseMoney(opening) === null) return toast.error(t("finance.openingNotNumber"));
            save.mutate(undefined, { onSuccess: () => onOpenChange(false), onError: (err) => toast.error(errorText(err)) });
          }}
        >
          <Field label={t("common.name")} htmlFor="acc-name">
            <Input id="acc-name" value={name} onChange={(e) => setName(e.currentTarget.value)} placeholder={t("finance.accountPlaceholder")} autoFocus />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("common.type")}>
              <Select items={accountKinds()} value={kind} onValueChange={(v) => v && setKind(v as AccountKind)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {accountKinds().map((k) => (
                    <SelectItem key={k.value} value={k.value}>
                      {k.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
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
          <Field label={t("finance.openingBalance")} htmlFor="acc-opening" hint={t("finance.openingBalanceHint")}>
            <Input id="acc-opening" inputMode="decimal" value={opening} onChange={(e) => setOpening(e.currentTarget.value)} />
          </Field>
        </form>
        <DialogFooter>
          {account && (
            <Button
              variant="outline"
              className="sm:mr-auto"
              onClick={() =>
                remove.mutate(account.id, {
                  onSuccess: () => {
                    toast.success(t("finance.accountRemoved"));
                    onOpenChange(false);
                  },
                  onError: (e) => toast.error(errorText(e)),
                })
              }
            >
              <Archive /> {t("common.remove")}
            </Button>
          )}
          <Button type="submit" form="account-form" disabled={!name.trim() || save.isPending}>
            {account ? t("common.save") : t("finance.addAccount")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
