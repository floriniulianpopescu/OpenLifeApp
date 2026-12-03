//! Tags (task categories). Created inline from the task form.

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use tauri::State;

use crate::db::{Db, new_id, now_ms};
use crate::error::{Error, Result, invalid};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tag {
    pub id: String,
    pub name: String,
    pub color: Option<String>,
}

#[tauri::command]
pub async fn tags_list(db: State<'_, Db>) -> Result<Vec<Tag>> {
    list(&db.conn())
}

#[tauri::command]
pub async fn tag_create(db: State<'_, Db>, name: String, color: Option<String>) -> Result<Tag> {
    create(&db.conn(), &name, color)
}

#[tauri::command]
pub async fn tag_delete(db: State<'_, Db>, id: String) -> Result<()> {
    delete(&mut db.conn(), &id)
}

pub fn list(conn: &Connection) -> Result<Vec<Tag>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, color FROM tag WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(Tag {
            id: r.get(0)?,
            name: r.get(1)?,
            color: r.get(2)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn create(conn: &Connection, name: &str, color: Option<String>) -> Result<Tag> {
    let name = name.trim();
    if name.is_empty() {
        return invalid("Tag name is required");
    }
    let existing: Option<String> = conn
        .query_row(
            "SELECT id FROM tag WHERE name = ?1 COLLATE NOCASE AND deleted_at IS NULL",
            [name],
            |r| r.get(0),
        )
        .optional()?;
    if existing.is_some() {
        return invalid(format!("Tag \"{name}\" already exists"));
    }
    let id = new_id();
    let now = now_ms();
    conn.execute(
        "INSERT INTO tag (id, name, color, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)",
        params![id, name, color, now],
    )?;
    Ok(Tag {
        id,
        name: name.to_string(),
        color,
    })
}

/// Soft-deletes the tag and unlinks it from all tasks.
pub fn delete(conn: &mut Connection, id: &str) -> Result<()> {
    let now = now_ms();
    let tx = conn.transaction()?;
    let n = tx.execute(
        "UPDATE tag SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1 AND deleted_at IS NULL",
        params![id, now],
    )?;
    if n == 0 {
        return Err(Error::NotFound);
    }
    tx.execute(
        "UPDATE task_tag SET deleted_at = ?2 WHERE tag_id = ?1 AND deleted_at IS NULL",
        params![id, now],
    )?;
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tasks::{self, TaskInput, TaskKind};

    #[test]
    fn tags_are_unique_and_deleting_unlinks_them() {
        let db = Db::open_in_memory().unwrap();
        let mut conn = db.conn();
        let home = create(&conn, "Home", Some("emerald".into())).unwrap();
        assert!(matches!(
            create(&conn, " home ", None),
            Err(Error::Invalid(_))
        ));

        let today = tasks::parse_date("2026-12-01").unwrap();
        let input = TaskInput {
            kind: TaskKind::OneOff,
            title: "Fix sink".into(),
            notes: None,
            priority: 0,
            due_time: None,
            end_time: None,
            due_on: None,
            rrule: None,
            dtstart_on: None,
            tag_ids: vec![home.id.clone()],
            reminder_offsets: vec![],
        };
        let t = tasks::create(&mut conn, input, today).unwrap();
        assert_eq!(t.tag_ids, vec![home.id.clone()]);

        delete(&mut conn, &home.id).unwrap();
        let ov = tasks::overview(&mut conn, today, 0).unwrap();
        assert!(ov.one_offs[0].tag_ids.is_empty());
        assert!(list(&conn).unwrap().is_empty());
    }
}
