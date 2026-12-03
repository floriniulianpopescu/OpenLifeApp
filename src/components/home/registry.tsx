import type { ComponentType } from "react";
import { AddictionsCard } from "@/components/home/addictions-card";
import { ChoresCard } from "@/components/home/chores-card";
import { GreetingCard } from "@/components/home/greeting-card";
import { NewsCard } from "@/components/home/news-card";
import { NutritionCard } from "@/components/home/nutrition-card";
import { TodosCard } from "@/components/home/todos-card";
import type { HomeCardPref } from "@/lib/api/home";
import { t } from "@/i18n";

/** All Home cards in their default order. Keys are stored in the database — don't rename them. */
export const HOME_CARDS: { key: "greeting" | "nutrition" | "chores" | "todos" | "news" | "addictions"; component: ComponentType }[] = [
  { key: "greeting", component: GreetingCard },
  { key: "nutrition", component: NutritionCard },
  { key: "chores", component: ChoresCard },
  { key: "todos", component: TodosCard },
  { key: "news", component: NewsCard },
  { key: "addictions", component: AddictionsCard },
];

/** Saved layout merged with the registry: saved order first, new cards appended (visible). */
export function resolveHomeCards(saved: HomeCardPref[] | undefined) {
  const known = new Map<string, (typeof HOME_CARDS)[number]>(HOME_CARDS.map((c) => [c.key, c]));
  const fromSaved = (saved ?? []).filter((p) => known.has(p.key));
  const missing = HOME_CARDS.filter((c) => !fromSaved.some((p) => p.key === c.key)).map((c) => ({
    key: c.key,
    visible: true,
  }));
  return [...fromSaved, ...missing].map((p) => {
    const card = known.get(p.key)!;
    return { ...p, ...card, label: t(`home.cards.${card.key}`), visible: p.visible };
  });
}
