import { cn } from "@/lib/utils";
import { TABS, type TabId } from "@/lib/tabs";
import { t } from "@/i18n";

interface BottomNavProps {
  value: TabId;
  onChange: (tab: TabId) => void;
  className?: string;
}

/** Material-style bottom navigation bar (5 destinations), safe-area aware. */
export function BottomNav({ value, onChange, className }: BottomNavProps) {
  return (
    <nav
      aria-label={t("nav.main")}
      data-slot="bottom-nav"
      className={cn("border-t bg-background/95 pb-safe backdrop-blur", className)}
    >
      <ul className="mx-auto flex h-16 max-w-lg items-stretch">
        {TABS.map(({ id, icon: Icon }) => {
          const active = id === value;
          return (
            <li key={id} className="flex-1">
              <button
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => onChange(id)}
                className={cn(
                  "group flex size-full flex-col items-center justify-center gap-1 text-xs font-medium outline-none transition-colors",
                  "focus-visible:text-foreground",
                  active ? "text-foreground" : "text-muted-foreground",
                )}
              >
                <span
                  data-slot="bottom-nav-pill"
                  data-active={active || undefined}
                  className={cn(
                    "flex h-8 w-14 items-center justify-center rounded-full transition-colors",
                    active ? "bg-primary text-primary-foreground" : "group-active:bg-muted",
                  )}
                >
                  <Icon className="size-5" strokeWidth={active ? 2.25 : 2} />
                </span>
                {t(`nav.${id}`)}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
