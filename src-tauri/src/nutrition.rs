//! Nutrition & exercise: personal food library (with portions), food log, exercise sessions,
//! and the per-day summary used by the Health tab and the Home calories card.
//!
//! Food log rows snapshot their nutrients, so editing a food never rewrites past days.
//! Recipes (food.kind = 'recipe') and pantry deduction come later.

use std::collections::HashSet;

use chrono::NaiveDate;
use rusqlite::{Connection, OptionalExtension, Row, Transaction, params};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db::{Db, new_id, now_ms};
use crate::error::{Error, Result, invalid};
use crate::profile::{self, NutritionGoal};
use crate::storage;
use crate::tasks::parse_date;

// ---------------------------------------------------------------------------------------------
// Types (mirrored in src/lib/api/nutrition.ts)
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Portion {
    /// None when creating a new portion.
    pub id: Option<String>,
    pub name: String,
    /// Amount in the food's base unit.
    pub qty: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FoodInput {
    pub name: String,
    pub brand: Option<String>,
    /// 'g' | 'ml' | 'pcs'
    pub base_unit: String,
    /// Nutrients below are per this many base units (100 g / 100 ml / 1 pcs).
    pub per_qty: f64,
    pub kcal: f64,
    pub protein_g: f64,
    pub carbs_g: f64,
    pub fat_g: f64,
    pub fiber_g: Option<f64>,
    pub sugar_g: Option<f64>,
    pub salt_g: Option<f64>,
    #[serde(default)]
    pub is_favorite: bool,
    pub notes: Option<String>,
    /// Replaces the food's portions (ids keep existing ones).
    #[serde(default)]
    pub portions: Vec<Portion>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Food {
    pub id: String,
    pub name: String,
    pub brand: Option<String>,
    pub base_unit: String,
    pub per_qty: f64,
    pub kcal: f64,
    pub protein_g: f64,
    pub carbs_g: f64,
    pub fat_g: f64,
    pub fiber_g: Option<f64>,
    pub sugar_g: Option<f64>,
    pub salt_g: Option<f64>,
    pub is_favorite: bool,
    pub notes: Option<String>,
    pub portions: Vec<Portion>,
    pub last_used_at: Option<i64>,
}

#[derive(Debug, Clone, Copy, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Totals {
    pub kcal: f64,
    pub protein_g: f64,
    pub carbs_g: f64,
    pub fat_g: f64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogInput {
    pub food_id: String,
    /// Amount in the food's base unit.
    pub qty: f64,
    pub portion_id: Option<String>,
    pub meal: String,
    pub eaten_on: String,
    /// Take the eaten amount out of the pantry, starting with this stock item.
    #[serde(default)]
    pub take_from_item_id: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    pub id: String,
    pub food_id: String,
    pub food_name: String,
    pub brand: Option<String>,
    pub base_unit: String,
    pub meal: String,
    pub qty: f64,
    pub portion_id: Option<String>,
    pub portion_name: Option<String>,
    pub portion_qty: Option<f64>,
    pub kcal: f64,
    pub protein_g: f64,
    pub carbs_g: f64,
    pub fat_g: f64,
    pub eaten_at: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExerciseInput {
    pub name: String,
    pub done_on: String,
    pub duration_min: i64,
    pub kcal_burned: Option<f64>,
    pub note: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExerciseSession {
    pub id: String,
    pub name: String,
    pub done_on: String,
    pub started_at: i64,
    pub duration_min: i64,
    pub kcal_burned: Option<f64>,
    pub note: Option<String>,
}

/// Last values used for an exercise name, to pre-fill the form.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentExercise {
    pub name: String,
    pub duration_min: i64,
    pub kcal_burned: Option<f64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DaySummary {
    pub date: String,
    pub goal: Option<NutritionGoal>,
    pub add_exercise_kcal: bool,
    pub eaten: Totals,
    pub burned_kcal: f64,
    /// goal (+ burned if add_exercise_kcal); None without a goal.
    pub budget_kcal: Option<f64>,
    pub remaining_kcal: Option<f64>,
    pub entries: Vec<LogEntry>,
    pub exercises: Vec<ExerciseSession>,
}

pub const MEALS: [&str; 4] = ["breakfast", "lunch", "dinner", "snack"];
const UNITS: [&str; 3] = ["g", "ml", "pcs"];

// ---------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------

/// Food library: favorites first, then most recently used, then by name. `query` filters by name/brand.
#[tauri::command]
pub async fn foods_list(db: State<'_, Db>, query: Option<String>) -> Result<Vec<Food>> {
    list_foods(&db.conn(), query.as_deref())
}

/// Creates (`id` = None) or updates a food.
#[tauri::command]
pub async fn food_save(db: State<'_, Db>, id: Option<String>, input: FoodInput) -> Result<Food> {
    save_food(&mut db.conn(), id.as_deref(), input)
}

#[tauri::command]
pub async fn food_delete(db: State<'_, Db>, id: String) -> Result<()> {
    let now = now_ms();
    let n = db.conn().execute(
        "UPDATE food SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1 AND deleted_at IS NULL",
        params![id, now],
    )?;
    if n == 0 {
        return Err(Error::NotFound);
    }
    Ok(())
}

#[tauri::command]
pub async fn nutrition_day(db: State<'_, Db>, date: String) -> Result<DaySummary> {
    day_summary(&db.conn(), parse_date(&date)?)
}

#[tauri::command]
pub async fn food_log_add(db: State<'_, Db>, input: LogInput) -> Result<String> {
    add_log(&db.conn(), input)
}

/// Changes amount and/or meal; nutrients scale from the entry's own snapshot.
#[tauri::command]
pub async fn food_log_update(
    db: State<'_, Db>,
    id: String,
    qty: f64,
    portion_id: Option<String>,
    meal: String,
) -> Result<()> {
    update_log(&db.conn(), &id, qty, portion_id, &meal)
}

#[tauri::command]
pub async fn food_log_delete(db: State<'_, Db>, id: String) -> Result<()> {
    delete_log(&db.conn(), &id)
}

/// Creates (`id` = None) or updates an exercise session.
#[tauri::command]
pub async fn exercise_save(
    db: State<'_, Db>,
    id: Option<String>,
    input: ExerciseInput,
) -> Result<()> {
    save_exercise(&db.conn(), id.as_deref(), input)
}

#[tauri::command]
pub async fn exercise_delete(db: State<'_, Db>, id: String) -> Result<()> {
    let now = now_ms();
    let n = db.conn().execute(
        "UPDATE exercise_session SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1 AND deleted_at IS NULL",
        params![id, now],
    )?;
    if n == 0 {
        return Err(Error::NotFound);
    }
    Ok(())
}

#[tauri::command]
pub async fn exercise_recent(db: State<'_, Db>) -> Result<Vec<RecentExercise>> {
    recent_exercises(&db.conn())
}

// ---------------------------------------------------------------------------------------------
// Foods
// ---------------------------------------------------------------------------------------------

const FOOD_COLS: &str =
    "f.id, f.name, f.brand, f.base_unit, f.per_qty, f.kcal, f.protein_g, f.carbs_g, f.fat_g,
    f.fiber_g, f.sugar_g, f.salt_g, f.is_favorite, f.notes,
    (SELECT MAX(l.eaten_at) FROM food_log l WHERE l.food_id = f.id AND l.deleted_at IS NULL) AS last_used";

fn food_from_row(r: &Row) -> rusqlite::Result<Food> {
    Ok(Food {
        id: r.get(0)?,
        name: r.get(1)?,
        brand: r.get(2)?,
        base_unit: r.get(3)?,
        per_qty: r.get(4)?,
        kcal: r.get(5)?,
        protein_g: r.get(6)?,
        carbs_g: r.get(7)?,
        fat_g: r.get(8)?,
        fiber_g: r.get(9)?,
        sugar_g: r.get(10)?,
        salt_g: r.get(11)?,
        is_favorite: r.get(12)?,
        notes: r.get(13)?,
        last_used_at: r.get(14)?,
        portions: vec![],
    })
}

fn load_portions(conn: &Connection, food: &mut Food) -> Result<()> {
    let mut stmt = conn.prepare_cached(
        "SELECT id, name, qty FROM food_portion WHERE food_id = ?1 AND deleted_at IS NULL ORDER BY qty",
    )?;
    food.portions = stmt
        .query_map([&food.id], |r| {
            Ok(Portion {
                id: Some(r.get(0)?),
                name: r.get(1)?,
                qty: r.get(2)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    Ok(())
}

pub fn list_foods(conn: &Connection, query: Option<&str>) -> Result<Vec<Food>> {
    let pattern = format!("%{}%", query.unwrap_or("").trim());
    let mut stmt = conn.prepare(&format!(
        "SELECT {FOOD_COLS} FROM food f
         WHERE f.deleted_at IS NULL AND f.kind = 'food'
           AND (f.name LIKE ?1 OR COALESCE(f.brand, '') LIKE ?1)
         ORDER BY f.is_favorite DESC, last_used IS NULL, last_used DESC, f.name COLLATE NOCASE
         LIMIT 200"
    ))?;
    let mut foods = stmt
        .query_map([pattern], food_from_row)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for f in &mut foods {
        load_portions(conn, f)?;
    }
    Ok(foods)
}

fn get_food(conn: &Connection, id: &str) -> Result<Food> {
    let mut food = conn
        .query_row(
            &format!("SELECT {FOOD_COLS} FROM food f WHERE f.id = ?1"),
            [id],
            food_from_row,
        )
        .optional()?
        .ok_or(Error::NotFound)?;
    load_portions(conn, &mut food)?;
    Ok(food)
}

fn validate_food(mut i: FoodInput) -> Result<FoodInput> {
    i.name = i.name.trim().to_string();
    if i.name.is_empty() {
        return invalid("Name is required");
    }
    i.brand = i
        .brand
        .map(|b| b.trim().to_string())
        .filter(|b| !b.is_empty());
    i.notes = i
        .notes
        .map(|n| n.trim().to_string())
        .filter(|n| !n.is_empty());
    if !UNITS.contains(&i.base_unit.as_str()) {
        return invalid("Unit must be g, ml or pcs");
    }
    if i.per_qty.is_nan() || i.per_qty <= 0.0 {
        return invalid("Amount must be greater than 0");
    }
    let values = [
        Some(i.kcal),
        Some(i.protein_g),
        Some(i.carbs_g),
        Some(i.fat_g),
        i.fiber_g,
        i.sugar_g,
        i.salt_g,
    ];
    if values.iter().flatten().any(|v| !v.is_finite() || *v < 0.0) {
        return invalid("Nutrition values can't be negative");
    }
    for p in &mut i.portions {
        p.name = p.name.trim().to_string();
        if p.name.is_empty() || p.qty.is_nan() || p.qty <= 0.0 {
            return invalid("Each portion needs a name and an amount above 0");
        }
    }
    Ok(i)
}

pub fn save_food(conn: &mut Connection, id: Option<&str>, input: FoodInput) -> Result<Food> {
    let i = validate_food(input)?;
    let now = now_ms();
    let tx = conn.transaction()?;
    let id = match id {
        Some(id) => {
            let n = tx.execute(
                "UPDATE food SET name = ?2, brand = ?3, base_unit = ?4, per_qty = ?5, kcal = ?6, protein_g = ?7,
                                 carbs_g = ?8, fat_g = ?9, fiber_g = ?10, sugar_g = ?11, salt_g = ?12,
                                 is_favorite = ?13, notes = ?14, updated_at = ?15
                 WHERE id = ?1 AND deleted_at IS NULL",
                params![id, i.name, i.brand, i.base_unit, i.per_qty, i.kcal, i.protein_g, i.carbs_g, i.fat_g,
                        i.fiber_g, i.sugar_g, i.salt_g, i.is_favorite, i.notes, now],
            )?;
            if n == 0 {
                return Err(Error::NotFound);
            }
            id.to_string()
        }
        None => {
            let id = new_id();
            tx.execute(
                "INSERT INTO food (id, kind, name, brand, base_unit, per_qty, kcal, protein_g, carbs_g, fat_g,
                                   fiber_g, sugar_g, salt_g, is_favorite, notes, created_at, updated_at)
                 VALUES (?1, 'food', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?15)",
                params![id, i.name, i.brand, i.base_unit, i.per_qty, i.kcal, i.protein_g, i.carbs_g, i.fat_g,
                        i.fiber_g, i.sugar_g, i.salt_g, i.is_favorite, i.notes, now],
            )?;
            id
        }
    };
    write_portions(&tx, &id, &i.portions, now)?;
    tx.commit()?;
    get_food(conn, &id)
}

/// Portions not in `portions` are soft-deleted (old log entries keep pointing at them).
fn write_portions(tx: &Transaction, food_id: &str, portions: &[Portion], now: i64) -> Result<()> {
    let keep: HashSet<&str> = portions.iter().filter_map(|p| p.id.as_deref()).collect();
    let existing: Vec<String> = {
        let mut stmt =
            tx.prepare("SELECT id FROM food_portion WHERE food_id = ?1 AND deleted_at IS NULL")?;
        stmt.query_map([food_id], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?
    };
    for id in existing.iter().filter(|id| !keep.contains(id.as_str())) {
        tx.execute(
            "UPDATE food_portion SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1",
            params![id, now],
        )?;
    }
    for p in portions {
        match &p.id {
            Some(id) if existing.contains(id) => {
                tx.execute(
                    "UPDATE food_portion SET name = ?2, qty = ?3, updated_at = ?4 WHERE id = ?1",
                    params![id, p.name, p.qty, now],
                )?;
            }
            _ => {
                tx.execute(
                    "INSERT INTO food_portion (id, food_id, name, qty, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
                    params![new_id(), food_id, p.name, p.qty, now],
                )?;
            }
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Food log
// ---------------------------------------------------------------------------------------------

fn check_meal(meal: &str) -> Result<()> {
    if MEALS.contains(&meal) {
        Ok(())
    } else {
        invalid("Meal must be breakfast, lunch, dinner or snack")
    }
}

fn check_qty(qty: f64) -> Result<()> {
    if qty.is_finite() && qty > 0.0 && qty <= 100_000.0 {
        Ok(())
    } else {
        invalid("Amount must be greater than 0")
    }
}

pub fn add_log(conn: &Connection, i: LogInput) -> Result<String> {
    check_meal(&i.meal)?;
    check_qty(i.qty)?;
    let day = parse_date(&i.eaten_on)?;
    let food = get_food(conn, &i.food_id)?;
    if let Some(pid) = &i.portion_id
        && !food.portions.iter().any(|p| p.id.as_deref() == Some(pid))
    {
        return invalid("Unknown portion");
    }
    let f = i.qty / food.per_qty;
    let id = new_id();
    let now = now_ms();
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "INSERT INTO food_log (id, eaten_at, eaten_on, meal, food_id, qty, portion_id, kcal, protein_g, carbs_g,
                               fat_g, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?2, ?2)",
        params![id, now, day.to_string(), i.meal, food.id, i.qty, i.portion_id,
                food.kcal * f, food.protein_g * f, food.carbs_g * f, food.fat_g * f],
    )?;
    if let Some(item_id) = &i.take_from_item_id {
        storage::deduct_for_meal(&tx, &id, &food.id, i.qty, item_id)?;
    }
    tx.commit()?;
    Ok(id)
}

/// Soft-deletes an entry and puts back anything it took from the pantry.
pub fn delete_log(conn: &Connection, id: &str) -> Result<()> {
    let tx = conn.unchecked_transaction()?;
    let n = tx.execute(
        "UPDATE food_log SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1 AND deleted_at IS NULL",
        params![id, now_ms()],
    )?;
    if n == 0 {
        return Err(Error::NotFound);
    }
    storage::restore_for_meal(&tx, id)?;
    tx.commit()?;
    Ok(())
}

pub fn update_log(
    conn: &Connection,
    id: &str,
    qty: f64,
    portion_id: Option<String>,
    meal: &str,
) -> Result<()> {
    check_meal(meal)?;
    check_qty(qty)?;
    let old_qty: f64 = conn
        .query_row(
            "SELECT qty FROM food_log WHERE id = ?1 AND deleted_at IS NULL",
            [id],
            |r| r.get(0),
        )
        .optional()?
        .ok_or(Error::NotFound)?;
    let f = qty / old_qty;
    conn.execute(
        "UPDATE food_log SET qty = ?2, portion_id = ?3, meal = ?4,
                kcal = kcal * ?5, protein_g = protein_g * ?5, carbs_g = carbs_g * ?5, fat_g = fat_g * ?5,
                updated_at = ?6
         WHERE id = ?1",
        params![id, qty, portion_id, meal, f, now_ms()],
    )?;
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Exercise
// ---------------------------------------------------------------------------------------------

pub fn save_exercise(conn: &Connection, id: Option<&str>, i: ExerciseInput) -> Result<()> {
    let name = i.name.trim();
    if name.is_empty() {
        return invalid("Name is required");
    }
    if !(1..=24 * 60).contains(&i.duration_min) {
        return invalid("Duration must be between 1 and 1440 minutes");
    }
    if i.kcal_burned
        .is_some_and(|k| !k.is_finite() || !(0.0..=10_000.0).contains(&k))
    {
        return invalid("Calories burned must be between 0 and 10 000");
    }
    let day = parse_date(&i.done_on)?.to_string();
    let note = i
        .note
        .map(|n| n.trim().to_string())
        .filter(|n| !n.is_empty());
    let now = now_ms();
    match id {
        Some(id) => {
            let n = conn.execute(
                "UPDATE exercise_session SET name = ?2, done_on = ?3, duration_min = ?4, kcal_burned = ?5,
                        note = ?6, updated_at = ?7
                 WHERE id = ?1 AND deleted_at IS NULL",
                params![id, name, day, i.duration_min, i.kcal_burned, note, now],
            )?;
            if n == 0 {
                return Err(Error::NotFound);
            }
        }
        None => {
            conn.execute(
                "INSERT INTO exercise_session (id, name, started_at, done_on, duration_min, kcal_burned, note,
                                               created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?3, ?3)",
                params![new_id(), name, now, day, i.duration_min, i.kcal_burned, note],
            )?;
        }
    }
    Ok(())
}

pub fn recent_exercises(conn: &Connection) -> Result<Vec<RecentExercise>> {
    // Latest session per name (case-insensitive), most recent first.
    let mut stmt = conn.prepare(
        "SELECT name, duration_min, kcal_burned FROM exercise_session s
         WHERE deleted_at IS NULL AND started_at = (
           SELECT MAX(started_at) FROM exercise_session s2
           WHERE s2.deleted_at IS NULL AND s2.name = s.name COLLATE NOCASE)
         GROUP BY name COLLATE NOCASE
         ORDER BY started_at DESC LIMIT 20",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(RecentExercise {
            name: r.get(0)?,
            duration_min: r.get(1)?,
            kcal_burned: r.get(2)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

// ---------------------------------------------------------------------------------------------
// Day summary
// ---------------------------------------------------------------------------------------------

pub fn day_summary(conn: &Connection, day: NaiveDate) -> Result<DaySummary> {
    let date = day.to_string();
    let profile = profile::get(conn, day)?;

    let mut stmt = conn.prepare(
        "SELECT l.id, l.food_id, f.name, f.brand, f.base_unit, l.meal, l.qty, l.portion_id, p.name, p.qty,
                l.kcal, l.protein_g, l.carbs_g, l.fat_g, l.eaten_at
         FROM food_log l
         JOIN food f ON f.id = l.food_id
         LEFT JOIN food_portion p ON p.id = l.portion_id
         WHERE l.eaten_on = ?1 AND l.deleted_at IS NULL
         ORDER BY l.eaten_at",
    )?;
    let entries = stmt
        .query_map([&date], |r| {
            Ok(LogEntry {
                id: r.get(0)?,
                food_id: r.get(1)?,
                food_name: r.get(2)?,
                brand: r.get(3)?,
                base_unit: r.get(4)?,
                meal: r.get(5)?,
                qty: r.get(6)?,
                portion_id: r.get(7)?,
                portion_name: r.get(8)?,
                portion_qty: r.get(9)?,
                kcal: r.get(10)?,
                protein_g: r.get(11)?,
                carbs_g: r.get(12)?,
                fat_g: r.get(13)?,
                eaten_at: r.get(14)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    let mut stmt = conn.prepare(
        "SELECT id, name, done_on, started_at, duration_min, kcal_burned, note FROM exercise_session
         WHERE done_on = ?1 AND deleted_at IS NULL ORDER BY started_at",
    )?;
    let exercises = stmt
        .query_map([&date], |r| {
            Ok(ExerciseSession {
                id: r.get(0)?,
                name: r.get(1)?,
                done_on: r.get(2)?,
                started_at: r.get(3)?,
                duration_min: r.get(4)?,
                kcal_burned: r.get(5)?,
                note: r.get(6)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    let eaten = entries.iter().fold(Totals::default(), |t, e| Totals {
        kcal: t.kcal + e.kcal,
        protein_g: t.protein_g + e.protein_g,
        carbs_g: t.carbs_g + e.carbs_g,
        fat_g: t.fat_g + e.fat_g,
    });
    // `+ 0.0` turns the -0.0 an empty float sum returns into 0.0.
    let burned_kcal: f64 = exercises.iter().filter_map(|e| e.kcal_burned).sum::<f64>() + 0.0;
    let add_exercise_kcal = profile.as_ref().is_none_or(|p| p.add_exercise_kcal);
    let goal = profile.and_then(|p| p.goal);
    let budget_kcal =
        goal.map(|g| g.kcal as f64 + if add_exercise_kcal { burned_kcal } else { 0.0 });

    Ok(DaySummary {
        date,
        goal,
        add_exercise_kcal,
        eaten,
        burned_kcal,
        budget_kcal,
        remaining_kcal: budget_kcal.map(|b| b - eaten.kcal),
        entries,
        exercises,
    })
}

// ---------------------------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        parse_date(s).unwrap()
    }

    fn bread() -> FoodInput {
        FoodInput {
            name: "Whole-grain bread".into(),
            brand: None,
            base_unit: "g".into(),
            per_qty: 100.0,
            kcal: 250.0,
            protein_g: 10.0,
            carbs_g: 40.0,
            fat_g: 4.0,
            fiber_g: Some(7.0),
            sugar_g: None,
            salt_g: None,
            is_favorite: false,
            notes: None,
            portions: vec![Portion {
                id: None,
                name: "slice".into(),
                qty: 40.0,
            }],
        }
    }

    fn with_profile(conn: &mut Connection, add_exercise: bool) {
        profile::save(
            conn,
            profile::ProfileInput {
                first_name: "A".into(),
                sex: None,
                birth_date: None,
                height_cm: None,
                weight_kg: None,
                activity_level: None,
                weight_goal: None,
                weekly_rate_kg: None,
                kcal_goal_override: Some(2000),
                add_exercise_kcal: add_exercise,
                locale: "en".into(),
                base_currency: "RON".into(),
                onboarded: true,
            },
            d("2026-12-01"),
        )
        .unwrap();
    }

    #[test]
    fn logs_scale_nutrients_and_snapshot_them() {
        let db = Db::open_in_memory().unwrap();
        let mut conn = db.conn();
        with_profile(&mut conn, true);
        let food = save_food(&mut conn, None, bread()).unwrap();
        let slice = food.portions[0].id.clone();

        let id = add_log(
            &conn,
            LogInput {
                food_id: food.id.clone(),
                qty: 80.0,
                portion_id: slice,
                meal: "breakfast".into(),
                eaten_on: "2026-12-01".into(),
                take_from_item_id: None,
            },
        )
        .unwrap();
        let day = day_summary(&conn, d("2026-12-01")).unwrap();
        assert_eq!(
            day.eaten,
            Totals {
                kcal: 200.0,
                protein_g: 8.0,
                carbs_g: 32.0,
                fat_g: 3.2
            }
        );
        assert_eq!(day.entries[0].portion_name.as_deref(), Some("slice"));
        assert_eq!(day.remaining_kcal, Some(1800.0));

        // Editing the food doesn't change history; editing the entry scales its own snapshot.
        let mut changed = bread();
        changed.kcal = 999.0;
        changed.portions = food.portions.clone();
        save_food(&mut conn, Some(&food.id), changed).unwrap();
        update_log(&conn, &id, 40.0, None, "lunch").unwrap();
        let day = day_summary(&conn, d("2026-12-01")).unwrap();
        assert_eq!(day.eaten.kcal, 100.0);
        assert_eq!(day.entries[0].meal, "lunch");
    }

    #[test]
    fn exercise_adds_to_budget_only_when_enabled() {
        let db = Db::open_in_memory().unwrap();
        let mut conn = db.conn();
        with_profile(&mut conn, true);
        save_exercise(
            &conn,
            None,
            ExerciseInput {
                name: "Run".into(),
                done_on: "2026-12-01".into(),
                duration_min: 30,
                kcal_burned: Some(300.0),
                note: None,
            },
        )
        .unwrap();
        let day = day_summary(&conn, d("2026-12-01")).unwrap();
        assert_eq!((day.burned_kcal, day.budget_kcal), (300.0, Some(2300.0)));

        with_profile(&mut conn, false);
        let day = day_summary(&conn, d("2026-12-01")).unwrap();
        assert_eq!(day.budget_kcal, Some(2000.0));
        assert_eq!(recent_exercises(&conn).unwrap()[0].duration_min, 30);
    }

    #[test]
    fn removed_portions_are_soft_deleted_and_search_works() {
        let db = Db::open_in_memory().unwrap();
        let mut conn = db.conn();
        let food = save_food(&mut conn, None, bread()).unwrap();
        let mut edit = bread();
        edit.portions = vec![Portion {
            id: None,
            name: "loaf".into(),
            qty: 500.0,
        }];
        let food = save_food(&mut conn, Some(&food.id), edit).unwrap();
        assert_eq!(food.portions.len(), 1);
        assert_eq!(food.portions[0].name, "loaf");

        assert_eq!(list_foods(&conn, Some("grain")).unwrap().len(), 1);
        assert!(list_foods(&conn, Some("apple")).unwrap().is_empty());
    }

    #[test]
    fn rejects_bad_input() {
        let db = Db::open_in_memory().unwrap();
        let mut conn = db.conn();
        let mut f = bread();
        f.kcal = -1.0;
        assert!(save_food(&mut conn, None, f).is_err());
        let food = save_food(&mut conn, None, bread()).unwrap();
        let bad_meal = LogInput {
            food_id: food.id,
            qty: 10.0,
            portion_id: None,
            meal: "brunch".into(),
            eaten_on: "2026-12-01".into(),
            take_from_item_id: None,
        };
        assert!(add_log(&conn, bad_meal).is_err());
    }
}
