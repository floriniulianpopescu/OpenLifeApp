import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isTauri } from "@/lib/tauri";
import { locale } from "@/i18n";

/* Mirrors src-tauri/src/news.rs */

export interface Feed {
  id: string;
  url: string;
  title: string | null;
  enabled: boolean;
  lastFetchedAt: number | null;
  lastError: string | null;
}

export interface Article {
  id: string;
  feedId: string;
  feedTitle: string | null;
  url: string | null;
  title: string;
  summary: string | null;
  imageUrl: string | null;
  publishedAt: number | null;
  readAt: number | null;
}

export const newsApi = {
  feeds: () => invoke<Feed[]>("feeds_list"),
  addFeed: ({ url, name }: { url: string; name: string }) => invoke<Feed>("feed_add", { url, name: name.trim() || null }),
  renameFeed: (id: string, name: string) => invoke<void>("feed_rename", { id, name }),
  setEnabled: (id: string, enabled: boolean) => invoke<void>("feed_set_enabled", { id, enabled }),
  deleteFeed: (id: string) => invoke<void>("feed_delete", { id }),
  refresh: (force: boolean) => invoke<void>("news_refresh", { force }),
  articles: (limit: number) => invoke<Article[]>("news_list", { limit }),
  markRead: (id: string) => invoke<void>("article_mark_read", { id }),
};

export function useFeeds() {
  return useQuery({ queryKey: ["news", "feeds"], queryFn: newsApi.feeds, enabled: isTauri() });
}

/** Cached articles; a background refresh of stale feeds runs once per mount and updates the list. */
export function useArticles(limit: number) {
  return useQuery({ queryKey: ["news", "articles", limit], queryFn: () => newsApi.articles(limit), enabled: isTauri() });
}

export function useNewsMutation<A, R>(fn: (args: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries({ queryKey: ["news"] }) });
}

/** Opens the article in the browser and marks it read. */
export async function openArticle(a: Article) {
  if (!a.url) return;
  await newsApi.markRead(a.id).catch(() => {});
  await openUrl(a.url);
}

/** "5 min ago", "3 h ago", "yesterday", or a date. */
export function timeAgo(ms: number | null, now = Date.now()): string {
  if (!ms) return "";
  const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: "auto" });
  const min = Math.round((ms - now) / 60_000);
  if (Math.abs(min) < 60) return rtf.format(min, "minute");
  const h = Math.round(min / 60);
  if (Math.abs(h) < 24) return rtf.format(h, "hour");
  const d = Math.round(h / 24);
  if (Math.abs(d) < 7) return rtf.format(d, "day");
  return new Date(ms).toLocaleDateString(locale(), { day: "numeric", month: "short" });
}
