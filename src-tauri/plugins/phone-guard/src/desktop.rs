use serde::de::DeserializeOwned;
use tauri::{AppHandle, Runtime, plugin::PluginApi};

use crate::models::*;

pub fn init<R: Runtime, C: DeserializeOwned>(
    app: &AppHandle<R>,
    _api: PluginApi<R, C>,
) -> crate::Result<PhoneGuard<R>> {
    Ok(PhoneGuard(app.clone()))
}

/// Desktop stand-in: phone features are Android-only, so everything reports "unsupported".
pub struct PhoneGuard<R: Runtime>(#[allow(dead_code)] AppHandle<R>);

impl<R: Runtime> PhoneGuard<R> {
    pub fn status(&self) -> crate::Result<Status> {
        Ok(Status::default())
    }
    pub fn open_usage_settings(&self) -> crate::Result<()> {
        Ok(())
    }
    pub fn open_accessibility_settings(&self) -> crate::Result<()> {
        Ok(())
    }
    pub fn usage_today(&self) -> crate::Result<UsageToday> {
        Ok(UsageToday::default())
    }
    pub fn installed_apps(&self) -> crate::Result<Vec<InstalledApp>> {
        Ok(vec![])
    }
    pub fn request_background(&self) -> crate::Result<()> {
        Ok(())
    }
    pub fn open_autostart_settings(&self) -> crate::Result<()> {
        Ok(())
    }
    pub fn open_battery_settings(&self) -> crate::Result<()> {
        Ok(())
    }
    pub fn set_rules(&self, _rules: Rules) -> crate::Result<()> {
        Ok(())
    }
}
