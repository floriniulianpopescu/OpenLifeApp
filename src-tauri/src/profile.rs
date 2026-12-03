//! The user's profile (single row), weight history and the calculated nutrition goal.

use chrono::{Datelike, NaiveDate};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use crate::db::{Db, new_id, now_ms};
use crate::error::{Result, invalid};
use crate::tasks::parse_date;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileInput {
    pub first_name: String,
    pub sex: Option<String>,
    pub birth_date: Option<String>,
    pub height_cm: Option<f64>,
    /// Logged as today's weight entry when it differs from the latest one.
    pub weight_kg: Option<f64>,
    pub activity_level: Option<String>,
    pub weight_goal: Option<String>,
    pub weekly_rate_kg: Option<f64>,
    pub kcal_goal_override: Option<i64>,
    pub add_exercise_kcal: bool,
    pub locale: String,
    pub base_currency: String,
    /// true = onboarding finished (sets `onboarded_at` once).
    pub onboarded: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NutritionGoal {
    pub kcal: i64,
    pub protein_g: i64,
    pub carbs_g: i64,
    pub fat_g: i64,
    /// "override" when the user typed a goal, otherwise "calculated".
    pub source: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub first_name: String,
    pub sex: Option<String>,
    pub birth_date: Option<String>,
    pub height_cm: Option<f64>,
    pub weight_kg: Option<f64>,
    pub activity_level: Option<String>,
    pub weight_goal: Option<String>,
    pub weekly_rate_kg: Option<f64>,
    pub kcal_goal_override: Option<i64>,
    pub add_exercise_kcal: bool,
    pub locale: String,
    pub base_currency: String,
    pub onboarded_at: Option<i64>,
    /// Calculated from body data (None if data is missing).
    pub calculated_kcal: Option<i64>,
    /// Effective goal: override if set, else calculated. None until enough data.
    pub goal: Option<NutritionGoal>,
}

// ---------------------------------------------------------------------------------------------

/// `None` until onboarding has saved a profile.
#[tauri::command]
pub async fn profile_get(db: State<'_, Db>, today: String) -> Result<Option<Profile>> {
    get(&db.conn(), parse_date(&today)?)
}

#[tauri::command]
pub async fn profile_save(
    app: AppHandle,
    db: State<'_, Db>,
    input: ProfileInput,
    today: String,
) -> Result<Profile> {
    let profile = save(&mut db.conn(), input, parse_date(&today)?)?;
    crate::notifications::refresh(&app); // notification language may have changed
    Ok(profile)
}

// ---------------------------------------------------------------------------------------------

pub fn get(conn: &Connection, today: NaiveDate) -> Result<Option<Profile>> {
    let row = conn
        .query_row(
            "SELECT first_name, sex, birth_date, height_cm, activity_level, weight_goal, weekly_rate_kg,
                    kcal_goal_override, add_exercise_kcal, locale, base_currency, onboarded_at,
                    (SELECT weight_kg FROM weight_entry WHERE deleted_at IS NULL
                     ORDER BY measured_on DESC, created_at DESC LIMIT 1)
             FROM profile WHERE deleted_at IS NULL LIMIT 1",
            [],
            |r| {
                Ok(Profile {
                    first_name: r.get(0)?,
                    sex: r.get(1)?,
                    birth_date: r.get(2)?,
                    height_cm: r.get(3)?,
                    activity_level: r.get(4)?,
                    weight_goal: r.get(5)?,
                    weekly_rate_kg: r.get(6)?,
                    kcal_goal_override: r.get(7)?,
                    add_exercise_kcal: r.get(8)?,
                    locale: r.get(9)?,
                    base_currency: r.get(10)?,
                    onboarded_at: r.get(11)?,
                    weight_kg: r.get(12)?,
                    calculated_kcal: None,
                    goal: None,
                })
            },
        )
        .optional()?;
    Ok(row.map(|mut p| {
        p.calculated_kcal = calculate_kcal(&p, today);
        p.goal = p
            .kcal_goal_override
            .map(|k| goal_from_kcal(k, "override"))
            .or_else(|| p.calculated_kcal.map(|k| goal_from_kcal(k, "calculated")));
        p
    }))
}

pub fn save(conn: &mut Connection, input: ProfileInput, today: NaiveDate) -> Result<Profile> {
    let i = validate(input)?;
    let now = now_ms();
    let tx = conn.transaction()?;
    let existing: Option<(String, Option<i64>)> = tx
        .query_row(
            "SELECT id, onboarded_at FROM profile WHERE deleted_at IS NULL LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let onboarded_at = existing
        .as_ref()
        .and_then(|e| e.1)
        .or(i.onboarded.then_some(now));
    let id = existing.map(|e| e.0).unwrap_or_else(new_id);

    tx.execute(
        "INSERT INTO profile (id, first_name, sex, birth_date, height_cm, activity_level, weight_goal,
                              weekly_rate_kg, kcal_goal_override, add_exercise_kcal, locale, base_currency,
                              onboarded_at, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?14)
         ON CONFLICT (id) DO UPDATE SET
           first_name = excluded.first_name, sex = excluded.sex, birth_date = excluded.birth_date,
           height_cm = excluded.height_cm, activity_level = excluded.activity_level,
           weight_goal = excluded.weight_goal, weekly_rate_kg = excluded.weekly_rate_kg,
           kcal_goal_override = excluded.kcal_goal_override, add_exercise_kcal = excluded.add_exercise_kcal,
           locale = excluded.locale, base_currency = excluded.base_currency,
           onboarded_at = excluded.onboarded_at, updated_at = excluded.updated_at",
        params![
            id, i.first_name, i.sex, i.birth_date, i.height_cm, i.activity_level, i.weight_goal,
            i.weekly_rate_kg, i.kcal_goal_override, i.add_exercise_kcal, i.locale, i.base_currency,
            onboarded_at, now
        ],
    )?;

    if let Some(kg) = i.weight_kg {
        let latest: Option<f64> = tx
            .query_row(
                "SELECT weight_kg FROM weight_entry WHERE deleted_at IS NULL
                 ORDER BY measured_on DESC, created_at DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .optional()?;
        if latest.is_none_or(|l| (l - kg).abs() > 0.001) {
            add_weight(&tx, today, kg, now)?;
        }
    }
    tx.commit()?;
    Ok(get(conn, today)?.expect("profile was just saved"))
}

/// One entry per day: re-weighing the same day replaces that day's value.
fn add_weight(conn: &Connection, day: NaiveDate, kg: f64, now: i64) -> Result<()> {
    let day = day.to_string();
    let updated = conn.execute(
        "UPDATE weight_entry SET weight_kg = ?2, updated_at = ?3 WHERE measured_on = ?1 AND deleted_at IS NULL",
        params![day, kg, now],
    )?;
    if updated == 0 {
        conn.execute(
            "INSERT INTO weight_entry (id, measured_on, weight_kg, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?4)",
            params![new_id(), day, kg, now],
        )?;
    }
    Ok(())
}

fn validate(mut i: ProfileInput) -> Result<ProfileInput> {
    i.first_name = i.first_name.trim().to_string();
    if i.first_name.is_empty() {
        return invalid("Name is required");
    }
    let one_of = |v: &Option<String>, allowed: &[&str], what: &str| -> Result<()> {
        match v {
            Some(s) if !allowed.contains(&s.as_str()) => invalid(format!("Invalid {what}")),
            _ => Ok(()),
        }
    };
    one_of(&i.sex, &["male", "female"], "sex")?;
    one_of(
        &i.activity_level,
        &["sedentary", "light", "moderate", "active", "very_active"],
        "activity level",
    )?;
    one_of(&i.weight_goal, &["lose", "maintain", "gain"], "goal")?;
    if let Some(b) = &i.birth_date {
        parse_date(b)?;
    }
    if i.height_cm.is_some_and(|h| !(50.0..=272.0).contains(&h)) {
        return invalid("Height must be between 50 and 272 cm");
    }
    if i.weight_kg.is_some_and(|w| !(20.0..=500.0).contains(&w)) {
        return invalid("Weight must be between 20 and 500 kg");
    }
    if i.weekly_rate_kg.is_some_and(|r| !(0.0..=1.5).contains(&r)) {
        return invalid("Weekly change must be between 0 and 1.5 kg");
    }
    if i.kcal_goal_override
        .is_some_and(|k| !(800..=10_000).contains(&k))
    {
        return invalid("Calorie goal must be between 800 and 10 000");
    }
    if !matches!(i.locale.as_str(), "en" | "ro") {
        return invalid("Language must be English or Romanian");
    }
    i.base_currency = i.base_currency.trim().to_ascii_uppercase();
    if i.base_currency.len() != 3 || !i.base_currency.chars().all(|c| c.is_ascii_alphabetic()) {
        return invalid("Currency must be a 3-letter code");
    }
    Ok(i)
}

// ---------------------------------------------------------------------------------------------
// Nutrition goal
// ---------------------------------------------------------------------------------------------

const KCAL_PER_KG: f64 = 7700.0;
const MIN_KCAL: f64 = 1200.0;

/// Mifflin-St Jeor BMR × activity factor ± weekly weight change. None if body data is missing.
fn calculate_kcal(p: &Profile, today: NaiveDate) -> Option<i64> {
    let weight = p.weight_kg?;
    let height = p.height_cm?;
    let birth = NaiveDate::parse_from_str(p.birth_date.as_deref()?, "%Y-%m-%d").ok()?;
    let age = age_on(birth, today) as f64;
    let sex_offset = match p.sex.as_deref()? {
        "male" => 5.0,
        _ => -161.0,
    };
    let bmr = 10.0 * weight + 6.25 * height - 5.0 * age + sex_offset;
    let factor = match p.activity_level.as_deref().unwrap_or("sedentary") {
        "light" => 1.375,
        "moderate" => 1.55,
        "active" => 1.725,
        "very_active" => 1.9,
        _ => 1.2,
    };
    let daily_change = p.weekly_rate_kg.unwrap_or(0.5) * KCAL_PER_KG / 7.0;
    let adjust = match p.weight_goal.as_deref().unwrap_or("maintain") {
        "lose" => -daily_change,
        "gain" => daily_change,
        _ => 0.0,
    };
    Some(((bmr * factor + adjust).max(MIN_KCAL) / 10.0).round() as i64 * 10)
}

fn age_on(birth: NaiveDate, today: NaiveDate) -> i32 {
    let mut age = today.year() - birth.year();
    if (today.month(), today.day()) < (birth.month(), birth.day()) {
        age -= 1;
    }
    age.max(0)
}

/// Default macro split: 30% protein, 40% carbs, 30% fat (4 / 4 / 9 kcal per gram).
fn goal_from_kcal(kcal: i64, source: &'static str) -> NutritionGoal {
    let k = kcal as f64;
    NutritionGoal {
        kcal,
        protein_g: (k * 0.30 / 4.0).round() as i64,
        carbs_g: (k * 0.40 / 4.0).round() as i64,
        fat_g: (k * 0.30 / 9.0).round() as i64,
        source,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        parse_date(s).unwrap()
    }

    fn input() -> ProfileInput {
        ProfileInput {
            first_name: " Alex ".into(),
            sex: Some("male".into()),
            birth_date: Some("1996-06-15".into()),
            height_cm: Some(180.0),
            weight_kg: Some(80.0),
            activity_level: Some("moderate".into()),
            weight_goal: Some("lose".into()),
            weekly_rate_kg: Some(0.5),
            kcal_goal_override: None,
            add_exercise_kcal: true,
            locale: "en".into(),
            base_currency: "ron".into(),
            onboarded: true,
        }
    }

    #[test]
    fn no_profile_until_saved() {
        let db = Db::open_in_memory().unwrap();
        assert!(get(&db.conn(), d("2026-12-01")).unwrap().is_none());
    }

    #[test]
    fn saves_profile_and_calculates_goal() {
        let db = Db::open_in_memory().unwrap();
        let mut conn = db.conn();
        let p = save(&mut conn, input(), d("2026-12-01")).unwrap();

        assert_eq!(p.first_name, "Alex");
        assert_eq!(p.base_currency, "RON");
        assert!(p.onboarded_at.is_some());
        // age 30: BMR = 800 + 1125 - 150 + 5 = 1780; × 1.55 = 2759; − 550 = 2209 → 2210
        assert_eq!(p.calculated_kcal, Some(2210));
        let g = p.goal.unwrap();
        assert_eq!((g.kcal, g.source), (2210, "calculated"));
        assert_eq!((g.protein_g, g.carbs_g, g.fat_g), (166, 221, 74));
    }

    #[test]
    fn override_wins_and_weight_history_is_kept() {
        let db = Db::open_in_memory().unwrap();
        let mut conn = db.conn();
        save(&mut conn, input(), d("2026-12-01")).unwrap();

        let mut next = input();
        next.weight_kg = Some(79.0);
        next.kcal_goal_override = Some(2000);
        let p = save(&mut conn, next.clone(), d("2026-12-08")).unwrap();
        assert_eq!(p.weight_kg, Some(79.0));
        assert_eq!(p.goal.unwrap().source, "override");

        // Same weight again → no new entry; same-day re-weigh replaces.
        save(&mut conn, next.clone(), d("2026-12-09")).unwrap();
        next.weight_kg = Some(78.6);
        save(&mut conn, next, d("2026-12-08")).unwrap();
        let count: i64 = conn
            .query_row("SELECT count(*) FROM weight_entry", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 2);
    }

    #[test]
    fn missing_body_data_means_no_goal() {
        let db = Db::open_in_memory().unwrap();
        let mut i = input();
        i.height_cm = None;
        let p = save(&mut db.conn(), i, d("2026-12-01")).unwrap();
        assert!(p.goal.is_none());
    }

    #[test]
    fn rejects_bad_input() {
        let db = Db::open_in_memory().unwrap();
        let mut i = input();
        i.first_name = "  ".into();
        assert!(save(&mut db.conn(), i, d("2026-12-01")).is_err());
        let mut i = input();
        i.base_currency = "EURO".into();
        assert!(save(&mut db.conn(), i, d("2026-12-01")).is_err());
    }
}
