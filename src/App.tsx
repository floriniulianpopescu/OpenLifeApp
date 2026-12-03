import type { ComponentType } from "react";
import { BottomNav } from "@/components/bottom-nav";
import { TabNavContext, useTabNavigation } from "@/hooks/use-tab-navigation";
import { useProfile } from "@/lib/api/profile";
import { isTauri } from "@/lib/tauri";
import type { TabId } from "@/lib/tabs";
import { HealthPage } from "@/pages/health";
import { HomePage } from "@/pages/home";
import { Onboarding } from "@/pages/onboarding";
import { SettingsPage } from "@/pages/settings";
import { StoragePage } from "@/pages/storage";
import { TasksPage } from "@/pages/tasks";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { setLang, t } from "@/i18n";

const PAGES: Record<TabId, ComponentType> = {
  home: HomePage,
  tasks: TasksPage,
  health: HealthPage,
  storage: StoragePage,
  settings: SettingsPage,
};

export default function App() {
  const { tab, navigate, views, setView } = useTabNavigation();
  const profile = useProfile();
  useTranslation(); // re-render the whole app when the language changes
  const profileLocale = profile.data?.locale;
  useEffect(() => {
    if (profileLocale) setLang(profileLocale);
  }, [profileLocale]);
  const Current = PAGES[tab];

  // First run: onboarding until the profile is saved as onboarded (browser preview skips this).
  if (isTauri()) {
    if (profile.isPending) return <div className="h-full bg-background" />;
    if (profile.error) {
      return <p className="p-6 text-sm text-destructive">{t("app.profileError", { error: String(profile.error) })}</p>;
    }
    if (!profile.data?.onboardedAt) return <Onboarding profile={profile.data ?? null} />;
  }

  return (
    <TabNavContext.Provider value={{ navigate, views, setView }}>
      <div className="flex h-full flex-col pt-safe pl-safe pr-safe">
        <main className="min-h-0 flex-1">
          <Current />
        </main>
        <BottomNav value={tab} onChange={navigate} />
      </div>
    </TabNavContext.Provider>
  );
}
