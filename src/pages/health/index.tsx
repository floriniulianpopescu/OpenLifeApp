import { useState } from "react";
import { Apple, Dumbbell, ShieldBan } from "lucide-react";
import { DateNav } from "@/components/nutrition/date-nav";
import { Page } from "@/components/page";
import { Placeholder } from "@/components/placeholder";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useNow } from "@/hooks/use-now";
import { useSubView } from "@/hooks/use-tab-navigation";
import { toLocalDate } from "@/lib/date";
import { isTauri } from "@/lib/tauri";
import { AddictionsView } from "./addictions-view";
import { ExerciseView } from "./exercise-view";
import { NutritionView } from "./nutrition-view";
import { t } from "@/i18n";

type View = "nutrition" | "exercise" | "addictions";

export function HealthPage() {
  const [view, setView] = useSubView<View>("health", "nutrition");
  const today = toLocalDate(useNow());
  // Nutrition and Exercise share the selected day; null = follow "today" (also across midnight).
  const [picked, setPicked] = useState<string | null>(null);
  const date = picked ?? today;

  return (
    <Page title={t("nav.health")}>
      <Tabs value={view} onValueChange={(v) => setView(v as View)} className="mx-auto max-w-lg gap-4">
        <TabsList className="w-full">
          <TabsTrigger value="nutrition">
            <Apple /> {t("nutrition.title")}
          </TabsTrigger>
          <TabsTrigger value="exercise">
            <Dumbbell /> {t("exercise.title")}
          </TabsTrigger>
          <TabsTrigger value="addictions">
            <ShieldBan /> {t("addictions.title")}
          </TabsTrigger>
        </TabsList>

        {view !== "addictions" && isTauri() && (
          <DateNav date={date} today={today} onChange={(d) => setPicked(d === today ? null : d)} />
        )}

        <TabsContent value="nutrition">
          {isTauri() ? (
            <NutritionView date={date} />
          ) : (
            <Placeholder icon={Apple} text={t("common.needsTauri")} />
          )}
        </TabsContent>
        <TabsContent value="exercise">
          {isTauri() ? (
            <ExerciseView date={date} />
          ) : (
            <Placeholder icon={Dumbbell} text={t("common.needsTauri")} />
          )}
        </TabsContent>
        <TabsContent value="addictions">
          {isTauri() ? (
            <AddictionsView />
          ) : (
            <Placeholder icon={ShieldBan} text={t("common.needsTauri")} />
          )}
        </TabsContent>
      </Tabs>
    </Page>
  );
}
