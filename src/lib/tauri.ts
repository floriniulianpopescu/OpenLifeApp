import { invoke } from "@tauri-apps/api/core";
import { platform } from "@tauri-apps/plugin-os";

/** True when running inside the Tauri webview (desktop or mobile), false in a plain browser. */
export const isTauri = () => "__TAURI_INTERNALS__" in window;

/** Current OS, e.g. "android" | "linux" | "windows" | "macos" | "ios"; "web" outside Tauri. */
export const currentPlatform = (): string => (isTauri() ? platform() : "web");

export const isAndroid = () => currentPlatform() === "android";

/* ---------- Typed wrappers around Rust commands (src-tauri/src/commands.rs) ---------- */

export interface AppInfo {
  name: string;
  version: string;
  os: string;
  arch: string;
}

export const api = {
  greet: (name: string) => invoke<string>("greet", { name }),
  appInfo: () => invoke<AppInfo>("app_info"),
};
