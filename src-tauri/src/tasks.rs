//! Tasks: one-off and recurring (iCal RRULE), with per-occurrence history and carry-over.
//!
//! Carry-over (see docs/product-decisions.md):
//! - `merge` (repeats daily or more often): older pending occurrences become `missed` and the newest
//!   one is flagged `overdue_since`, so only one item is shown.
//! - `separate` (repeats weekly or less often): every missed occurrence stays pending on its own.
//!
//! The frontend passes the user's local `today` ('YYYY-MM-DD'); Rust never guesses the timezone.

use chrono::{Days, NaiveDate, TimeZone};
use rrule::{RRuleSet, Tz};
use rusqlite::{Connection, OptionalExtension, Row, Transaction, params};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use crate::db::{Db, new_id, now_ms};
use crate::error::{Error, Result, invalid};
use crate::notifications;

// ---------------------------------------------------------------------------------------------
// Types shared with the frontend (src/lib/api/tasks.ts)
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskKind {
    OneOff,
    Recurring,
}

impl TaskKind {
    fn as_str(self) -> &'static str {
        match self {
            TaskKind::OneOff => "one_off",
            TaskKind::Recurring => "recurring",
        }
    }
    fn parse(s: &str) -> Self {
        if s == "recurring" {
            TaskKind::Recurring
        } else {
            TaskKind::OneOff
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskInput {
    pub kind: TaskKind,
    pub title: String,
    pub notes: Option<String>,
    #[serde(default)]
    pub priority: i64,
    pub due_time: Option<String>,
    /// One-off deadline.
    pub due_on: Option<String>,
    /// Recurring: RRULE body, e.g. "FREQ=WEEKLY;BYDAY=MO,TH" (a leading "RRULE:" is accepted).
    pub rrule: Option<String>,
    /// Recurring: first occurrence date; defaults to today.
    pub dtstart_on: Option<String>,
    /// Replaces the task's tags.
    #[serde(default)]
    pub tag_ids: Vec<String>,
    /// End of a time range (e.g. 10:00–11:00); requires `due_time` and must be after it.
    #[serde(default)]
    pub end_time: Option<String>,
    /// Minutes before the due time (0 = at the due time). Requires `due_time`.
    #[serde(default)]
    pub reminder_offsets: Vec<i64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub kind: TaskKind,
    pub title: String,
    pub notes: Option<String>,
    pub priority: i64,
    pub sort_order: f64,
    pub due_time: Option<String>,
    pub end_time: Option<String>,
    pub due_on: Option<String>,
    pub completed_at: Option<i64>,
    pub rrule: Option<String>,
    pub dtstart_on: Option<String>,
    pub carry_over: Option<String>,
    pub created_at: i64,
    pub tag_ids: Vec<String>,
    pub reminder_offsets: Vec<i64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Occurrence {
    pub id: String,
    pub task_id: String,
    pub title: String,
    pub priority: i64,
    pub sort_order: f64,
    pub occurs_on: String,
    pub due_time: Option<String>,
    pub end_time: Option<String>,
    pub status: String,
    /// Merge mode: first day this chore was missed in a row.
    pub overdue_since: Option<String>,
    pub completed_at: Option<i64>,
    /// Pending and due before today (or carrying missed days).
    pub overdue: bool,
    pub tag_ids: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TasksOverview {
    pub today: String,
    /// Recurring: everything pending up to today, plus what was completed today. Manual order.
    pub recurring: Vec<Occurrence>,
    /// One-offs still open, plus those completed today. Overdue/earliest first, then no deadline.
    pub one_offs: Vec<Task>,
}

// ---------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------

/// Materializes recurring occurrences up to `today`, then returns what's due.
/// `day_start_ms` = local midnight of `today` as epoch ms (to find items completed today).
/// Also re-plans reminders, so opening the app keeps the next 7 days scheduled.
#[tauri::command]
pub async fn tasks_overview(
    app: AppHandle,
    db: State<'_, Db>,
    today: String,
    day_start_ms: i64,
) -> Result<TasksOverview> {
    let result = overview(&mut db.conn(), parse_date(&today)?, day_start_ms)?;
    notifications::refresh(&app);
    Ok(result)
}

/// Calendar view: tasks per day between `from` and `to` (at most ~2 months).
#[tauri::command]
pub async fn tasks_calendar(
    db: State<'_, Db>,
    from: String,
    to: String,
    today: String,
) -> Result<Vec<CalendarItem>> {
    calendar(
        &mut db.conn(),
        parse_date(&from)?,
        parse_date(&to)?,
        parse_date(&today)?,
    )
}

#[tauri::command]
pub async fn tasks_list(db: State<'_, Db>) -> Result<Vec<Task>> {
    let conn = db.conn();
    let mut stmt = conn.prepare(&format!(
        "SELECT {TASK_COLS} FROM task WHERE deleted_at IS NULL AND archived_at IS NULL
         ORDER BY kind DESC, sort_order"
    ))?;
    let rows = stmt.query_map([], task_from_row)?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

#[tauri::command]
pub async fn task_create(
    app: AppHandle,
    db: State<'_, Db>,
    input: TaskInput,
    today: String,
) -> Result<Task> {
    let task = create(&mut db.conn(), input, parse_date(&today)?)?;
    notifications::refresh(&app);
    Ok(task)
}

#[tauri::command]
pub async fn task_update(
    app: AppHandle,
    db: State<'_, Db>,
    id: String,
    input: TaskInput,
    today: String,
) -> Result<Task> {
    let task = update(&mut db.conn(), &id, input, parse_date(&today)?)?;
    notifications::refresh(&app);
    Ok(task)
}

#[tauri::command]
pub async fn task_delete(app: AppHandle, db: State<'_, Db>, id: String) -> Result<()> {
    let now = now_ms();
    let n = db.conn().execute(
        "UPDATE task SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1 AND deleted_at IS NULL",
        params![id, now],
    )?;
    if n == 0 {
        return Err(Error::NotFound);
    }
    notifications::refresh(&app);
    Ok(())
}

/// Tick / untick a one-off task.
#[tauri::command]
pub async fn task_set_completed(
    app: AppHandle,
    db: State<'_, Db>,
    id: String,
    completed: bool,
) -> Result<()> {
    let now = now_ms();
    let n = db.conn().execute(
        "UPDATE task SET completed_at = ?2, updated_at = ?3
         WHERE id = ?1 AND kind = 'one_off' AND deleted_at IS NULL",
        params![id, completed.then_some(now), now],
    )?;
    if n == 0 {
        return Err(Error::NotFound);
    }
    notifications::refresh(&app);
    Ok(())
}

/// Set a recurring occurrence to 'pending' | 'done' | 'skipped'.
#[tauri::command]
pub async fn occurrence_set_status(
    app: AppHandle,
    db: State<'_, Db>,
    id: String,
    status: String,
) -> Result<()> {
    set_occurrence_status(&db.conn(), &id, &status)?;
    notifications::refresh(&app);
    Ok(())
}

/// Manual ordering: the frontend computes the new fractional `sort_order` (between its neighbours).
#[tauri::command]
pub async fn task_move(db: State<'_, Db>, id: String, sort_order: f64) -> Result<()> {
    db.conn().execute(
        "UPDATE task SET sort_order = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, sort_order, now_ms()],
    )?;
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Logic (plain functions so they can be unit-tested without Tauri)
// ---------------------------------------------------------------------------------------------

const TASK_COLS: &str = "id, kind, title, notes, priority, sort_order, due_time, due_on, completed_at,
    rrule, dtstart_on, carry_over, created_at,
    (SELECT group_concat(tag_id) FROM task_tag tt WHERE tt.task_id = task.id AND tt.deleted_at IS NULL),
    (SELECT group_concat(offset_minutes) FROM task_reminder r WHERE r.task_id = task.id AND r.deleted_at IS NULL),
    end_time";

/// Splits a `group_concat` result into its parts.
fn split_list(v: Option<String>) -> Vec<String> {
    v.map(|s| s.split(',').map(str::to_string).collect())
        .unwrap_or_default()
}

fn task_from_row(r: &Row) -> rusqlite::Result<Task> {
    Ok(Task {
        id: r.get(0)?,
        kind: TaskKind::parse(&r.get::<_, String>(1)?),
        title: r.get(2)?,
        notes: r.get(3)?,
        priority: r.get(4)?,
        sort_order: r.get(5)?,
        due_time: r.get(6)?,
        end_time: r.get(15)?,
        due_on: r.get(7)?,
        completed_at: r.get(8)?,
        rrule: r.get(9)?,
        dtstart_on: r.get(10)?,
        carry_over: r.get(11)?,
        created_at: r.get(12)?,
        tag_ids: split_list(r.get(13)?),
        reminder_offsets: {
            let mut v: Vec<i64> = split_list(r.get(14)?)
                .iter()
                .filter_map(|x| x.parse().ok())
                .collect();
            v.sort_unstable();
            v
        },
    })
}

fn get_task(conn: &Connection, id: &str) -> Result<Task> {
    conn.query_row(
        &format!("SELECT {TASK_COLS} FROM task WHERE id = ?1 AND deleted_at IS NULL"),
        [id],
        task_from_row,
    )
    .optional()?
    .ok_or(Error::NotFound)
}

/// Validated, normalized task fields ready for INSERT/UPDATE.
struct Normalized {
    title: String,
    notes: Option<String>,
    priority: i64,
    due_time: Option<String>,
    end_time: Option<String>,
    due_on: Option<String>,
    rrule: Option<String>,
    dtstart_on: Option<String>,
    carry_over: Option<&'static str>,
    tag_ids: Vec<String>,
    reminder_offsets: Vec<i64>,
}

fn normalize(input: TaskInput, today: NaiveDate) -> Result<Normalized> {
    let title = input.title.trim().to_string();
    if title.is_empty() {
        return invalid("Title is required");
    }
    if !(0..=3).contains(&input.priority) {
        return invalid("Priority must be 0–3");
    }
    let due_time = blank_to_none(input.due_time);
    if let Some(t) = &due_time
        && chrono::NaiveTime::parse_from_str(t, "%H:%M").is_err()
    {
        return invalid("Time must be HH:MM");
    }
    let end_time = blank_to_none(input.end_time);
    if let Some(e) = &end_time {
        let Some(start) = &due_time else {
            return invalid("Set a start time for the time range");
        };
        if chrono::NaiveTime::parse_from_str(e, "%H:%M").is_err() {
            return invalid("Time must be HH:MM");
        }
        if e <= start {
            return invalid("The end time must be after the start time");
        }
    }
    let notes = blank_to_none(input.notes);
    let mut reminder_offsets = input.reminder_offsets;
    reminder_offsets.sort_unstable();
    reminder_offsets.dedup();
    if !reminder_offsets.is_empty() && due_time.is_none() {
        return invalid("Set a time to use reminders");
    }
    if reminder_offsets
        .iter()
        .any(|m| !(0..=7 * 24 * 60).contains(m))
    {
        return invalid("Reminders can be at most 7 days before");
    }
    let mut tag_ids = input.tag_ids;
    tag_ids.sort();
    tag_ids.dedup();

    match input.kind {
        TaskKind::OneOff => {
            let due_on = blank_to_none(input.due_on);
            if let Some(d) = &due_on {
                parse_date(d)?;
            }
            Ok(Normalized {
                title,
                notes,
                priority: input.priority,
                due_time,
                end_time,
                due_on,
                rrule: None,
                dtstart_on: None,
                carry_over: None,
                tag_ids,
                reminder_offsets,
            })
        }
        TaskKind::Recurring => {
            let rrule = blank_to_none(input.rrule)
                .ok_or_else(|| Error::Invalid("Repeat rule is required".into()))?;
            let rrule = rrule.trim_start_matches("RRULE:").to_ascii_uppercase();
            let dtstart = match blank_to_none(input.dtstart_on) {
                Some(d) => parse_date(&d)?,
                None => today,
            };
            // Parse once to reject bad rules early.
            expand(&rrule, dtstart, dtstart, dtstart)?;
            let carry_over = carry_over_for(&rrule);
            Ok(Normalized {
                title,
                notes,
                priority: input.priority,
                due_time,
                end_time,
                due_on: None,
                rrule: Some(rrule),
                dtstart_on: Some(dtstart.to_string()),
                carry_over: Some(carry_over),
                tag_ids,
                reminder_offsets,
            })
        }
    }
}

pub fn create(conn: &mut Connection, input: TaskInput, today: NaiveDate) -> Result<Task> {
    let kind = input.kind;
    let n = normalize(input, today)?;
    let id = new_id();
    let now = now_ms();
    let tx = conn.transaction()?;
    let next_order: f64 = tx.query_row(
        "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM task WHERE kind = ?1 AND deleted_at IS NULL",
        [kind.as_str()],
        |r| r.get(0),
    )?;
    tx.execute(
        "INSERT INTO task (id, kind, title, notes, priority, sort_order, due_time, due_on, rrule, dtstart_on,
                           carry_over, created_at, updated_at, end_time)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12, ?13)",
        params![id, kind.as_str(), n.title, n.notes, n.priority, next_order, n.due_time, n.due_on, n.rrule,
                n.dtstart_on, n.carry_over, now, n.end_time],
    )?;
    write_tags(&tx, &id, &n.tag_ids, now)?;
    write_reminders(&tx, &id, &n.reminder_offsets, now)?;
    tx.commit()?;
    get_task(conn, &id)
}

pub fn update(conn: &mut Connection, id: &str, input: TaskInput, today: NaiveDate) -> Result<Task> {
    let existing = get_task(conn, id)?;
    if existing.kind != input.kind {
        return invalid("A task's kind can't be changed");
    }
    let n = normalize(input, today)?;
    let now = now_ms();
    let schedule_changed = n.rrule != existing.rrule || n.dtstart_on != existing.dtstart_on;
    let tx = conn.transaction()?;
    tx.execute(
        "UPDATE task SET title = ?2, notes = ?3, priority = ?4, due_time = ?5, due_on = ?6, rrule = ?7,
                         dtstart_on = ?8, carry_over = ?9, updated_at = ?10, end_time = ?11
         WHERE id = ?1",
        params![id, n.title, n.notes, n.priority, n.due_time, n.due_on, n.rrule, n.dtstart_on, n.carry_over, now,
                n.end_time],
    )?;
    write_tags(&tx, id, &n.tag_ids, now)?;
    write_reminders(&tx, id, &n.reminder_offsets, now)?;
    if existing.kind == TaskKind::Recurring {
        // Pending occurrences from today on follow the new schedule / time; history is untouched.
        if schedule_changed {
            tx.execute(
                "DELETE FROM task_occurrence WHERE task_id = ?1 AND status = 'pending' AND occurs_on >= ?2",
                params![id, today.to_string()],
            )?;
            let yesterday = today.checked_sub_days(Days::new(1)).unwrap_or(today);
            tx.execute(
                "UPDATE task SET generated_until_on = ?2 WHERE id = ?1 AND generated_until_on >= ?2",
                params![id, yesterday.to_string()],
            )?;
        } else {
            tx.execute(
                "UPDATE task_occurrence SET due_time = ?2, end_time = ?5, updated_at = ?3
                 WHERE task_id = ?1 AND status = 'pending' AND occurs_on >= ?4",
                params![id, n.due_time, now, today.to_string(), n.end_time],
            )?;
        }
    }
    tx.commit()?;
    get_task(conn, id)
}

/// Makes the task's live tags exactly `tag_ids` (soft-deleting removed links, reviving re-added ones).
fn write_tags(tx: &Transaction, task_id: &str, tag_ids: &[String], now: i64) -> Result<()> {
    tx.execute(
        "UPDATE task_tag SET deleted_at = ?2 WHERE task_id = ?1 AND deleted_at IS NULL",
        params![task_id, now],
    )?;
    for tag_id in tag_ids {
        let exists: bool = tx.query_row(
            "SELECT EXISTS (SELECT 1 FROM tag WHERE id = ?1 AND deleted_at IS NULL)",
            [tag_id],
            |r| r.get(0),
        )?;
        if !exists {
            return invalid("Unknown tag");
        }
        tx.execute(
            "INSERT INTO task_tag (task_id, tag_id, created_at) VALUES (?1, ?2, ?3)
             ON CONFLICT (task_id, tag_id) DO UPDATE SET deleted_at = NULL",
            params![task_id, tag_id, now],
        )?;
    }
    Ok(())
}

/// Replaces the task's reminders.
fn write_reminders(tx: &Transaction, task_id: &str, offsets: &[i64], now: i64) -> Result<()> {
    tx.execute(
        "UPDATE task_reminder SET deleted_at = ?2, updated_at = ?2 WHERE task_id = ?1 AND deleted_at IS NULL",
        params![task_id, now],
    )?;
    for offset in offsets {
        tx.execute(
            "INSERT INTO task_reminder (id, task_id, offset_minutes, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?4)",
            params![new_id(), task_id, offset, now],
        )?;
    }
    Ok(())
}

fn set_occurrence_status(conn: &Connection, id: &str, status: &str) -> Result<()> {
    if !matches!(status, "pending" | "done" | "skipped") {
        return invalid("Status must be pending, done or skipped");
    }
    let now = now_ms();
    let n = conn.execute(
        "UPDATE task_occurrence SET status = ?2, completed_at = ?3, updated_at = ?4
         WHERE id = ?1 AND deleted_at IS NULL",
        params![id, status, (status == "done").then_some(now), now],
    )?;
    if n == 0 {
        return Err(Error::NotFound);
    }
    Ok(())
}

pub fn overview(
    conn: &mut Connection,
    today: NaiveDate,
    day_start_ms: i64,
) -> Result<TasksOverview> {
    let tx = conn.transaction()?;
    generate_occurrences(&tx, today)?;
    tx.commit()?;

    let today_s = today.to_string();
    let mut stmt = conn.prepare(
        "SELECT o.id, o.task_id, t.title, t.priority, t.sort_order, o.occurs_on, o.due_time, o.end_time, o.status,
                o.overdue_since, o.completed_at,
                (SELECT group_concat(tag_id) FROM task_tag tt WHERE tt.task_id = t.id AND tt.deleted_at IS NULL)
         FROM task_occurrence o JOIN task t ON t.id = o.task_id
         WHERE o.deleted_at IS NULL AND t.deleted_at IS NULL AND t.archived_at IS NULL
           AND o.occurs_on <= ?1
           AND (o.status = 'pending' OR (o.status = 'done' AND o.completed_at >= ?2))
         ORDER BY t.sort_order, o.occurs_on",
    )?;
    let recurring = stmt
        .query_map(params![today_s, day_start_ms], |r| {
            let occurs_on: String = r.get(5)?;
            let status: String = r.get(8)?;
            let overdue_since: Option<String> = r.get(9)?;
            let overdue = status == "pending" && (occurs_on < today_s || overdue_since.is_some());
            Ok(Occurrence {
                id: r.get(0)?,
                task_id: r.get(1)?,
                title: r.get(2)?,
                priority: r.get(3)?,
                sort_order: r.get(4)?,
                occurs_on,
                due_time: r.get(6)?,
                end_time: r.get(7)?,
                status,
                overdue_since,
                completed_at: r.get(10)?,
                overdue,
                tag_ids: split_list(r.get(11)?),
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    let mut stmt = conn.prepare(&format!(
        "SELECT {TASK_COLS} FROM task
         WHERE kind = 'one_off' AND deleted_at IS NULL AND archived_at IS NULL
           AND (completed_at IS NULL OR completed_at >= ?1)
         ORDER BY completed_at IS NOT NULL, due_on IS NULL, due_on, due_time IS NULL, due_time, sort_order"
    ))?;
    let one_offs = stmt
        .query_map([day_start_ms], task_from_row)?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    Ok(TasksOverview {
        today: today_s,
        recurring,
        one_offs,
    })
}

/// One task on one calendar day.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CalendarItem {
    pub date: String,
    pub task_id: String,
    /// Recorded occurrence (recurring, up to today) — what the checkbox updates.
    pub occurrence_id: Option<String>,
    pub title: String,
    pub kind: TaskKind,
    pub priority: i64,
    pub due_time: Option<String>,
    pub end_time: Option<String>,
    /// Past/today recurring: the recorded status; future recurring: "planned";
    /// one-off: "done" or "pending".
    pub status: String,
}

/// Tasks for every day in `from..=to`: recorded occurrences up to today, planned ones after
/// (expanded from the repeat rule), and one-offs on their due date.
pub fn calendar(
    conn: &mut Connection,
    from: NaiveDate,
    to: NaiveDate,
    today: NaiveDate,
) -> Result<Vec<CalendarItem>> {
    if to < from || (to - from).num_days() > 62 {
        return invalid("Invalid date range");
    }
    // Make sure history is materialized up to today.
    let tx = conn.transaction()?;
    generate_occurrences(&tx, today)?;
    tx.commit()?;

    let mut out = Vec::new();
    let mut stmt = conn.prepare(
        "SELECT o.occurs_on, t.id, t.title, t.priority, o.due_time, o.status, o.id, o.end_time
         FROM task_occurrence o JOIN task t ON t.id = o.task_id
         WHERE o.deleted_at IS NULL AND t.deleted_at IS NULL AND o.occurs_on BETWEEN ?1 AND ?2",
    )?;
    let rows = stmt.query_map(params![from.to_string(), to.to_string()], |r| {
        Ok(CalendarItem {
            date: r.get(0)?,
            task_id: r.get(1)?,
            occurrence_id: r.get(6)?,
            title: r.get(2)?,
            kind: TaskKind::Recurring,
            priority: r.get(3)?,
            due_time: r.get(4)?,
            end_time: r.get(7)?,
            status: r.get(5)?,
        })
    })?;
    for row in rows {
        out.push(row?);
    }

    // Future occurrences aren't stored yet: expand the rules for days after today.
    if to > today {
        let start = from.max(today.checked_add_days(Days::new(1)).unwrap_or(today));
        let mut stmt = conn.prepare(
            "SELECT id, title, priority, due_time, rrule, dtstart_on, end_time FROM task
             WHERE kind = 'recurring' AND deleted_at IS NULL AND archived_at IS NULL",
        )?;
        type Planned = (
            String,
            String,
            i64,
            Option<String>,
            String,
            String,
            Option<String>,
        );
        let tasks: Vec<Planned> = stmt
            .query_map([], |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            })?
            .collect::<rusqlite::Result<_>>()?;
        for (id, title, priority, due_time, rrule, dtstart, end_time) in tasks {
            for d in expand(&rrule, parse_date(&dtstart)?, start, to)? {
                out.push(CalendarItem {
                    date: d.to_string(),
                    task_id: id.clone(),
                    occurrence_id: None,
                    title: title.clone(),
                    kind: TaskKind::Recurring,
                    priority,
                    due_time: due_time.clone(),
                    end_time: end_time.clone(),
                    status: "planned".into(),
                });
            }
        }
    }

    let mut stmt = conn.prepare(
        "SELECT due_on, id, title, priority, due_time, completed_at IS NOT NULL, end_time FROM task
         WHERE kind = 'one_off' AND deleted_at IS NULL AND archived_at IS NULL AND due_on BETWEEN ?1 AND ?2",
    )?;
    let rows = stmt.query_map(params![from.to_string(), to.to_string()], |r| {
        let done: bool = r.get(5)?;
        Ok(CalendarItem {
            date: r.get(0)?,
            task_id: r.get(1)?,
            occurrence_id: None,
            title: r.get(2)?,
            kind: TaskKind::OneOff,
            priority: r.get(3)?,
            due_time: r.get(4)?,
            end_time: r.get(6)?,
            status: if done { "done" } else { "pending" }.into(),
        })
    })?;
    for row in rows {
        out.push(row?);
    }
    out.sort_by(|a, b| (&a.date, &a.due_time, &a.title).cmp(&(&b.date, &b.due_time, &b.title)));
    Ok(out)
}

/// Creates missing occurrences up to `today` for every active recurring task and applies carry-over.
pub fn generate_occurrences(tx: &Transaction, today: NaiveDate) -> Result<()> {
    let now = now_ms();
    // (id, rrule, dtstart_on, carry_over, generated_until_on, due_time)
    type Row = (
        String,
        String,
        String,
        String,
        Option<String>,
        Option<String>,
    );
    let tasks: Vec<Row> = {
        let mut stmt = tx.prepare(
            "SELECT id, rrule, dtstart_on, carry_over, generated_until_on, due_time FROM task
             WHERE kind = 'recurring' AND deleted_at IS NULL AND archived_at IS NULL
               AND (generated_until_on IS NULL OR generated_until_on < ?1)",
        )?;
        stmt.query_map([today.to_string()], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
            ))
        })?
        .collect::<rusqlite::Result<_>>()?
    };

    for (id, rrule, dtstart_on, carry_over, generated_until, due_time) in tasks {
        let dtstart = parse_date(&dtstart_on)?;
        // New tasks start today (no backlog of "missed" days before the task existed).
        let from = match generated_until {
            Some(g) => parse_date(&g)?
                .checked_add_days(Days::new(1))
                .unwrap_or(today),
            None => dtstart.max(today),
        };
        if from <= today {
            for date in expand(&rrule, dtstart, from, today)? {
                tx.execute(
                    "INSERT OR IGNORE INTO task_occurrence (id, task_id, occurs_on, due_time, status, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, 'pending', ?5, ?5)",
                    params![new_id(), id, date.to_string(), due_time, now],
                )?;
            }
        }
        // New occurrences take the task's end time (start time came from the insert above).
        tx.execute(
            "UPDATE task_occurrence SET end_time = (SELECT end_time FROM task WHERE id = ?1)
             WHERE task_id = ?1 AND status = 'pending' AND end_time IS NULL",
            [&id],
        )?;
        tx.execute(
            "UPDATE task SET generated_until_on = ?2 WHERE id = ?1",
            params![id, today.to_string()],
        )?;
        if carry_over == "merge" {
            merge_missed(tx, &id, now)?;
        }
    }
    Ok(())
}

/// Merge mode: keep only the newest pending occurrence; older pending ones become 'missed'
/// and the newest remembers since when the chore has been overdue.
fn merge_missed(tx: &Transaction, task_id: &str, now: i64) -> Result<()> {
    let pending: Vec<(String, String, Option<String>)> = {
        let mut stmt = tx.prepare(
            "SELECT id, occurs_on, overdue_since FROM task_occurrence
             WHERE task_id = ?1 AND status = 'pending' AND deleted_at IS NULL ORDER BY occurs_on",
        )?;
        stmt.query_map([task_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<rusqlite::Result<_>>()?
    };
    let Some(((latest_id, _, latest_since), older)) = pending.split_last() else {
        return Ok(());
    };
    if older.is_empty() {
        return Ok(());
    }
    let earliest = older
        .iter()
        .map(|(_, on, since)| since.clone().unwrap_or_else(|| on.clone()))
        .chain(latest_since.clone())
        .min();
    for (id, _, _) in older {
        tx.execute(
            "UPDATE task_occurrence SET status = 'missed', updated_at = ?2 WHERE id = ?1",
            params![id, now],
        )?;
    }
    tx.execute(
        "UPDATE task_occurrence SET overdue_since = ?2, updated_at = ?3 WHERE id = ?1",
        params![latest_id, earliest, now],
    )?;
    Ok(())
}

/// Dates in `from..=to` produced by `rrule` starting at `dtstart`. Dates are calendar dates;
/// the rule is evaluated in UTC purely as a date calculator.
pub(crate) fn expand(
    rrule: &str,
    dtstart: NaiveDate,
    from: NaiveDate,
    to: NaiveDate,
) -> Result<Vec<NaiveDate>> {
    let set: RRuleSet = format!(
        "DTSTART:{}T000000Z\nRRULE:{}",
        dtstart.format("%Y%m%d"),
        rrule
    )
    .parse()
    .map_err(|e| Error::Invalid(format!("Invalid repeat rule: {e}")))?;
    let after = Tz::UTC
        .from_utc_datetime(&(from.and_hms_opt(0, 0, 0).unwrap() - chrono::Duration::seconds(1)));
    let before = Tz::UTC.from_utc_datetime(&to.and_hms_opt(23, 59, 59).unwrap());
    let mut dates: Vec<NaiveDate> = set
        .after(after)
        .before(before)
        .all(1000)
        .dates
        .into_iter()
        .map(|d| d.date_naive())
        .filter(|d| *d >= from && *d <= to)
        .collect();
    dates.dedup();
    Ok(dates)
}

/// Daily-or-faster rules merge missed occurrences; weekly-or-slower (incl. every ≥7 days) keep them separate.
fn carry_over_for(rrule: &str) -> &'static str {
    let part = |key: &str| {
        rrule
            .split(';')
            .find_map(|p| p.strip_prefix(key).map(str::to_string))
    };
    let freq = part("FREQ=").unwrap_or_default();
    let interval: u32 = part("INTERVAL=").and_then(|v| v.parse().ok()).unwrap_or(1);
    match freq.as_str() {
        "SECONDLY" | "MINUTELY" | "HOURLY" => "merge",
        "DAILY" if interval < 7 => "merge",
        _ => "separate",
    }
}

pub(crate) fn parse_date(s: &str) -> Result<NaiveDate> {
    NaiveDate::parse_from_str(s, "%Y-%m-%d")
        .map_err(|_| Error::Invalid(format!("Invalid date: {s}")))
}

fn blank_to_none(s: Option<String>) -> Option<String> {
    s.map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

// ---------------------------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        parse_date(s).unwrap()
    }

    fn recurring(title: &str, rrule: &str, start: &str) -> TaskInput {
        TaskInput {
            kind: TaskKind::Recurring,
            title: title.into(),
            notes: None,
            priority: 0,
            due_time: None,
            end_time: None,
            due_on: None,
            rrule: Some(rrule.into()),
            dtstart_on: Some(start.into()),
            tag_ids: vec![],
            reminder_offsets: vec![],
        }
    }

    fn statuses(conn: &Connection, task_id: &str) -> Vec<(String, String, Option<String>)> {
        let mut s = conn
            .prepare("SELECT occurs_on, status, overdue_since FROM task_occurrence WHERE task_id = ?1 ORDER BY occurs_on")
            .unwrap();
        s.query_map([task_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    }

    #[test]
    fn calendar_mixes_history_plans_and_one_offs() {
        let db = Db::open_in_memory().unwrap();
        let mut conn = db.conn();
        // 2026-12-07 is a Monday.
        create(
            &mut conn,
            recurring("Bins", "FREQ=WEEKLY;BYDAY=MO", "2026-12-07"),
            d("2026-12-07"),
        )
        .unwrap();
        let mut one = recurring("Dentist", "", "");
        one.kind = TaskKind::OneOff;
        one.rrule = None;
        one.dtstart_on = None;
        one.due_on = Some("2026-12-20".into());
        create(&mut conn, one, d("2026-12-07")).unwrap();
        overview(&mut conn, d("2026-12-07"), 0).unwrap(); // app opened on the 7th

        let items = calendar(&mut conn, d("2026-12-01"), d("2026-12-31"), d("2026-12-08")).unwrap();
        let bins: Vec<_> = items
            .iter()
            .filter(|i| i.title == "Bins")
            .map(|i| (i.date.as_str(), i.status.as_str()))
            .collect();
        assert_eq!(
            bins,
            vec![
                ("2026-12-07", "pending"),
                ("2026-12-14", "planned"),
                ("2026-12-21", "planned"),
                ("2026-12-28", "planned")
            ]
        );
        assert!(
            items
                .iter()
                .any(|i| i.title == "Dentist" && i.date == "2026-12-20" && i.status == "pending")
        );
        assert!(calendar(&mut conn, d("2026-12-01"), d("2027-06-01"), d("2026-12-08")).is_err());
    }

    #[test]
    fn time_ranges_validate_and_reach_the_calendar() {
        let db = Db::open_in_memory().unwrap();
        let mut conn = db.conn();
        let mut bad = recurring("Gym", "FREQ=WEEKLY;BYDAY=MO", "2026-12-07");
        bad.end_time = Some("11:00".into()); // no start
        assert!(create(&mut conn, bad, d("2026-12-07")).is_err());
        let mut backwards = recurring("Gym", "FREQ=WEEKLY;BYDAY=MO", "2026-12-07");
        backwards.due_time = Some("11:00".into());
        backwards.end_time = Some("10:00".into());
        assert!(create(&mut conn, backwards, d("2026-12-07")).is_err());

        let mut gym = recurring("Gym", "FREQ=WEEKLY;BYDAY=MO", "2026-12-07");
        gym.due_time = Some("10:00".into());
        gym.end_time = Some("11:00".into());
        let t = create(&mut conn, gym, d("2026-12-07")).unwrap();
        assert_eq!(t.end_time.as_deref(), Some("11:00"));
        overview(&mut conn, d("2026-12-07"), 0).unwrap();

        let items = calendar(&mut conn, d("2026-12-01"), d("2026-12-31"), d("2026-12-08")).unwrap();
        let mondays: Vec<_> = items
            .iter()
            .map(|i| {
                (
                    i.date.as_str(),
                    i.due_time.as_deref(),
                    i.end_time.as_deref(),
                )
            })
            .collect();
        assert_eq!(mondays[0], ("2026-12-07", Some("10:00"), Some("11:00"))); // recorded
        assert_eq!(mondays[1], ("2026-12-14", Some("10:00"), Some("11:00"))); // planned
        assert_eq!(mondays.len(), 4);
    }

    #[test]
    fn carry_over_classification() {
        assert_eq!(carry_over_for("FREQ=DAILY"), "merge");
        assert_eq!(carry_over_for("FREQ=DAILY;INTERVAL=2"), "merge");
        assert_eq!(carry_over_for("FREQ=DAILY;INTERVAL=7"), "separate");
        assert_eq!(carry_over_for("FREQ=WEEKLY;BYDAY=MO"), "separate");
        assert_eq!(carry_over_for("FREQ=MONTHLY;BYMONTHDAY=1"), "separate");
    }

    #[test]
    fn rejects_bad_rule() {
        let db = Db::open_in_memory().unwrap();
        let err = create(
            &mut db.conn(),
            recurring("x", "FREQ=SOMETIMES", "2026-12-01"),
            d("2026-12-01"),
        );
        assert!(matches!(err, Err(Error::Invalid(_))));
    }

    #[test]
    fn daily_merges_missed_days_into_one_overdue_item() {
        let db = Db::open_in_memory().unwrap();
        let mut conn = db.conn();
        let t = create(
            &mut conn,
            recurring("Trash", "FREQ=DAILY", "2026-12-01"),
            d("2026-12-01"),
        )
        .unwrap();

        overview(&mut conn, d("2026-12-01"), 0).unwrap();
        // App not opened for two days.
        let ov = overview(&mut conn, d("2026-12-03"), 0).unwrap();

        assert_eq!(
            statuses(&conn, &t.id),
            vec![
                ("2026-12-01".into(), "missed".into(), None),
                ("2026-12-02".into(), "missed".into(), None),
                (
                    "2026-12-03".into(),
                    "pending".into(),
                    Some("2026-12-01".into())
                ),
            ]
        );
        let pending: Vec<_> = ov
            .recurring
            .iter()
            .filter(|o| o.status == "pending")
            .collect();
        assert_eq!(pending.len(), 1);
        assert!(pending[0].overdue);

        // Completing it counts for today; history keeps the missed days.
        set_occurrence_status(&conn, &pending[0].id, "done").unwrap();
        let ov = overview(&mut conn, d("2026-12-03"), 0).unwrap();
        assert!(ov.recurring.iter().all(|o| o.status == "done"));
    }

    #[test]
    fn weekly_keeps_missed_occurrences_separate() {
        let db = Db::open_in_memory().unwrap();
        let mut conn = db.conn();
        // 2026-12-07 is a Monday.
        let t = create(
            &mut conn,
            recurring("Bins", "FREQ=WEEKLY;BYDAY=MO", "2026-12-07"),
            d("2026-12-07"),
        )
        .unwrap();
        overview(&mut conn, d("2026-12-07"), 0).unwrap();
        let ov = overview(&mut conn, d("2026-12-15"), 0).unwrap();

        assert_eq!(
            statuses(&conn, &t.id),
            vec![
                ("2026-12-07".into(), "pending".into(), None),
                ("2026-12-14".into(), "pending".into(), None),
            ]
        );
        assert_eq!(ov.recurring.iter().filter(|o| o.overdue).count(), 2);
    }

    #[test]
    fn new_task_has_no_backlog_and_schedule_change_regenerates() {
        let db = Db::open_in_memory().unwrap();
        let mut conn = db.conn();
        let t = create(
            &mut conn,
            recurring("Plants", "FREQ=DAILY", "2026-11-01"),
            d("2026-12-01"),
        )
        .unwrap();
        overview(&mut conn, d("2026-12-01"), 0).unwrap();
        assert_eq!(statuses(&conn, &t.id).len(), 1);

        // Switch to every Wednesday (2026-12-02 is a Wednesday).
        update(
            &mut conn,
            &t.id,
            recurring("Plants", "FREQ=WEEKLY;BYDAY=WE", "2026-11-01"),
            d("2026-12-02"),
        )
        .unwrap();
        overview(&mut conn, d("2026-12-02"), 0).unwrap();
        let s = statuses(&conn, &t.id);
        assert_eq!(s.last().unwrap().0, "2026-12-02");
        assert_eq!(
            get_task(&conn, &t.id).unwrap().carry_over.as_deref(),
            Some("separate")
        );
    }
}
