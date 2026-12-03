//! Scheduled notifications. This module is the single owner of the app's scheduled
//! notifications: `refresh` cancels everything pending and re-plans from the database.
//! (Future reminders — milestones, daily quote — get planned here too.)
//!
//! Scheduling only works on Android/iOS; on desktop `refresh` is a no-op.

use chrono::{Days, NaiveDate, NaiveDateTime, NaiveTime};
use rusqlite::{Connection, params};
use tauri::{AppHandle, Runtime};

use crate::error::Result;
use crate::tasks::{expand, parse_date};

/// How far ahead reminders are scheduled. `refresh` runs on every app open and task change.
const HORIZON_DAYS: u64 = 7;
/// Keep well under Android's per-app alarm limit (500).
const MAX_SCHEDULED: usize = 64;

#[derive(Debug, Clone, PartialEq)]
pub struct PlannedReminder {
    /// Stable per (task, day, offset), so re-planning yields the same ids.
    pub id: i32,
    pub at: NaiveDateTime,
    pub title: String,
    pub body: String,
}

/// Re-plans all scheduled notifications in the background. Errors are logged, never surfaced.
pub fn refresh<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(e) = schedule(&app) {
            eprintln!("[notifications] scheduling failed: {e}");
        }
    });
}

#[cfg(mobile)]
fn schedule<R: Runtime>(app: &AppHandle<R>) -> Result<()> {
    use crate::db::Db;
    use crate::error::Error;
    use chrono::TimeZone;
    use tauri::Manager;
    use tauri_plugin_notification::{NotificationExt, PermissionState, Schedule};

    let err = |e: tauri_plugin_notification::Error| Error::Notification(e.to_string());
    let n = app.notification();
    if !matches!(n.permission_state().map_err(err)?, PermissionState::Granted) {
        return Ok(());
    }
    let planned = {
        let db = app.state::<Db>();
        let conn = db.conn();
        upcoming_all(&conn, chrono::Local::now().naive_local())?
    };
    n.cancel_all().map_err(err)?;
    for p in planned {
        let Some(local) = chrono::Local.from_local_datetime(&p.at).earliest() else {
            continue; // skipped by a DST jump
        };
        let date = time::OffsetDateTime::from_unix_timestamp(local.timestamp())
            .map_err(|e| Error::Notification(e.to_string()))?;
        n.builder()
            .id(p.id)
            .title(p.title)
            .body(p.body)
            .schedule(Schedule::At {
                date,
                repeating: false,
                allow_while_idle: true,
            })
            .show()
            .map_err(err)?;
    }
    Ok(())
}

#[cfg(not(mobile))]
fn schedule<R: Runtime>(_app: &AppHandle<R>) -> Result<()> {
    Ok(()) // desktop notifications can't be scheduled
}

/// Task reminders firing between `now` and `now + HORIZON_DAYS`, earliest first.
#[cfg_attr(not(mobile), allow(dead_code))]
pub fn upcoming_task_reminders(
    conn: &Connection,
    now: NaiveDateTime,
) -> Result<Vec<PlannedReminder>> {
    let today = now.date();
    let horizon_end = now + chrono::Duration::days(HORIZON_DAYS as i64);

    let mut stmt = conn.prepare(
        "SELECT t.id, t.kind, t.title, t.due_on, t.due_time, t.rrule, t.dtstart_on, t.completed_at,
                r.offset_minutes
         FROM task t JOIN task_reminder r ON r.task_id = t.id AND r.deleted_at IS NULL
         WHERE t.deleted_at IS NULL AND t.archived_at IS NULL AND t.due_time IS NOT NULL",
    )?;
    type Row = (
        String,
        String,
        String,
        Option<String>,
        String,
        Option<String>,
        Option<String>,
        Option<i64>,
        i64,
    );
    let rows: Vec<Row> = stmt
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
                r.get(7)?,
                r.get(8)?,
            ))
        })?
        .collect::<rusqlite::Result<_>>()?;

    let ro = is_romanian(conn)?;
    let mut out = Vec::new();
    for (task_id, kind, title, due_on, due_time, rrule, dtstart_on, completed_at, offset) in rows {
        let Ok(time) = NaiveTime::parse_from_str(&due_time, "%H:%M") else {
            continue;
        };

        let days: Vec<NaiveDate> = if kind == "one_off" {
            match (&due_on, completed_at) {
                (Some(d), None) => vec![parse_date(d)?],
                _ => vec![],
            }
        } else {
            let (Some(rrule), Some(dtstart)) = (rrule, dtstart_on) else {
                continue;
            };
            // Reminders can be up to 7 days early, so look that much further for occurrences.
            let last = today
                .checked_add_days(Days::new(HORIZON_DAYS + 7))
                .unwrap_or(today);
            let mut days = expand(&rrule, parse_date(&dtstart)?, today, last)?;
            let mut closed = conn.prepare_cached(
                "SELECT 1 FROM task_occurrence
                 WHERE task_id = ?1 AND occurs_on = ?2 AND status IN ('done', 'skipped') AND deleted_at IS NULL",
            )?;
            days.retain(|d| {
                !closed
                    .exists(params![task_id, d.to_string()])
                    .unwrap_or(false)
            });
            days
        };

        for day in days {
            let due = day.and_time(time);
            let at = due - chrono::Duration::minutes(offset);
            if at <= now || at > horizon_end {
                continue;
            }
            let when = when_text(day, today, &due_time, ro);
            out.push(PlannedReminder {
                id: stable_id(&format!("task:{task_id}:{day}:{offset}")),
                at,
                title: title.clone(),
                body: when,
            });
        }
    }
    out.sort_by_key(|p| p.at);
    out.truncate(MAX_SCHEDULED);
    Ok(out)
}

