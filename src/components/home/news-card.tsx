import { useEffect, useState } from "react";
import { Newspaper, RefreshCw } from "lucide-react";
import { ArticleList } from "@/components/news/article-list";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useNavigateTab } from "@/hooks/use-tab-navigation";
import { newsApi, useArticles, useFeeds, useNewsMutation } from "@/lib/api/news";
import { isTauri } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";

const VISIBLE = 3;

/** Latest headlines from your RSS feeds. */
export function NewsCard() {
  const navigate = useNavigateTab();
  const feeds = useFeeds();
  const articles = useArticles(50);
  const refresh = useNewsMutation(newsApi.refresh);
  const [all, setAll] = useState(false);

  // Refresh stale feeds (older than 30 min) whenever Home is shown.
  useEffect(() => {
    if (isTauri()) refresh.mutate(false);
  }, []); // once per mount

  const list = articles.data ?? [];
  const hasFeeds = (feeds.data?.length ?? 0) > 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Newspaper className="size-4" /> {t("news.title")}
        </CardTitle>
        {hasFeeds && <CardDescription>{t("news.unread", { count: list.filter((a) => !a.readAt).length })}</CardDescription>}
        {hasFeeds && (
          <CardAction>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("news.refresh")}
              disabled={refresh.isPending}
              onClick={() => refresh.mutate(true)}
            >
              <RefreshCw className={cn(refresh.isPending && "animate-spin")} />
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        {!isTauri() ? (
          <p className="text-sm text-muted-foreground">{t("common.needsTauri")}</p>
        ) : !hasFeeds ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-muted-foreground">{t("news.addFeedsHint")}</p>
            <Button variant="outline" className="w-full" onClick={() => navigate("settings")}>
              {t("news.addInSettings")}
            </Button>
          </div>
        ) : list.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("news.noArticles")}</p>
        ) : (
          <>
            <ArticleList articles={list.slice(0, VISIBLE)} />
            {list.length > VISIBLE && (
              <Button variant="ghost" size="sm" className="mt-1" onClick={() => setAll(true)}>
                {t("news.seeAll", { count: list.length })}
              </Button>
            )}
          </>
        )}
      </CardContent>
      <Dialog open={all} onOpenChange={setAll}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("news.title")}</DialogTitle>
          </DialogHeader>
          <ArticleList articles={list} showSummary />
        </DialogContent>
      </Dialog>
    </Card>
  );
}
