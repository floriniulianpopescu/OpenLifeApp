//! Home dashboard layout: which cards are visible and in what order.
//! Card keys are defined by the frontend (src/lib/home-cards.ts); unknown keys are kept as-is.

use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db::{Db, now_ms};
use crate::error::{Result, invalid};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeCard {
    pub key: String,
    pub visible: bool,
}

/// Saved layout in order. Empty until the user customizes it (frontend then uses its defaults).
#[tauri::command]
pub async fn home_cards_get(db: State<'_, Db>) -> Result<Vec<HomeCard>> {
    get(&db.conn())
}

/// Replaces the layout with `cards` in the given order.
#[tauri::command]
pub async fn home_cards_save(db: State<'_, Db>, cards: Vec<HomeCard>) -> Result<()> {
    save(&mut db.conn(), &cards)
}

pub fn get(conn: &Connection) -> Result<Vec<HomeCard>> {
    let mut stmt = conn.prepare("SELECT card_key, visible FROM home_card ORDER BY sort_order")?;
    let rows = stmt.query_map([], |r| {
        Ok(HomeCard {
            key: r.get(0)?,
            visible: r.get(1)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn save(conn: &mut Connection, cards: &[HomeCard]) -> Result<()> {
    if cards
        .iter()
        .any(|c| c.key.is_empty() || !c.key.chars().all(|ch| ch.is_ascii_lowercase() || ch == '_'))
    {
        return invalid("Invalid card key");
    }
    let now = now_ms();
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM home_card", [])?;
    for (i, c) in cards.iter().enumerate() {
        tx.execute(
            "INSERT INTO home_card (card_key, visible, sort_order, updated_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (card_key) DO NOTHING",
            params![c.key, c.visible, (i + 1) as f64, now],
        )?;
    }
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layout_roundtrip_keeps_order() {
        let db = Db::open_in_memory().unwrap();
        let mut conn = db.conn();
        assert!(get(&conn).unwrap().is_empty());
        let cards = vec![
            HomeCard {
                key: "todos".into(),
                visible: true,
            },
            HomeCard {
                key: "greeting".into(),
                visible: false,
            },
        ];
        save(&mut conn, &cards).unwrap();
        assert_eq!(get(&conn).unwrap(), cards);
        assert!(
            save(
                &mut conn,
                &[HomeCard {
                    key: "Bad Key".into(),
                    visible: true
                }]
            )
            .is_err()
        );
    }
}
