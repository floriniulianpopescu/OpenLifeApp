use tauri::{AppHandle, Runtime, command};

use crate::{PhoneGuardExt, Result, models::*};

#[command]
pub(crate) async fn status<R: Runtime>(app: AppHandle<R>) -> Result<Status> {
    app.phone_guard().status()
}

#[command]
pub(crate) async fn open_usage_settings<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.phone_guard().open_usage_settings()
}

#[command]
pub(crate) async fn open_accessibility_settings<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.phone_guard().open_accessibility_settings()
}

#[command]
pub(crate) async fn usage_today<R: Runtime>(app: AppHandle<R>) -> Result<UsageToday> {
    app.phone_guard().usage_today()
}

#[command]
pub(crate) async fn installed_apps<R: Runtime>(app: AppHandle<R>) -> Result<Vec<InstalledApp>> {
    app.phone_guard().installed_apps()
}

#[command]
pub(crate) async fn set_rules<R: Runtime>(app: AppHandle<R>, rules: Rules) -> Result<()> {
    app.phone_guard().set_rules(rules)
}

#[command]
pub(crate) async fn request_background<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.phone_guard().request_background()
}

#[command]
pub(crate) async fn open_autostart_settings<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.phone_guard().open_autostart_settings()
}

#[command]
pub(crate) async fn open_battery_settings<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.phone_guard().open_battery_settings()
}