/// Everything to schedule: task reminders + habit milestones, earliest first, capped.
#[cfg_attr(not(mobile), allow(dead_code))]
pub fn upcoming_all(conn: &Connection, now: NaiveDateTime) -> Result<Vec<PlannedReminder>> {
    let mut all = upcoming_task_reminders(conn, now)?;
    all.extend(upcoming_milestones(conn, now)?);
    all.sort_by_key(|p| p.at);
    all.truncate(MAX_SCHEDULED);
    Ok(all)
}

/// Habit milestones ("1 week clean") reached within the horizon.
#[cfg_attr(not(mobile), allow(dead_code))]
pub fn upcoming_milestones(conn: &Connection, now: NaiveDateTime) -> Result<Vec<PlannedReminder>> {
    use chrono::{Local, TimeZone};
    let to_local = |ms: i64| {
        chrono::DateTime::from_timestamp_millis(ms).map(|d| d.with_timezone(&Local).naive_local())
    };
    let Some(now_ms) = Local
        .from_local_datetime(&now)
        .earliest()
        .map(|d| d.timestamp_millis())
    else {
        return Ok(vec![]);
    };
    let horizon = now_ms + HORIZON_DAYS as i64 * 86_400_000;
    let ro = is_romanian(conn)?;
    let mut out = Vec::new();
    for h in crate::addictions::list_habits(conn, now_ms)? {
        for (days, at_ms) in
            crate::addictions::milestones_between(h.streak_start_at, now_ms, horizon)
        {
            let Some(at) = to_local(at_ms) else { continue };
            out.push(PlannedReminder {
                id: stable_id(&format!("habit:{}:{}:{days}", h.id, h.streak_start_at)),
                at,
                title: if ro {
                    format!(
                        "{} fără recădere! 🎉",
                        crate::addictions::milestone_label(days, true)
                    )
                } else {
                    format!(
                        "{} clean! 🎉",
                        crate::addictions::milestone_label(days, false)
                    )
                },
                body: if ro {
                    format!("{} — continuă așa.", h.name)
                } else {
                    format!("{} — keep going.", h.name)
                },
            });
        }
    }
    Ok(out)
}

