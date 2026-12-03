import { useState } from "react";
import { Plus, Trash2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { newsApi, timeAgo, useFeeds, useNewsMutation } from "@/lib/api/news";
import { t } from "@/i18n";
import { errorText } from "@/i18n/errors";

/** Add / enable / remove RSS feeds (Settings › Daily News). */
export function FeedsSettings() {
  const feeds = useFeeds();
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const add = useNewsMutation(newsApi.addFeed);
  const toggle = useNewsMutation(({ id, enabled }: { id: string; enabled: boolean }) => newsApi.setEnabled(id, enabled));
  const remove = useNewsMutation(newsApi.deleteFeed);
  const rename = useNewsMutation(({ id, name }: { id: string; name: string }) => newsApi.renameFeed(id, name));
  const onError = (e: unknown) => toast.error(errorText(e));

  return (
    <div className="flex flex-col gap-3">
      {(feeds.data ?? []).length > 0 && (
        <ul className="flex flex-col divide-y">
          {feeds.data!.map((f) => (
            <li key={f.id} className="flex min-h-12 items-center gap-2 py-1.5">
              <span className="flex min-w-0 flex-1 flex-col">
                <Input
                  aria-label={t("news.feedName")}
                  defaultValue={f.title ?? ""}
                  placeholder={f.url}
                  className="h-8 border-transparent px-1 text-sm shadow-none"
                  onBlur={(e) => {
                    const v = e.currentTarget.value.trim();
                    if (v && v !== f.title) rename.mutate({ id: f.id, name: v }, { onError });
                  }}
                />
                <span className="truncate text-xs text-muted-foreground">
                  {f.lastError ? (
                    <span className="inline-flex items-center gap-1 text-destructive">
                      <TriangleAlert className="size-3" /> {f.lastError}
                    </span>
                  ) : (
                    `${f.url}${f.lastFetchedAt ? ` · ${t("news.updated", { ago: timeAgo(f.lastFetchedAt) })}` : ""}`
                  )}
                </span>
              </span>
              <Switch
                checked={f.enabled}
                aria-label={t("news.showFeed", { name: f.title ?? f.url })}
                onCheckedChange={(enabled) => toggle.mutate({ id: f.id, enabled }, { onError })}
              />
              <Button variant="ghost" size="icon-sm" aria-label={t("news.removeFeed")} onClick={() => remove.mutate(f.id, { onError })}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!url.trim()) return;
          add.mutate({ url, name }, {
            onSuccess: (f) => {
              toast.success(t("news.added", { name: f.title ?? f.url }));
              setUrl("");
              setName("");
            },
            onError,
          });
        }}
      >
        <Input
          aria-label={t("news.feedName")}
          placeholder={t("news.feedNamePlaceholder")}
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
        />
        <div className="flex gap-2">
          <Input
            type="url"
            inputMode="url"
            placeholder="https://example.com/rss"
            value={url}
            onChange={(e) => setUrl(e.currentTarget.value)}
          />
          <Button type="submit" variant="outline" size="icon" aria-label={t("news.addFeed")} disabled={add.isPending || !url.trim()}>
            <Plus />
          </Button>
        </div>
      </form>
      <p className="text-xs text-muted-foreground">{t("news.rssHint")}</p>
    </div>
  );
}
