import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { DEFAULT_TAB, TABS, type TabId } from "@/lib/tabs";

const isTabId = (v: unknown): v is TabId => TABS.some((t) => t.id === v);

/**
 * Bottom-tab state wired into browser history so the Android back button behaves natively:
 * from any tab, Back returns to Home; from Home, Back exits the app.
 * History is kept at most one entry deep (Home ← current tab).
 */
export function useTabNavigation() {
  const [tab, setTab] = useState<TabId>(DEFAULT_TAB);
  // Selected sub-view per tab (e.g. health → "addictions"), remembered across tab switches.
  const [views, setViews] = useState<Partial<Record<TabId, string>>>({});

  const setView = useCallback(
    (t: TabId, view: string) => setViews((v) => (v[t] === view ? v : { ...v, [t]: view })),
    [],
  );

  useEffect(() => {
    history.replaceState({ tab: DEFAULT_TAB }, "");
    const onPop = (e: PopStateEvent) => {
      const next = e.state?.tab;
      setTab(isTabId(next) ? next : DEFAULT_TAB);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = useCallback(
    (next: TabId, view?: string) => {
      if (view) setView(next, view);
      if (next === tab) return;
      if (next === DEFAULT_TAB) {
        history.back(); // popstate will set the tab to Home
      } else if (tab === DEFAULT_TAB) {
        history.pushState({ tab: next }, "");
        setTab(next);
      } else {
        history.replaceState({ tab: next }, "");
        setTab(next);
      }
    },
    [tab, setView],
  );

  return { tab, navigate, views, setView };
}

interface TabNav {
  navigate: (tab: TabId, view?: string) => void;
  views: Partial<Record<TabId, string>>;
  setView: (tab: TabId, view: string) => void;
}

/** Lets any component switch tabs / sub-views (e.g. a Home card). Provided in App.tsx. */
export const TabNavContext = createContext<TabNav>({
  navigate: () => {},
  views: {},
  setView: () => {},
});

/** `navigate(tab, view?)` — open a tab, optionally on a specific sub-view. */
export const useNavigateTab = () => useContext(TabNavContext).navigate;

/** Controlled state for a tab's sub-view switcher; survives leaving and returning to the tab. */
export function useSubView<V extends string>(tab: TabId, defaultView: V) {
  const { views, setView } = useContext(TabNavContext);
  const value = (views[tab] as V | undefined) ?? defaultView;
  const onChange = useCallback((v: V) => setView(tab, v), [setView, tab]);
  return [value, onChange] as const;
}
