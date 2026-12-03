import { useRef, useState, type ReactNode, type UIEvent } from "react";
import { cn } from "@/lib/utils";

/** Pixels of scroll in one direction before the header reacts (ignores tiny jitters). */
const THRESHOLD = 6;

/**
 * Standard page chrome: an "OpenLife" header that slides away while scrolling down and comes
 * back when scrolling up, over a single scrollable content area.
 * `title` names the tab for screen readers; `actions` sit on the right of the header.
 */
export function Page({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  const [hidden, setHidden] = useState(false);
  const last = useRef(0);

  function onScroll(e: UIEvent<HTMLDivElement>) {
    const y = Math.max(0, e.currentTarget.scrollTop); // ignore overscroll bounce
    const delta = y - last.current;
    if (Math.abs(delta) < THRESHOLD) return;
    setHidden(delta > 0 && y > 56); // only hide once the header has scrolled past its own height
    last.current = y;
  }

  return (
    <div className="h-full overflow-y-auto" onScroll={onScroll}>
      <header
        data-slot="page-header"
        className={cn(
          "sticky top-0 z-20 flex h-14 items-center justify-center bg-background/95 px-4 backdrop-blur transition-transform duration-200",
          hidden && "-translate-y-full",
        )}
      >
        <span className="font-heading text-xl font-semibold" aria-hidden>
          OpenLife
        </span>
        <h1 className="sr-only">{title}</h1>
        {actions && <div className="absolute right-4">{actions}</div>}
      </header>
      <div className="px-4 pt-2 pb-4">{children}</div>
    </div>
  );
}
