//! Storage › Inventory: nested, typed sections ('food' | 'general') and items.
//!
//! - Food items track `quantity` in the linked food's base unit, optionally in packages.
//! - Each purchase/batch is its own item row with its own expiry.
//! - Every stock change is recorded in `storage_movement`.
//! - Eating can deduct from pantry stock: the chosen batch first, then soonest-expiring ones.

use std::path::PathBuf;

use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use crate::db::{Db, new_id, now_ms};
use crate::error::{Error, Result, invalid};
use crate::tasks::parse_date;

// ---------------------------------------------------------------------------------------------
// Types (mirrored in src/lib/api/storage.ts)
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Section {
    pub id: String,
    pub parent_id: Option<String>,
    pub kind: String,
    pub name: String,
    pub is_private: bool,
    pub sort_order: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SectionInput {
    pub parent_id: Option<String>,
    /// Ignored for sub-sections (they inherit the parent's kind).
    pub kind: String,
    pub name: String,
    #[serde(default)]
    pub is_private: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: String,
    pub section_id: String,
    pub name: String,
    pub food_id: Option<String>,
    pub quantity: f64,
    pub unit: String,
    pub package_size: Option<f64>,
    pub min_quantity: Option<f64>,
    pub expires_on: Option<String>,
    pub photo_path: Option<String>,
    pub notes: Option<String>,
    pub updated_at: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemInput {
    pub section_id: String,
    pub name: String,
    pub food_id: Option<String>,
    pub quantity: f64,
    /// Forced to the food's base unit when `food_id` is set; 'pcs' in general sections.
    pub unit: String,
    pub package_size: Option<f64>,
    pub min_quantity: Option<f64>,
    pub expires_on: Option<String>,
    pub photo_path: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Inventory {
    pub sections: Vec<Section>,
    pub items: Vec<Item>,
}

/// A stocked batch of a food, for "take from pantry".
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StockBatch {
    pub item_id: String,
    pub name: String,
    pub section_path: String,
    pub quantity: f64,
    pub unit: String,
    pub package_size: Option<f64>,
    pub expires_on: Option<String>,
}

// ---------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------

#[tauri::command]
pub async fn inventory_get(db: State<'_, Db>) -> Result<Inventory> {
    inventory(&db.conn())
}

#[tauri::command]
pub async fn section_save(
    db: State<'_, Db>,
    id: Option<String>,
    input: SectionInput,
) -> Result<String> {
    save_section(&mut db.conn(), id.as_deref(), input)
}

#[tauri::command]
pub async fn section_move(db: State<'_, Db>, id: String, parent_id: Option<String>) -> Result<()> {
    move_section(&db.conn(), &id, parent_id.as_deref())
}

/// Soft-deletes the section with all its sub-sections and items.
#[tauri::command]
pub async fn section_delete(db: State<'_, Db>, id: String) -> Result<()> {
    delete_section(&mut db.conn(), &id)
}

#[tauri::command]
pub async fn item_save(
    app: AppHandle,
    db: State<'_, Db>,
    id: Option<String>,
    input: ItemInput,
) -> Result<String> {
    let (id, replaced_photo) = save_item(&mut db.conn(), id.as_deref(), input)?;
    if let Some(old) = replaced_photo {
        remove_photo(&app, &old);
    }
    Ok(id)
}

#[tauri::command]
pub async fn item_move(db: State<'_, Db>, id: String, section_id: String) -> Result<()> {
    move_item(&db.conn(), &id, &section_id)
}

/// Changes stock by `delta` (in the item's unit). reason: 'purchase' | 'used' | 'expired' | 'adjust'.
#[tauri::command]
pub async fn item_adjust(db: State<'_, Db>, id: String, delta: f64, reason: String) -> Result<()> {
    if !matches!(reason.as_str(), "purchase" | "used" | "expired" | "adjust") {
        return invalid("Invalid reason");
    }
    let mut conn = db.conn();
    let tx = conn.transaction()?;
    adjust(&tx, &id, delta, &reason, None)?;
    tx.commit()?;
    Ok(())
}

#[tauri::command]
pub async fn item_delete(db: State<'_, Db>, id: String) -> Result<()> {
    let now = now_ms();
    let n = db.conn().execute(
        "UPDATE storage_item SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1 AND deleted_at IS NULL",
        params![id, now],
    )?;
    if n == 0 {
        return Err(Error::NotFound);
    }
    Ok(())
}

/// Batches of `food_id` in stock, soonest-expiring first (no expiry last).
#[tauri::command]
pub async fn food_stock(db: State<'_, Db>, food_id: String) -> Result<Vec<StockBatch>> {
    stock_for_food(&db.conn(), &food_id)
}

/// Saves a photo (already resized JPEG from the frontend) and returns its path relative to the app data dir.
#[tauri::command]
pub async fn photo_save(app: AppHandle, bytes: Vec<u8>) -> Result<String> {
    if bytes.is_empty() || bytes.len() > 10 * 1024 * 1024 {
        return invalid("Photo must be under 10 MB");
    }
    if !bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return invalid("Photo must be a JPEG");
    }
    let rel = format!("photos/{}.jpg", new_id());
    let path = data_dir(&app)?.join(&rel);
    std::fs::create_dir_all(path.parent().expect("has parent"))?;
    std::fs::write(&path, bytes)?;
    Ok(rel)
}

fn data_dir(app: &AppHandle) -> Result<PathBuf> {
    Ok(app.path().app_data_dir()?)
}

/// Best-effort removal of a replaced photo file.
fn remove_photo(app: &AppHandle, rel: &str) {
    if !rel.starts_with("photos/") || rel.contains("..") {
        return;
    }
    if let Ok(dir) = data_dir(app) {
        let _ = std::fs::remove_file(dir.join(rel));
    }
}

// ---------------------------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------------------------

pub fn inventory(conn: &Connection) -> Result<Inventory> {
    let mut stmt = conn.prepare(
        "SELECT id, parent_id, kind, name, is_private, sort_order FROM storage_section
         WHERE deleted_at IS NULL ORDER BY sort_order, name COLLATE NOCASE",
    )?;
    let sections = stmt
        .query_map([], |r| {
            Ok(Section {
                id: r.get(0)?,
                parent_id: r.get(1)?,
                kind: r.get(2)?,
                name: r.get(3)?,
                is_private: r.get(4)?,
                sort_order: r.get(5)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    let mut stmt = conn.prepare(
        "SELECT i.id, i.section_id, i.name, i.food_id, i.quantity, i.unit, i.package_size, i.min_quantity,
                i.expires_on, i.photo_path, i.notes, i.updated_at
         FROM storage_item i JOIN storage_section s ON s.id = i.section_id
         WHERE i.deleted_at IS NULL AND s.deleted_at IS NULL
         ORDER BY i.name COLLATE NOCASE, i.expires_on IS NULL, i.expires_on",
    )?;
    let items = stmt
        .query_map([], |r| {
            Ok(Item {
                id: r.get(0)?,
                section_id: r.get(1)?,
                name: r.get(2)?,
                food_id: r.get(3)?,
                quantity: r.get(4)?,
                unit: r.get(5)?,
                package_size: r.get(6)?,
                min_quantity: r.get(7)?,
                expires_on: r.get(8)?,
                photo_path: r.get(9)?,
                notes: r.get(10)?,
                updated_at: r.get(11)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    Ok(Inventory { sections, items })
}

fn section_kind(conn: &Connection, id: &str) -> Result<String> {
    conn.query_row(
        "SELECT kind FROM storage_section WHERE id = ?1 AND deleted_at IS NULL",
        [id],
        |r| r.get(0),
    )
    .optional()?
    .ok_or(Error::NotFound)
}

pub fn save_section(conn: &mut Connection, id: Option<&str>, i: SectionInput) -> Result<String> {
    let name = i.name.trim();
    if name.is_empty() {
        return invalid("Name is required");
    }
    // Sub-sections inherit their parent's kind.
    let kind = match &i.parent_id {
        Some(p) => section_kind(conn, p)?,
        None => i.kind.clone(),
    };
    if !matches!(kind.as_str(), "food" | "general") {
        return invalid("Kind must be food or general");
    }
    let now = now_ms();
    match id {
        Some(id) => {
            let (old_kind, old_parent): (String, Option<String>) = conn
                .query_row(
                    "SELECT kind, parent_id FROM storage_section WHERE id = ?1 AND deleted_at IS NULL",
                    [id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?
                .ok_or(Error::NotFound)?;
            if old_parent != i.parent_id {
                return invalid("Use move to change a section's parent");
            }
            if old_kind != kind && !is_empty(conn, id)? {
                return invalid("Empty the section before changing its type");
            }
            conn.execute(
                "UPDATE storage_section SET name = ?2, kind = ?3, is_private = ?4, updated_at = ?5 WHERE id = ?1",
                params![id, name, kind, i.is_private, now],
            )?;
            Ok(id.to_string())
        }
        None => {
            let id = new_id();
            let order: f64 = conn.query_row(
                "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM storage_section
                 WHERE parent_id IS ?1 AND deleted_at IS NULL",
                [&i.parent_id],
                |r| r.get(0),
            )?;
            conn.execute(
                "INSERT INTO storage_section (id, parent_id, kind, name, is_private, sort_order, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
                params![id, i.parent_id, kind, name, i.is_private, order, now],
            )?;
            Ok(id)
        }
    }
}

fn is_empty(conn: &Connection, id: &str) -> Result<bool> {
    Ok(conn.query_row(
        "SELECT NOT EXISTS (SELECT 1 FROM storage_item WHERE section_id = ?1 AND deleted_at IS NULL)
            AND NOT EXISTS (SELECT 1 FROM storage_section WHERE parent_id = ?1 AND deleted_at IS NULL)",
        [id],
        |r| r.get(0),
    )?)
}

/// Ids of `id` and every section below it.
fn subtree(conn: &Connection, id: &str) -> Result<Vec<String>> {
    let mut stmt = conn.prepare(
        "WITH RECURSIVE t(id) AS (
           SELECT ?1
           UNION ALL
           SELECT s.id FROM storage_section s JOIN t ON s.parent_id = t.id WHERE s.deleted_at IS NULL
         ) SELECT id FROM t",
    )?;
    let ids = stmt
        .query_map([id], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(ids)
}

pub fn move_section(conn: &Connection, id: &str, parent_id: Option<&str>) -> Result<()> {
    let kind = section_kind(conn, id)?;
    if let Some(p) = parent_id {
        if subtree(conn, id)?.iter().any(|s| s == p) {
            return invalid("A section can't be moved inside itself");
        }
        if section_kind(conn, p)? != kind {
            return invalid("Food and general sections can't be mixed");
        }
    }
    let order: f64 = conn.query_row(
        "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM storage_section WHERE parent_id IS ?1 AND deleted_at IS NULL",
        [parent_id],
        |r| r.get(0),
    )?;
    conn.execute(
        "UPDATE storage_section SET parent_id = ?2, sort_order = ?3, updated_at = ?4 WHERE id = ?1",
        params![id, parent_id, order, now_ms()],
    )?;
    Ok(())
}

pub fn delete_section(conn: &mut Connection, id: &str) -> Result<()> {
    section_kind(conn, id)?;
    let ids = subtree(conn, id)?;
    let now = now_ms();
    let tx = conn.transaction()?;
    for sid in &ids {
        tx.execute(
            "UPDATE storage_item SET deleted_at = ?2, updated_at = ?2 WHERE section_id = ?1 AND deleted_at IS NULL",
            params![sid, now],
        )?;
        tx.execute(
            "UPDATE storage_section SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1 AND deleted_at IS NULL",
            params![sid, now],
        )?;
    }
    tx.commit()?;
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------------------------

/// Returns (item id, photo path that was replaced and can be deleted).
pub fn save_item(
    conn: &mut Connection,
    id: Option<&str>,
    mut i: ItemInput,
) -> Result<(String, Option<String>)> {
    i.name = i.name.trim().to_string();
    if i.name.is_empty() {
        return invalid("Name is required");
    }
    let kind = section_kind(conn, &i.section_id)?;
    if !i.quantity.is_finite() || i.quantity < 0.0 {
        return invalid("Quantity can't be negative");
    }
    if i.package_size.is_some_and(|p| !p.is_finite() || p <= 0.0) {
        return invalid("Package size must be greater than 0");
    }
    if i.min_quantity.is_some_and(|m| !m.is_finite() || m < 0.0) {
        return invalid("Low-stock level can't be negative");
    }
    if let Some(d) = &i.expires_on {
        parse_date(d)?;
    }
    if kind == "general" {
        i.food_id = None;
        i.expires_on = None;
        i.unit = "pcs".into();
    } else if let Some(food_id) = &i.food_id {
        // Stock must be in the food's unit so meals can deduct it.
        i.unit = conn
            .query_row(
                "SELECT base_unit FROM food WHERE id = ?1 AND deleted_at IS NULL",
                [food_id],
                |r| r.get(0),
            )
            .optional()?
            .ok_or_else(|| Error::Invalid("Unknown food".into()))?;
    }
    if !matches!(i.unit.as_str(), "g" | "ml" | "pcs") {
        return invalid("Unit must be g, ml or pcs");
    }
    let notes = i.notes.as_deref().map(str::trim).filter(|n| !n.is_empty());
    let now = now_ms();
    let tx = conn.transaction()?;
    let result = match id {
        Some(id) => {
            let (old_qty, old_photo): (f64, Option<String>) = tx
                .query_row(
                    "SELECT quantity, photo_path FROM storage_item WHERE id = ?1 AND deleted_at IS NULL",
                    [id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?
                .ok_or(Error::NotFound)?;
            tx.execute(
                "UPDATE storage_item SET section_id = ?2, name = ?3, food_id = ?4, quantity = ?5, unit = ?6,
                        package_size = ?7, min_quantity = ?8, expires_on = ?9, photo_path = ?10, notes = ?11,
                        updated_at = ?12
                 WHERE id = ?1",
                params![id, i.section_id, i.name, i.food_id, i.quantity, i.unit, i.package_size, i.min_quantity,
                        i.expires_on, i.photo_path, notes, now],
            )?;
            if (i.quantity - old_qty).abs() > f64::EPSILON {
                record(&tx, id, i.quantity - old_qty, "adjust", None, now)?;
            }
            let replaced = old_photo.filter(|old| Some(old) != i.photo_path.as_ref());
            (id.to_string(), replaced)
        }
        None => {
            let id = new_id();
            tx.execute(
                "INSERT INTO storage_item (id, section_id, name, food_id, quantity, unit, package_size, min_quantity,
                                           expires_on, photo_path, notes, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)",
                params![id, i.section_id, i.name, i.food_id, i.quantity, i.unit, i.package_size, i.min_quantity,
                        i.expires_on, i.photo_path, notes, now],
            )?;
            if i.quantity > 0.0 {
                record(&tx, &id, i.quantity, "purchase", None, now)?;
            }
            (id, None)
        }
    };
    tx.commit()?;
    Ok(result)
}

pub fn move_item(conn: &Connection, id: &str, section_id: &str) -> Result<()> {
    let target = section_kind(conn, section_id)?;
    let current: String = conn
        .query_row(
            "SELECT s.kind FROM storage_item i JOIN storage_section s ON s.id = i.section_id
             WHERE i.id = ?1 AND i.deleted_at IS NULL",
            [id],
            |r| r.get(0),
        )
        .optional()?
        .ok_or(Error::NotFound)?;
    if current != target {
        return invalid("Food and general items can't be mixed");
    }
    conn.execute(
        "UPDATE storage_item SET section_id = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, section_id, now_ms()],
    )?;
    Ok(())
}

fn record(
    tx: &Transaction,
    item_id: &str,
    delta: f64,
    reason: &str,
    food_log_id: Option<&str>,
    now: i64,
) -> Result<()> {
    tx.execute(
        "INSERT INTO storage_movement (id, item_id, delta, reason, food_log_id, occurred_at, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?6)",
        params![new_id(), item_id, delta, reason, food_log_id, now],
    )?;
    Ok(())
}

/// Applies `delta` (clamped so stock never goes below 0). Returns the delta actually applied.
fn adjust(
    tx: &Transaction,
    item_id: &str,
    delta: f64,
    reason: &str,
    food_log_id: Option<&str>,
) -> Result<f64> {
    if !delta.is_finite() {
        return invalid("Invalid amount");
    }
    let qty: f64 = tx
        .query_row(
            "SELECT quantity FROM storage_item WHERE id = ?1 AND deleted_at IS NULL",
            [item_id],
            |r| r.get(0),
        )
        .optional()?
        .ok_or(Error::NotFound)?;
    let applied = delta.max(-qty);
    if applied == 0.0 {
        return Ok(0.0);
    }
    let now = now_ms();
    tx.execute(
        "UPDATE storage_item SET quantity = quantity + ?2, updated_at = ?3 WHERE id = ?1",
        params![item_id, applied, now],
    )?;
    record(tx, item_id, applied, reason, food_log_id, now)?;
    Ok(applied)
}

/// Adds a bought product to the pantry as a new batch, linked to its receipt line.
#[allow(clippy::too_many_arguments)]
pub fn add_purchase_batch(
    tx: &Transaction,
    section_id: &str,
    name: &str,
    food_id: Option<&str>,
    quantity: f64,
    unit: &str,
    package_size: Option<f64>,
    expires_on: Option<&str>,
    line_id: &str,
) -> Result<String> {
    if section_kind(tx, section_id)? != "food" {
        return invalid("Purchases can only go into a food section");
    }
    if let Some(d) = expires_on {
        parse_date(d)?;
    }
    // Stock must be in the food's unit so meals can deduct it.
    let unit: String = match food_id {
        Some(f) => tx
            .query_row(
                "SELECT base_unit FROM food WHERE id = ?1 AND deleted_at IS NULL",
                [f],
                |r| r.get(0),
            )
            .optional()?
            .ok_or_else(|| Error::Invalid("Unknown food".into()))?,
        None => unit.to_string(),
    };
    let now = now_ms();
    let id = new_id();
    tx.execute(
        "INSERT INTO storage_item (id, section_id, name, food_id, quantity, unit, package_size, expires_on,
                                   created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)",
        params![id, section_id, name, food_id, quantity, unit, package_size.filter(|p| *p > 0.0), expires_on, now],
    )?;
    tx.execute(
        "INSERT INTO storage_movement (id, item_id, delta, reason, transaction_line_id, occurred_at, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'purchase', ?4, ?5, ?5, ?5)",
        params![new_id(), id, quantity, line_id, now],
    )?;
    Ok(id)
}

// ---------------------------------------------------------------------------------------------
// Pantry ↔ food log
// ---------------------------------------------------------------------------------------------

pub fn stock_for_food(conn: &Connection, food_id: &str) -> Result<Vec<StockBatch>> {
    let mut stmt = conn.prepare(
        "WITH RECURSIVE path(id, label) AS (
           SELECT id, name FROM storage_section WHERE parent_id IS NULL AND deleted_at IS NULL
           UNION ALL
           SELECT s.id, path.label || ' › ' || s.name FROM storage_section s JOIN path ON s.parent_id = path.id
           WHERE s.deleted_at IS NULL
         )
         SELECT i.id, i.name, path.label, i.quantity, i.unit, i.package_size, i.expires_on
         FROM storage_item i JOIN path ON path.id = i.section_id
         WHERE i.food_id = ?1 AND i.deleted_at IS NULL AND i.quantity > 0
         ORDER BY i.expires_on IS NULL, i.expires_on, i.created_at",
    )?;
    let rows = stmt.query_map([food_id], |r| {
        Ok(StockBatch {
            item_id: r.get(0)?,
            name: r.get(1)?,
            section_path: r.get(2)?,
            quantity: r.get(3)?,
            unit: r.get(4)?,
            package_size: r.get(5)?,
            expires_on: r.get(6)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Takes `qty` of the food out of the pantry for a food log entry: from `preferred` first,
/// then the other batches soonest-expiring first. Whatever isn't in stock is ignored.
pub fn deduct_for_meal(
    tx: &Transaction,
    food_log_id: &str,
    food_id: &str,
    qty: f64,
    preferred: &str,
) -> Result<()> {
    let mut order: Vec<String> = vec![preferred.to_string()];
    for b in stock_for_food(tx, food_id)? {
        if b.item_id != preferred {
            order.push(b.item_id);
        }
    }
    let mut left = qty;
    for item_id in order {
        if left <= 0.0 {
            break;
        }
        let applied = adjust(tx, &item_id, -left, "eaten", Some(food_log_id))?;
        left += applied; // applied is negative
    }
    Ok(())
}

/// Puts back what a deleted food log entry took from the pantry.
pub fn restore_for_meal(tx: &Transaction, food_log_id: &str) -> Result<()> {
    let moves: Vec<(String, String, f64)> = {
        let mut stmt = tx.prepare(
            "SELECT id, item_id, delta FROM storage_movement WHERE food_log_id = ?1 AND deleted_at IS NULL",
        )?;
        stmt.query_map([food_log_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<rusqlite::Result<_>>()?
    };
    let now = now_ms();
    for (move_id, item_id, delta) in moves {
        tx.execute(
            "UPDATE storage_item SET quantity = quantity - ?2, updated_at = ?3 WHERE id = ?1",
            params![item_id, delta, now],
        )?;
        tx.execute(
            "UPDATE storage_movement SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1",
            params![move_id, now],
        )?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn section(conn: &mut Connection, parent: Option<&str>, kind: &str, name: &str) -> String {
        save_section(
            conn,
            None,
            SectionInput {
                parent_id: parent.map(str::to_string),
                kind: kind.into(),
                name: name.into(),
                is_private: false,
            },
        )
        .unwrap()
    }

    fn item(section_id: &str, name: &str, qty: f64) -> ItemInput {
        ItemInput {
            section_id: section_id.into(),
            name: name.into(),
            food_id: None,
            quantity: qty,
            unit: "g".into(),
            package_size: Some(500.0),
            min_quantity: None,
            expires_on: None,
            photo_path: None,
            notes: None,
        }
    }

    #[test]
    fn subsections_inherit_kind_and_cannot_form_cycles() {
        let db = Db::open_in_memory().unwrap();
        let mut conn = db.conn();
        let kitchen = section(&mut conn, None, "food", "Kitchen");
        let fridge = section(&mut conn, Some(&kitchen), "general", "Fridge");
        let garage = section(&mut conn, None, "general", "Garage");

        let inv = inventory(&conn).unwrap();
        assert_eq!(
            inv.sections.iter().find(|s| s.id == fridge).unwrap().kind,
            "food"
        );
        assert!(move_section(&conn, &kitchen, Some(&fridge)).is_err()); // cycle
        assert!(move_section(&conn, &fridge, Some(&garage)).is_err()); // kind mismatch
        move_section(&conn, &fridge, None).unwrap();
    }

    #[test]
    fn deleting_a_section_removes_its_subtree() {
        let db = Db::open_in_memory().unwrap();
        let mut conn = db.conn();
        let kitchen = section(&mut conn, None, "food", "Kitchen");
        let fridge = section(&mut conn, Some(&kitchen), "food", "Fridge");
        save_item(&mut conn, None, item(&fridge, "Milk", 1000.0)).unwrap();
        delete_section(&mut conn, &kitchen).unwrap();
        let inv = inventory(&conn).unwrap();
        assert!(inv.sections.is_empty() && inv.items.is_empty());
    }

    #[test]
    fn general_items_drop_food_fields_and_moves_respect_kind() {
        let db = Db::open_in_memory().unwrap();
        let mut conn = db.conn();
        let pantry = section(&mut conn, None, "food", "Pantry");
        let garage = section(&mut conn, None, "general", "Garage");
        let mut drill = item(&garage, "Drill", 1.0);
        drill.expires_on = Some("2027-01-01".into());
        let (drill_id, _) = save_item(&mut conn, None, drill).unwrap();
        let inv = inventory(&conn).unwrap();
        let d = &inv.items[0];
        assert_eq!((d.unit.as_str(), d.expires_on.as_deref()), ("pcs", None));
        assert!(move_item(&conn, &drill_id, &pantry).is_err());
    }

    #[test]
    fn meals_deduct_preferred_batch_then_soonest_and_restore_on_delete() {
        let db = Db::open_in_memory().unwrap();
        let mut conn = db.conn();
        let pantry = section(&mut conn, None, "food", "Pantry");
        let food = crate::nutrition::save_food(
            &mut conn,
            None,
            crate::nutrition::FoodInput {
                name: "Pasta".into(),
                brand: None,
                base_unit: "g".into(),
                per_qty: 100.0,
                kcal: 350.0,
                protein_g: 12.0,
                carbs_g: 70.0,
                fat_g: 2.0,
                fiber_g: None,
                sugar_g: None,
                salt_g: None,
                is_favorite: false,
                notes: None,
                portions: vec![],
            },
        )
        .unwrap();
        let batch = |name: &str, qty: f64, exp: &str| {
            let mut i = item(&pantry, name, qty);
            i.food_id = Some(food.id.clone());
            i.unit = "pcs".into(); // forced to the food's unit (g)
            i.expires_on = Some(exp.into());
            i
        };
        let (soon, _) = save_item(&mut conn, None, batch("Pasta A", 100.0, "2026-12-05")).unwrap();
        let (later, _) = save_item(&mut conn, None, batch("Pasta B", 500.0, "2027-03-01")).unwrap();
        assert_eq!(stock_for_food(&conn, &food.id).unwrap()[0].item_id, soon);
        assert_eq!(stock_for_food(&conn, &food.id).unwrap()[0].unit, "g");

        // Eat 150 g, choosing the later batch: all 150 g from B.
        let log = crate::nutrition::add_log(
            &conn,
            crate::nutrition::LogInput {
                food_id: food.id.clone(),
                qty: 150.0,
                portion_id: None,
                meal: "dinner".into(),
                eaten_on: "2026-12-01".into(),
                take_from_item_id: Some(later.clone()),
            },
        );
        let log = log.unwrap();
        let qty = |id: &str| {
            inventory(&conn)
                .unwrap()
                .items
                .into_iter()
                .find(|i| i.id == id)
                .unwrap()
                .quantity
        };
        assert_eq!((qty(&soon), qty(&later)), (100.0, 350.0));

        // Eat 400 g from A: 100 g from A, the remaining 300 g from B.
        crate::nutrition::add_log(
            &conn,
            crate::nutrition::LogInput {
                food_id: food.id.clone(),
                qty: 400.0,
                portion_id: None,
                meal: "dinner".into(),
                eaten_on: "2026-12-01".into(),
                take_from_item_id: Some(soon.clone()),
            },
        )
        .unwrap();
        assert_eq!((qty(&soon), qty(&later)), (0.0, 50.0));

        // Deleting the first entry puts its 150 g back into B.
        crate::nutrition::delete_log(&conn, &log).unwrap();
        assert_eq!(qty(&later), 200.0);
    }
}
