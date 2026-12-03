const COMMANDS: &[&str] = &[
    "status",
    "open_usage_settings",
    "open_accessibility_settings",
    "usage_today",
    "installed_apps",
    "set_rules",
    "request_background",
    "open_autostart_settings",
    "open_battery_settings",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
