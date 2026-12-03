use serde::{Deserialize, Serialize};

/// Which Android permissions the phone features have.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// false on desktop.
    pub supported: bool,
    /// "Usage access" (PACKAGE_USAGE_STATS) granted in Settings.
    pub usage_access: bool,
    /// The pause-screen accessibility service is connected and working.
    pub accessibility: bool,
    /// Enabled in Settings but not connected (killed, e.g. swiped away on HyperOS).
    pub accessibility_stuck: bool,
    /// Allowed to restart the service itself (WRITE_SECURE_SETTINGS granted via adb).
    pub self_repair: bool,
    /// Exempt from battery optimisation (otherwise HyperOS & co. freeze the pause service).
    pub background_allowed: bool,
    /// Xiaomi / Redmi / POCO: also needs Autostart + "No restrictions" in HyperOS settings.
    pub xiaomi: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUsage {
    pub package_name: String,
    pub label: String,
    pub foreground_ms: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageToday {
    pub total_ms: i64,
    pub unlocks: i64,
    pub apps: Vec<AppUsage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledApp {
    pub package_name: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppRule {
    pub package_name: String,
    pub pause_seconds: i64,
}

/// Snapshot the accessibility service keeps in memory (stored in SharedPreferences).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rules {
    pub apps: Vec<AppRule>,
    /// Shown on the pause screen (one at random).
    pub whys: Vec<String>,
    /// Pause-screen texts, already translated.
    pub labels: PauseLabels,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PauseLabels {
    pub breathe: String,
    pub open_anyway: String,
    pub not_now: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Empty {}
