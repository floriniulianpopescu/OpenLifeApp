import { Moon, Sun, Sunrise, Sunset, type LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { useNow } from "@/hooks/use-now";
import { useProfile } from "@/lib/api/profile";
import { locale, t } from "@/i18n";

function partOfDay(hour: number): { greeting: string; icon: LucideIcon } {
  if (hour >= 5 && hour < 12) return { greeting: t("home.greeting.morning"), icon: Sunrise };
  if (hour >= 12 && hour < 17) return { greeting: t("home.greeting.afternoon"), icon: Sun };
  if (hour >= 17 && hour < 21) return { greeting: t("home.greeting.evening"), icon: Sunset };
  return { greeting: t("home.greeting.night"), icon: Moon };
}

export function GreetingCard() {
  const now = useNow();
  const name = useProfile().data?.firstName;
  const { greeting, icon: Icon } = partOfDay(now.getHours());
  const date = now.toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" });

  return (
    <Card>
      <CardContent className="flex items-center gap-4">
        <div className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Icon className="size-6" />
        </div>
        <div className="min-w-0">
          <p className="font-heading text-xl font-semibold">
            {greeting}
            {name && `, ${name}`}
          </p>
          <p className="text-sm text-muted-foreground">{date}</p>
        </div>
      </CardContent>
    </Card>
  );
}
