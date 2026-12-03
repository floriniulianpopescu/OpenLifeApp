import { resolveHomeCards } from "@/components/home/registry";
import { Page } from "@/components/page";
import { useHomeCardPrefs } from "@/lib/api/home";
import { t } from "@/i18n";

export function HomePage() {
  const prefs = useHomeCardPrefs();
  const cards = resolveHomeCards(prefs.data).filter((c) => c.visible);

  return (
    <Page title={t("nav.home")}>
      <div className="mx-auto flex max-w-lg flex-col gap-4">
        {cards.map(({ key, component: Card }) => (
          <Card key={key} />
        ))}
      </div>
    </Page>
  );
}
