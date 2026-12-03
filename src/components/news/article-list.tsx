import { useQueryClient } from "@tanstack/react-query";
import { openArticle, timeAgo, type Article } from "@/lib/api/news";
import { cn } from "@/lib/utils";

/** Article rows; tapping opens the link in the browser and marks it read. */
export function ArticleList({ articles, showSummary }: { articles: Article[]; showSummary?: boolean }) {
  const qc = useQueryClient();
  return (
    <ul className="flex flex-col divide-y">
      {articles.map((a) => (
        <li key={a.id}>
          <button
            type="button"
            className="flex w-full gap-3 py-2.5 text-left"
            onClick={() => openArticle(a).finally(() => qc.invalidateQueries({ queryKey: ["news", "articles"] }))}
          >
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className={cn("text-sm leading-snug font-medium", a.readAt && "font-normal text-muted-foreground")}>
                {a.title}
              </span>
              {showSummary && a.summary && <span className="line-clamp-2 text-xs text-muted-foreground">{a.summary}</span>}
              <span className="text-xs text-muted-foreground">
                {[a.feedTitle, timeAgo(a.publishedAt)].filter(Boolean).join(" · ")}
              </span>
            </span>
            {a.imageUrl && (
              <img src={a.imageUrl} alt="" loading="lazy" className="size-16 shrink-0 rounded-md bg-muted object-cover" />
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}
