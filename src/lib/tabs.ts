import { HardDrive, HeartPulse, House, ListChecks, Settings, type LucideIcon } from "lucide-react";

export const TABS = [
  { id: "home", icon: House },
  { id: "tasks", icon: ListChecks },
  { id: "health", icon: HeartPulse },
  { id: "storage", icon: HardDrive },
  { id: "settings", icon: Settings },
] as const satisfies readonly { id: string; icon: LucideIcon }[];

export type TabId = (typeof TABS)[number]["id"];

export const DEFAULT_TAB: TabId = "home";
