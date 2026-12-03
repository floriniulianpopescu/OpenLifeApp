use serde::de::DeserializeOwned;
use tauri::{
    AppHandle, Runtime,
    plugin::{PluginApi, PluginHandle},
};

use crate::models::*;

// Android-only: OpenLife is not built for iOS.
pub fn init<R: Runtime, C: DeserializeOwned>(
    _app: &AppHandle<R>,
    api: PluginApi<R, C>,
) -> crate::Result<PhoneGuard<R>> {
    #[cfg(target_os = "android")]
    let handle = api.register_android_plugin("com.openlifeapp.phoneguard", "PhoneGuardPlugin")?;
    Ok(PhoneGuard(handle))
}

/// Android implementation (Kotlin: android/src/main/java/PhoneGuardPlugin.kt).
pub struct PhoneGuard<R: Runtime>(PluginHandle<R>);

impl<R: Runtime> PhoneGuard<R> {
    pub fn status(&self) -> crate::Result<Status> {
        Ok(self.0.run_mobile_plugin("status", Empty {})?)
    }
    pub fn open_usage_settings(&self) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("openUsageSettings", Empty {})?;
        Ok(())
    }
    pub fn open_accessibility_settings(&self) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("openAccessibilitySettings", Empty {})?;
        Ok(())
    }
    pub fn usage_today(&self) -> crate::Result<UsageToday> {
        Ok(self.0.run_mobile_plugin("usageToday", Empty {})?)
    }
    pub fn installed_apps(&self) -> crate::Result<Vec<InstalledApp>> {
        #[derive(serde::Deserialize)]
        struct Wrapper {
            apps: Vec<InstalledApp>,
        }
        Ok(self
            .0
            .run_mobile_plugin::<Wrapper>("installedApps", Empty {})?
            .apps)
    }
    pub fn request_background(&self) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("requestBackground", Empty {})?;
        Ok(())
    }
    pub fn open_autostart_settings(&self) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("openAutostartSettings", Empty {})?;
        Ok(())
    }
    pub fn open_battery_settings(&self) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("openBatterySettings", Empty {})?;
        Ok(())
    }
    pub fn set_rules(&self, rules: Rules) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("setRules", rules)?;
        Ok(())
    }
}
