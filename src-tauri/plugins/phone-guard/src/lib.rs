use tauri::{
    Manager, Runtime,
    plugin::{Builder, TauriPlugin},
};

pub use models::*;

#[cfg(desktop)]
mod desktop;
#[cfg(mobile)]
mod mobile;

mod commands;
mod error;
mod models;

pub use error::{Error, Result};

#[cfg(desktop)]
use desktop::PhoneGuard;
#[cfg(mobile)]
use mobile::PhoneGuard;

/// Extensions to [`tauri::App`], [`tauri::AppHandle`] and [`tauri::Window`] to access the phone-guard APIs.
pub trait PhoneGuardExt<R: Runtime> {
    fn phone_guard(&self) -> &PhoneGuard<R>;
}

impl<R: Runtime, T: Manager<R>> crate::PhoneGuardExt<R> for T {
    fn phone_guard(&self) -> &PhoneGuard<R> {
        self.state::<PhoneGuard<R>>().inner()
    }
}

/// Phone-addiction tools (Android): usage stats, and a pause screen before chosen apps.
/// Initializes the plugin.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("phone-guard")
        .invoke_handler(tauri::generate_handler![
            commands::status,
            commands::open_usage_settings,
            commands::open_accessibility_settings,
            commands::usage_today,
            commands::installed_apps,
            commands::set_rules,
            commands::request_background,
            commands::open_autostart_settings,
            commands::open_battery_settings
        ])
        .setup(|app, api| {
            #[cfg(mobile)]
            let phone_guard = mobile::init(app, api)?;
            #[cfg(desktop)]
            let phone_guard = desktop::init(app, api)?;
            app.manage(phone_guard);
            Ok(())
        })
        .build()
}
