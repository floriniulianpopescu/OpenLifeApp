import { Boxes, Wallet } from "lucide-react";
import { Page } from "@/components/page";
import { Placeholder } from "@/components/placeholder";
import { FinanceView } from "@/components/finance/finance-view";
import { InventoryView } from "@/components/storage/inventory-view";
import { isTauri } from "@/lib/tauri";
import { useSubView } from "@/hooks/use-tab-navigation";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { t } from "@/i18n";

type View = "inventory" | "finance";

export function StoragePage() {
  const [view, setView] = useSubView<View>("storage", "inventory");

  return (
    <Page title={t("nav.storage")}>
      <Tabs value={view} onValueChange={(v) => setView(v as View)} className="mx-auto max-w-lg gap-4">
        <TabsList className="w-full">
          <TabsTrigger value="inventory">
            <Boxes /> {t("storage.inventory")}
          </TabsTrigger>
          <TabsTrigger value="finance">
            <Wallet /> {t("finance.title")}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="inventory">
          {isTauri() ? (
            <InventoryView />
          ) : (
            <Placeholder icon={Boxes} text={t("common.needsTauri")} />
          )}
        </TabsContent>
        <TabsContent value="finance">
          {isTauri() ? (
            <FinanceView />
          ) : (
            <Placeholder icon={Wallet} text={t("common.needsTauri")} />
          )}
        </TabsContent>
      </Tabs>
    </Page>
  );
}
