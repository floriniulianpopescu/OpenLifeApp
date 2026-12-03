//! Phone addiction (Android): which apps get a pause screen, and syncing those rules to the
//! phone-guard plugin. Usage stats are read live from the plugin; the WHYs come from `why`
//! rows with no habit.

use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use tauri_plugin_phone_guard::{AppRule, PauseLabels, PhoneGuardExt, Rules};

use crate::db::{Db, new_id, now_ms};
use crate::error::{Error, Result, invalid};

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ManagedApp {
    pub id: String,
    pub package_name: String,
    pub label: String,
    pub pause_seconds: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Labels {
    pub breathe: String,
    pub open_anyway: String,
    pub not_now: String,
}

#[tauri::command]
pub async fn phone_apps_list(db: State<'_, Db>) -> Result<Vec<ManagedApp>> {
    list(&db.conn())
}

/// Adds an app (or updates its pause length).
#[tauri::command]
pub async fn phone_app_save(
    db: State<'_, Db>,
    package_name: String,
    label: String,
    pause_seconds: i64,
) -> Result<()> {
    save(&db.conn(), &package_name, &label, pause_seconds)
}

#[tauri::command]
pub async fn phone_app_delete(db: State<'_, Db>, id: String) -> Result<()> {
    db.conn().execute(
        "UPDATE managed_app SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1",
        params![id, now_ms()],
    )?;
    Ok(())
}

/// Pushes the current rules (apps, phone WHYs, translated labels) to the pause service.
#[tauri::command]
pub async fn phone_sync(app: AppHandle, db: State<'_, Db>, labels: Labels) -> Result<()> {
    let rules = rules(&db.conn(), labels)?;
    app.phone_guard()
        .set_rules(rules)
        .map_err(|e| Error::Invalid(e.to_string()))
}

pub fn list(conn: &Connection) -> Result<Vec<ManagedApp>> {
    let mut stmt = conn.prepare(
        "SELECT id, package_name, label, pause_seconds FROM managed_app WHERE deleted_at IS NULL
         ORDER BY label COLLATE NOCASE",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(ManagedApp {
            id: r.get(0)?,
            package_name: r.get(1)?,
            label: r.get(2)?,
            pause_seconds: r.get(3)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn save(conn: &Connection, package_name: &str, label: &str, pause_seconds: i64) -> Result<()> {
    let package_name = package_name.trim();
    if package_name.is_empty() || package_name.contains(char::is_whitespace) {
        return invalid("Invalid app");
    }
    if !(3..=300).contains(&pause_seconds) {
        return invalid("Pause must be between 3 and 300 seconds");
    }
    let now = now_ms();
    let updated = conn.execute(
        "UPDATE managed_app SET label = ?2, pause_seconds = ?3, updated_at = ?4
         WHERE package_name = ?1 AND deleted_at IS NULL",
        params![package_name, label, pause_seconds, now],
    )?;
    if updated == 0 {
        conn.execute(
            "INSERT INTO managed_app (id, package_name, label, pause_seconds, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
            params![new_id(), package_name, label, pause_seconds, now],
        )?;
    }
    Ok(())
}

pub fn rules(conn: &Connection, labels: Labels) -> Result<Rules> {
    let apps = list(conn)?
        .into_iter()
        .filter_map(|a| {
            a.pause_seconds.map(|s| AppRule {
                package_name: a.package_name,
                pause_seconds: s,
            })
        })
        .collect();
    let mut stmt = conn.prepare(
        "SELECT text FROM why WHERE habit_id IS NULL AND deleted_at IS NULL ORDER BY sort_order",
    )?;
    let whys = stmt
        .query_map([], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(Rules {
        apps,
        whys,
        labels: PauseLabels {
            breathe: labels.breathe,
            open_anyway: labels.open_anyway,
            not_now: labels.not_now,
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rules_include_paused_apps_and_phone_whys() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn();
        save(&conn, "com.instagram.android", "Instagram", 10).unwrap();
        save(&conn, "com.instagram.android", "Instagram", 20).unwrap(); // update, not duplicate
        assert!(save(&conn, "x", "X", 1).is_err());
        crate::addictions::save_why(
            &conn,
            None,
            crate::addictions::WhyInput {
                habit_id: None,
                text: "Be present".into(),
                photo_path: None,
            },
        )
        .unwrap();
        let labels = Labels {
            breathe: "b".into(),
            open_anyway: "o".into(),
            not_now: "n".into(),
        };
        let r = rules(&conn, labels).unwrap();
        assert_eq!(r.apps.len(), 1);
        assert_eq!(r.apps[0].pause_seconds, 20);
        assert_eq!(r.whys, vec!["Be present".to_string()]);
    }
}