/// Notification language follows the profile (English when there's no profile yet).
fn is_romanian(conn: &Connection) -> Result<bool> {
    use rusqlite::OptionalExtension;
    let locale: Option<String> = conn
        .query_row(
            "SELECT locale FROM profile WHERE deleted_at IS NULL LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()?;
    Ok(locale.as_deref() == Some("ro"))
}

/// "Today at 09:00" / "Azi la 09:00", "Tomorrow at…", "Wed 3 Dec at…" / "mie. 3 dec. la…".
fn when_text(day: NaiveDate, today: NaiveDate, time: &str, ro: bool) -> String {
    use chrono::Datelike;
    if day == today {
        return if ro {
            format!("Azi la {time}")
        } else {
            format!("Today at {time}")
        };
    }
    if Some(day) == today.succ_opt() {
        return if ro {
            format!("Mâine la {time}")
        } else {
            format!("Tomorrow at {time}")
        };
    }
    if ro {
        const WD: [&str; 7] = ["lun.", "mar.", "mie.", "joi", "vin.", "sâm.", "dum."];
        const MO: [&str; 12] = [
            "ian.", "feb.", "mar.", "apr.", "mai", "iun.", "iul.", "aug.", "sept.", "oct.", "nov.",
            "dec.",
        ];
        let wd = WD[day.weekday().num_days_from_monday() as usize];
        format!("{wd} {} {} la {time}", day.day(), MO[day.month0() as usize])
    } else {
        format!("{} at {time}", day.format("%a %-d %b"))
    }
}

/// FNV-1a hash folded into a positive i32 (Android notification ids are ints).
fn stable_id(key: &str) -> i32 {
    let mut h: u32 = 0x811c_9dc5;
    for b in key.bytes() {
        h ^= b as u32;
        h = h.wrapping_mul(0x0100_0193);
    }
    (h & 0x7fff_ffff) as i32
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;
    use crate::tasks::{self, TaskInput, TaskKind};

    fn input(kind: TaskKind, title: &str) -> TaskInput {
        TaskInput {
            kind,
            title: title.into(),
            notes: None,
            priority: 0,
            due_time: Some("09:00".into()),
            end_time: None,
            due_on: None,
            rrule: None,
            dtstart_on: None,
            tag_ids: vec![],
            reminder_offsets: vec![15],
        }
    }

    #[test]
    fn plans_one_off_and_recurring_reminders() {
        let db = Db::open_in_memory().unwrap();
        let mut conn = db.conn();
        let today = parse_date("2026-12-01").unwrap();

        let mut one = input(TaskKind::OneOff, "Dentist");
        one.due_on = Some("2026-12-03".into());
        tasks::create(&mut conn, one, today).unwrap();

        let mut daily = input(TaskKind::Recurring, "Vitamins");
        daily.rrule = Some("FREQ=DAILY".into());
        daily.dtstart_on = Some("2026-12-01".into());
        tasks::create(&mut conn, daily, today).unwrap();

        // 10:00 on Dec 1st: today's 08:45 vitamin reminder already passed.
        let now = today.and_hms_opt(10, 0, 0).unwrap();
        let planned = upcoming_task_reminders(&conn, now).unwrap();

        let vitamins: Vec<_> = planned.iter().filter(|p| p.title == "Vitamins").collect();
        assert_eq!(vitamins.len(), 7); // Dec 2 … Dec 8
        assert_eq!(
            vitamins[0].at,
            parse_date("2026-12-02")
                .unwrap()
                .and_hms_opt(8, 45, 0)
                .unwrap()
        );
        assert_eq!(vitamins[0].body, "Tomorrow at 09:00");

        let dentist: Vec<_> = planned.iter().filter(|p| p.title == "Dentist").collect();
        assert_eq!(dentist.len(), 1);
        assert_eq!(
            dentist[0].at,
            parse_date("2026-12-03")
                .unwrap()
                .and_hms_opt(8, 45, 0)
                .unwrap()
        );

        // Ids are stable across re-planning.
        assert_eq!(planned, upcoming_task_reminders(&conn, now).unwrap());
    }

    #[test]
    fn reminders_need_a_time() {
        let db = Db::open_in_memory().unwrap();
        let mut t = input(TaskKind::OneOff, "x");
        t.due_time = None;
        assert!(tasks::create(&mut db.conn(), t, parse_date("2026-12-01").unwrap()).is_err());
    }
}

#[cfg(test)]
mod milestone_tests {
    use super::*;
    use crate::addictions::{HabitInput, save_habit};
    use crate::db::{Db, now_ms};

    #[test]
    fn plans_milestones_within_horizon() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn();
        // Clean for 5 days and a bit: next milestones are day 7 (in <2 days) — day 14 is beyond 7 days.
        let start = now_ms() - 5 * 86_400_000 - 3_600_000;
        save_habit(
            &conn,
            None,
            HabitInput {
                name: "Smoking".into(),
                color: None,
                tracking_since_at: start,
            },
        )
        .unwrap();
        let planned = upcoming_milestones(&conn, chrono::Local::now().naive_local()).unwrap();
        assert_eq!(planned.len(), 1);
        assert_eq!(planned[0].title, "1 week clean! 🎉");
        assert_eq!(planned[0].body, "Smoking — keep going.");
    }
}

#[cfg(test)]
mod locale_tests {
    use super::*;

    #[test]
    fn romanian_reminder_text() {
        let d = |s: &str| NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap();
        assert_eq!(
            when_text(d("2026-12-01"), d("2026-12-01"), "09:00", true),
            "Azi la 09:00"
        );
        assert_eq!(
            when_text(d("2026-12-02"), d("2026-12-01"), "09:00", true),
            "Mâine la 09:00"
        );
        assert_eq!(
            when_text(d("2026-12-03"), d("2026-12-01"), "09:00", true),
            "joi 3 dec. la 09:00"
        );
        assert_eq!(
            when_text(d("2026-12-03"), d("2026-12-01"), "09:00", false),
            "Thu 3 Dec at 09:00"
        );
    }
}
