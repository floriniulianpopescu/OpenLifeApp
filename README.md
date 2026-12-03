# OpenLifeApp

Android-first app built with **Tauri 2** (Rust backend) and **React + Vite + Tailwind CSS v4 + shadcn/ui** frontend, using the **Bun** runtime/package manager.

## Stack

| Layer      | Tech                                                   |
| ---------- | ------------------------------------------------------ |
| Runtime/PM | Bun                                                    |
| Shell      | Tauri 2 (Android, plus desktop for fast iteration)    |
| Backend    | Rust (`src-tauri/`)                                    |
| Frontend   | React 19, Vite, TypeScript, Tailwind CSS v4, shadcn/ui |

## Project layout

```
src/                     React frontend
  components/ui/         shadcn/ui components (add more: bun run ui:add <name>)
  components/            app components (theme-provider, …)
  lib/tauri.ts           typed wrappers for Rust commands + platform helpers
  lib/utils.ts           cn() helper
  index.css              Tailwind + shadcn theme + mobile/safe-area utilities
src-tauri/
  src/lib.rs             app builder, plugins, command registration
  src/commands.rs        #[tauri::command] functions
  capabilities/          permission sets (desktop + android)
  tauri.conf.json        app config (identifier com.openlifeapp.app)
  gen/android/           generated Android Studio project (after android:init)
```

## One-time Android setup

Installed on this machine (no sudo):

- JDK 21 (Temurin) in `~/.local/jdk-21` (the system has only a JRE).
- Android SDK in `~/Android/Sdk`: command-line tools, platform-tools, platforms 36 + 37, build-tools 37, NDK 29.
  Newer command-line tools use `cmdline-tools/latest/bin/android sdk install <pkg>`; `sdkmanager` is deprecated.
- Rust targets: `aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android`.

Environment for Android commands (e.g. in `~/.bashrc`):

```sh
export JAVA_HOME="$HOME/.local/jdk-21"
export ANDROID_HOME="$HOME/Android/Sdk"
export NDK_HOME="$ANDROID_HOME/ndk/29.0.14206865"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"
```

The generated Android project lives in `src-tauri/gen/android` (commit it). It already adds `USE_EXACT_ALARM`.

### Phone over USB

On the phone: Settings › About phone › tap "Build number" 7× → Developer options › **USB debugging** on.
Plug it in, accept the prompt, then `adb devices` should list it.

```sh
bun run android:dev                      # live reload on the phone
bun run tauri android build --debug --apk --target aarch64
adb install -r src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk
```

## Development

```sh
bun install
bun run dev            # frontend only, in the browser (http://localhost:1420)
bun run desktop:dev    # Tauri desktop window — quickest loop
bun run android:dev    # emulator or USB device (adb) with HMR
```

## Builds

```sh
bun run android:build      # APK  → src-tauri/gen/android/app/build/outputs/apk/
bun run android:build:aab  # AAB for Play Store
```

Release builds must be signed — see https://v2.tauri.app/distribute/sign/android/.

## Data

- SQLite (`openlife.db` in the app data dir, e.g. `~/.local/share/com.openlifeapp.app/` on Linux), owned by Rust.
  Schema: `src-tauri/migrations/`, design notes: `docs/database-schema.md`.
- **Never edit a released migration.** Add `000N_*.sql` and register it in `src-tauri/src/db.rs`.
- Frontend data access: typed wrappers + TanStack Query hooks in `src/lib/api/<area>.ts`.
- Rust tests (in-memory DB): `cd src-tauri && cargo test`.

## Adding things

- **UI component:** `bun run ui:add dialog`
- **Rust command:** add a fn in `src-tauri/src/commands.rs`, register it in `generate_handler!` in `lib.rs`, add a typed wrapper to `src/lib/tauri.ts`.
- **Phone features (Android):** local plugin `src-tauri/plugins/phone-guard` (Rust + Kotlin): usage stats,
  launchable apps, and `PauseAccessibilityService` + `PauseActivity` for the pause screen. Rules are pushed from
  `src-tauri/src/phone.rs` into SharedPreferences; the service never touches the database.
- **Tauri plugin:** `bun run tauri add <plugin>` (e.g. `store`, `sql`, `notification`, `haptics`, `barcode-scanner`), then allow its permissions in `src-tauri/capabilities/default.json`.

## Mobile notes

- `viewport-fit=cover` is enabled; use `pt-safe` / `pb-safe` / `pl-safe` / `pr-safe` utilities to respect status bar, nav bar and cutouts.
- Pull-to-refresh, tap highlight and text selection (outside inputs) are disabled for a native feel.
- `isAndroid()` / `currentPlatform()` in `src/lib/tauri.ts` for platform-specific behavior.
- **Reminders** are scheduled by Rust (`src-tauri/src/notifications.rs`) for the next 7 days, re-planned on every
  app open and task change. Scheduling only works on Android/iOS (desktop is a no-op). Without the exact-alarm
  permission Android may deliver them a few minutes late. For on-time reminders, add
  `<uses-permission android:name="android.permission.USE_EXACT_ALARM" />` to
  `src-tauri/gen/android/app/src/main/AndroidManifest.xml` after `android:init` (fine for sideloaded apps).
