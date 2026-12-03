//! Addictions › habit counters (non-phone): time since last relapse, full relapse history,
//! streak statistics, WHYs (reasons to quit, optional photo) and milestone notifications.
//! Phone addiction (usage stats, blocking) comes later with the Kotlin plugin.

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use crate::db::{Db, new_id, now_ms};
use crate::error::{Error, Result, invalid};
use crate::notifications;

/// Streak lengths (days) that get a celebration; after a year, every full year.
pub const MILESTONES: [i64; 11] = [1, 3, 7, 14, 21, 30, 60, 90, 180, 270, 365];
const DAY_MS: i64 = 86_400_000;

// ---------------------------------------------------------------------------------------------
// Types (mirrored in src/lib/api/addictions.ts)
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HabitInput {
    pub name: String,
    pub color: Option<String>,
    /// When the clean streak began (epoch ms) — for a habit quit before installing the app.
    pub tracking_since_at: i64,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Habit {
    pub id: String,
    pub name: String,
    pub color: Option<String>,
    pub tracking_since_at: i64,
    /// Start of the current clean streak: last relapse, or tracking start.
    pub streak_start_at: i64,
    pub best_streak_ms: i64,
    /// Mean length of completed streaks (None before the first relapse).
    pub average_streak_ms: Option<i64>,
    pub relapse_count: i64,
    pub whys_count: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RelapseInput {
    pub occurred_at: i64,
    pub trigger: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Relapse {
    pub id: String,
    pub occurred_at: i64,
    pub trigger: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhyInput {
    /// None = phone addiction.
    pub habit_id: Option<String>,
    pub text: String,
    pub photo_path: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Why {
    pub id: String,
    pub habit_id: Option<String>,
    pub text: String,
    pub photo_path: Option<String>,
}

// ---------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------

#[tauri::command]
pub async fn habits_list(db: State<'_, Db>) -> Result<Vec<Habit>> {
    list_habits(&db.conn(), now_ms())
}

#[tauri::command]
pub async fn habit_save(
    app: AppHandle,
    db: State<'_, Db>,
    id: Option<String>,
    input: HabitInput,
) -> Result<String> {
    let id = save_habit(&db.conn(), id.as_deref(), input)?;
    notifications::refresh(&app);
    Ok(id)
}

#[tauri::command]
pub async fn habit_delete(app: AppHandle, db: State<'_, Db>, id: String) -> Result<()> {
    let n = db.conn().execute(
        "UPDATE habit SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1 AND deleted_at IS NULL",
        params![id, now_ms()],
    )?;
    if n == 0 {
        return Err(Error::NotFound);
    }
    notifications::refresh(&app);
    Ok(())
}

#[tauri::command]
pub async fn relapses_list(db: State<'_, Db>, habit_id: String) -> Result<Vec<Relapse>> {
    let conn = db.conn();
    let mut stmt = conn.prepare(
        "SELECT id, occurred_at, trigger, note FROM relapse WHERE habit_id = ?1 AND deleted_at IS NULL
         ORDER BY occurred_at DESC",
    )?;
    let rows = stmt.query_map([habit_id], |r| {
        Ok(Relapse {
            id: r.get(0)?,
            occurred_at: r.get(1)?,
            trigger: r.get(2)?,
            note: r.get(3)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

#[tauri::command]
pub async fn relapse_add(
    app: AppHandle,
    db: State<'_, Db>,
    habit_id: String,
    input: RelapseInput,
) -> Result<String> {
    let id = add_relapse(&db.conn(), &habit_id, input, now_ms())?;
    notifications::refresh(&app);
    Ok(id)
}

#[tauri::command]
pub async fn relapse_delete(app: AppHandle, db: State<'_, Db>, id: String) -> Result<()> {
    db.conn().execute(
        "UPDATE relapse SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1",
        params![id, now_ms()],
    )?;
    notifications::refresh(&app);
    Ok(())
}

/// WHYs of a habit, or of phone addiction when `habit_id` is None.
#[tauri::command]
pub async fn whys_list(db: State<'_, Db>, habit_id: Option<String>) -> Result<Vec<Why>> {
    let conn = db.conn();
    let mut stmt = conn.prepare(
        "SELECT id, habit_id, text, photo_path FROM why WHERE habit_id IS ?1 AND deleted_at IS NULL ORDER BY sort_order",
    )?;
    let rows = stmt.query_map([habit_id], |r| {
        Ok(Why {
            id: r.get(0)?,
            habit_id: r.get(1)?,
            text: r.get(2)?,
            photo_path: r.get(3)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

#[tauri::command]
pub async fn why_save(db: State<'_, Db>, id: Option<String>, input: WhyInput) -> Result<String> {
    save_why(&db.conn(), id.as_deref(), input)
}

#[tauri::command]
pub async fn why_delete(db: State<'_, Db>, id: String) -> Result<()> {
    db.conn().execute(
        "UPDATE why SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1",
        params![id, now_ms()],
    )?;
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Logic
// ---------------------------------------------------------------------------------------------

pub fn save_habit(conn: &Connection, id: Option<&str>, i: HabitInput) -> Result<String> {
    let name = i.name.trim();
    if name.is_empty() {
        return invalid("Name is required");
    }
    let now = now_ms();
    if i.tracking_since_at > now + 60_000 {
        return invalid("The start can't be in the future");
    }
    match id {
        Some(id) => {
            let n = conn.execute(
                "UPDATE habit SET name = ?2, color = ?3, tracking_since_at = ?4, updated_at = ?5
                 WHERE id = ?1 AND deleted_at IS NULL",
                params![id, name, i.color, i.tracking_since_at, now],
            )?;
            if n == 0 {
                return Err(Error::NotFound);
            }
            Ok(id.to_string())
        }
        None => {
            let id = new_id();
            let order: f64 = conn.query_row(
                "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM habit WHERE deleted_at IS NULL",
                [],
                |r| r.get(0),
            )?;
            conn.execute(
                "INSERT INTO habit (id, name, color, tracking_since_at, sort_order, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
                params![id, name, i.color, i.tracking_since_at, order, now],
            )?;
            Ok(id)
        }
    }
}

pub fn add_relapse(conn: &Connection, habit_id: &str, i: RelapseInput, now: i64) -> Result<String> {
    let since: i64 = conn
        .query_row(
            "SELECT tracking_since_at FROM habit WHERE id = ?1 AND deleted_at IS NULL",
            [habit_id],
            |r| r.get(0),
        )
        .optional()?
        .ok_or(Error::NotFound)?;
    if i.occurred_at > now + 60_000 {
        return invalid("A relapse can't be in the future");
    }
    if i.occurred_at < since {
        return invalid("That's before you started tracking this habit");
    }
    let clean = |s: Option<String>| s.map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
    let id = new_id();
    conn.execute(
        "INSERT INTO relapse (id, habit_id, occurred_at, trigger, note, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
        params![
            id,
            habit_id,
            i.occurred_at,
            clean(i.trigger),
            clean(i.note),
            now
        ],
    )?;
    Ok(id)
}

pub fn save_why(conn: &Connection, id: Option<&str>, i: WhyInput) -> Result<String> {
    let text = i.text.trim();
    if text.is_empty() {
        return invalid("Write your reason");
    }
    let now = now_ms();
    match id {
        Some(id) => {
            conn.execute(
                "UPDATE why SET text = ?2, photo_path = ?3, updated_at = ?4 WHERE id = ?1 AND deleted_at IS NULL",
                params![id, text, i.photo_path, now],
            )?;
            Ok(id.to_string())
        }
        None => {
            let id = new_id();
            let order: f64 = conn.query_row(
                "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM why WHERE habit_id IS ?1",
                [&i.habit_id],
                |r| r.get(0),
            )?;
            conn.execute(
                "INSERT INTO why (id, habit_id, text, photo_path, sort_order, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
                params![id, i.habit_id, text, i.photo_path, order, now],
            )?;
            Ok(id)
        }
    }
}

/// Habits with streak statistics as of `now`.
pub fn list_habits(conn: &Connection, now: i64) -> Result<Vec<Habit>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, color, tracking_since_at,
                (SELECT count(*) FROM why w WHERE w.habit_id = h.id AND w.deleted_at IS NULL)
         FROM habit h WHERE deleted_at IS NULL AND archived_at IS NULL ORDER BY sort_order",
    )?;
    let rows: Vec<(String, String, Option<String>, i64, i64)> = stmt
        .query_map([], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
        })?
        .collect::<rusqlite::Result<_>>()?;
    let mut relapses = conn.prepare_cached(
        "SELECT occurred_at FROM relapse WHERE habit_id = ?1 AND deleted_at IS NULL ORDER BY occurred_at",
    )?;
    let mut out = Vec::new();
    for (id, name, color, since, whys_count) in rows {
        let times: Vec<i64> = relapses
            .query_map([&id], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        let s = streaks(since, &times, now);
        out.push(Habit {
            id,
            name,
            color,
            tracking_since_at: since,
            streak_start_at: s.current_start,
            best_streak_ms: s.best,
            average_streak_ms: s.average,
            relapse_count: times.len() as i64,
            whys_count,
        });
    }
    Ok(out)
}

struct Streaks {
    current_start: i64,
    best: i64,
    average: Option<i64>,
}

/// Streaks are the gaps between tracking start, each relapse, and now (the current one).
fn streaks(since: i64, relapses: &[i64], now: i64) -> Streaks {
    let mut points = vec![since];
    points.extend(relapses.iter().copied().filter(|t| *t >= since));
    let completed: Vec<i64> = points.windows(2).map(|w| w[1] - w[0]).collect();
    let current_start = *points.last().expect("non-empty");
    let current = (now - current_start).max(0);
    Streaks {
        current_start,
        best: completed
            .iter()
            .copied()
            .chain([current])
            .max()
            .unwrap_or(0),
        average: (!completed.is_empty())
            .then(|| completed.iter().sum::<i64>() / completed.len() as i64),
    }
}

/// The next milestone (in days) after `days` clean.
pub fn next_milestone(days: i64) -> i64 {
    MILESTONES
        .iter()
        .copied()
        .find(|m| *m > days)
        .unwrap_or_else(|| (days / 365 + 1) * 365)
}

/// Milestone moments (epoch ms) between `from` and `to` for a streak that began at `start`.
pub fn milestones_between(start: i64, from: i64, to: i64) -> Vec<(i64, i64)> {
    let mut out = Vec::new();
    let mut days = ((from - start).max(0)) / DAY_MS;
    loop {
        let m = next_milestone(days);
        let at = start + m * DAY_MS;
        if at > to {
            break;
        }
        if at > from {
            out.push((m, at));
        }
        days = m;
    }
    out
}

/// "1 day", "1 week", "3 months", "1 year"… (`ro` = Romanian: "1 zi", "3 săptămâni", "20 de zile").
pub fn milestone_label(days: i64, ro: bool) -> String {
    let (n, unit) = match days {
        d if d % 365 == 0 => (d / 365, 3),
        d if d >= 30 && d % 30 == 0 => (d / 30, 2),
        d if d % 7 == 0 => (d / 7, 1),
        d => (d, 0),
    };
    if ro {
        let forms = [
            ("zi", "zile"),
            ("săptămână", "săptămâni"),
            ("lună", "luni"),
            ("an", "ani"),
        ][unit];
        let rem = n % 100;
        match n {
            1 => format!("1 {}", forms.0),
            _ if n == 0 || (1..=19).contains(&rem) => format!("{n} {}", forms.1),
            _ => format!("{n} de {}", forms.1),
        }
    } else {
        let word = ["day", "week", "month", "year"][unit];
        if n == 1 {
            format!("1 {word}")
        } else {
            format!("{n} {word}s")
        }
    }
}

// ---------------------------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    const T0: i64 = 1_780_000_000_000;

    #[test]
    fn streak_statistics() {
        // Tracking from T0, relapses after 10 and then 4 more days; now 3 days later.
        let r = [T0 + 10 * DAY_MS, T0 + 14 * DAY_MS];
        let s = streaks(T0, &r, T0 + 17 * DAY_MS);
        assert_eq!(s.current_start, T0 + 14 * DAY_MS);
        assert_eq!(s.best, 10 * DAY_MS);
        assert_eq!(s.average, Some(7 * DAY_MS));
        // No relapses: the current streak is the best, no average.
        let s = streaks(T0, &[], T0 + 2 * DAY_MS);
        assert_eq!((s.best, s.average), (2 * DAY_MS, None));
    }

    #[test]
    fn milestones() {
        assert_eq!(next_milestone(0), 1);
        assert_eq!(next_milestone(7), 14);
        assert_eq!(next_milestone(400), 730);
        let hits = milestones_between(T0, T0 + 2 * DAY_MS, T0 + 15 * DAY_MS);
        assert_eq!(hits.iter().map(|h| h.0).collect::<Vec<_>>(), vec![3, 7, 14]);
        assert_eq!(milestone_label(7, false), "1 week");
        assert_eq!(milestone_label(90, false), "3 months");
        assert_eq!(milestone_label(730, false), "2 years");
        assert_eq!(milestone_label(21, false), "3 weeks");
        assert_eq!(milestone_label(1, true), "1 zi");
        assert_eq!(milestone_label(14, true), "2 săptămâni");
        assert_eq!(milestone_label(21 * 7, true), "21 de săptămâni");
    }

    #[test]
    fn relapses_validate_and_feed_the_list() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn();
        let now = now_ms();
        let id = save_habit(
            &conn,
            None,
            HabitInput {
                name: "Smoking".into(),
                color: None,
                tracking_since_at: now - 30 * DAY_MS,
            },
        )
        .unwrap();
        let rel = |at: i64| RelapseInput {
            occurred_at: at,
            trigger: Some(" stress ".into()),
            note: None,
        };
        assert!(add_relapse(&conn, &id, rel(now - 40 * DAY_MS), now).is_err()); // before tracking
        assert!(add_relapse(&conn, &id, rel(now + DAY_MS), now).is_err()); // future
        add_relapse(&conn, &id, rel(now - 5 * DAY_MS), now).unwrap();
        save_why(
            &conn,
            None,
            WhyInput {
                habit_id: Some(id.clone()),
                text: "My lungs".into(),
                photo_path: None,
            },
        )
        .unwrap();

        let h = &list_habits(&conn, now).unwrap()[0];
        assert_eq!((h.relapse_count, h.whys_count), (1, 1));
        assert_eq!(h.streak_start_at, now - 5 * DAY_MS);
        assert_eq!(h.best_streak_ms, 25 * DAY_MS);
    }
}
