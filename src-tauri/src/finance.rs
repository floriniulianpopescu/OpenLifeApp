//! Storage › Finance: accounts, categories, transactions (with BNR currency conversion),
//! monthly budgets, recurring transactions (confirmed by the user) and the monthly report.
//!
//! Money is INTEGER minor units. Every transaction stores three amounts:
//!   amount + currency   what was paid
//!   account_amount      what left/entered the account, in the account's currency
//!   base_amount         in the profile's base currency (used by reports)

use std::collections::HashSet;

use chrono::{Datelike, Days, NaiveDate};
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db::{Db, new_id, now_ms};
use crate::error::{Error, Result, invalid};
use crate::tasks::{expand, parse_date};

// ---------------------------------------------------------------------------------------------
// Types (mirrored in src/lib/api/finance.ts)
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub currency: String,
    pub opening_balance: i64,
    /// Current balance in the account's currency.
    pub balance: i64,
    pub archived: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountInput {
    pub name: String,
    pub kind: String,
    pub currency: String,
    pub opening_balance: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Category {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub color: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryInput {
    pub kind: String,
    pub name: String,
    pub color: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Transaction {
    pub id: String,
    pub kind: String,
    pub account_id: String,
    pub to_account_id: Option<String>,
    pub category_id: Option<String>,
    pub amount: i64,
    pub currency: String,
    pub account_amount: i64,
    pub to_account_amount: Option<i64>,
    pub base_amount: i64,
    pub fx_rate: Option<String>,
    pub fx_source: Option<String>,
    pub occurred_on: String,
    pub note: Option<String>,
    pub recurring_id: Option<String>,
    pub store_name: Option<String>,
    pub lines: Vec<Line>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TxInput {
    pub kind: String,
    pub account_id: String,
    pub to_account_id: Option<String>,
    pub category_id: Option<String>,
    /// Minor units, in `currency`.
    pub amount: i64,
    pub currency: String,
    pub occurred_on: String,
    pub note: Option<String>,
    /// Base-currency units per 1 unit of `currency`; overrides the BNR rate.
    pub manual_rate: Option<f64>,
    /// Transfers between different currencies: what arrived, if known.
    pub to_account_amount: Option<i64>,
    #[serde(default)]
    pub recurring_id: Option<String>,
    /// Shop / payee; created on first use.
    #[serde(default)]
    pub store_name: Option<String>,
    /// Itemised purchase (expenses only). `None` leaves existing lines untouched; when present
    /// and non-empty, the transaction amount becomes the sum of the lines.
    #[serde(default)]
    pub lines: Option<Vec<LineInput>>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LineInput {
    /// Existing line (kept as-is for pantry purposes); None = new line.
    pub id: Option<String>,
    pub product_name: String,
    pub food_id: Option<String>,
    pub quantity: f64,
    pub unit: String,
    /// Line total, minor units, transaction currency.
    pub total_amount: i64,
    /// New lines only: also add this purchase to the pantry as a batch.
    pub add_to_pantry: Option<PantryTarget>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PantryTarget {
    pub section_id: String,
    pub expires_on: Option<String>,
    /// e.g. 500 (g) per pack; the line quantity is the total.
    pub package_size: Option<f64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Line {
    pub id: String,
    pub product_name: String,
    pub food_id: Option<String>,
    pub storage_item_id: Option<String>,
    pub quantity: f64,
    pub unit: String,
    pub total_amount: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductSuggestion {
    pub name: String,
    pub food_id: Option<String>,
    pub unit: String,
    pub last_quantity: f64,
    pub last_total: i64,
    pub currency: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PurchaseSuggestions {
    pub stores: Vec<String>,
    pub products: Vec<ProductSuggestion>,
}

/// One purchase of a product, for price comparison.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PricePoint {
    pub date: String,
    pub store: Option<String>,
    pub quantity: f64,
    pub unit: String,
    pub total_amount: i64,
    pub currency: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recurring {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub account_id: String,
    pub to_account_id: Option<String>,
    pub category_id: Option<String>,
    pub amount: i64,
    pub currency: String,
    pub rrule: String,
    pub dtstart_on: String,
    pub posted_until_on: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurringInput {
    pub kind: String,
    pub name: String,
    pub account_id: String,
    pub to_account_id: Option<String>,
    pub category_id: Option<String>,
    pub amount: i64,
    pub currency: String,
    pub rrule: String,
    pub dtstart_on: String,
}

/// The earliest unconfirmed occurrence of a recurring transaction.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DueRecurring {
    pub recurring_id: String,
    pub date: String,
    /// Further occurrences due after this one.
    pub more: usize,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CategoryTotal {
    pub category_id: Option<String>,
    pub kind: String,
    /// Base currency, minor units.
    pub total: i64,
    pub budget: Option<i64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthReport {
    pub month: String,
    pub income: i64,
    pub expense: i64,
    pub net: i64,
    pub by_category: Vec<CategoryTotal>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FinanceOverview {
    pub base_currency: String,
    pub accounts: Vec<Account>,
    pub categories: Vec<Category>,
    pub report: MonthReport,
    pub transactions: Vec<Transaction>,
    pub recurring: Vec<Recurring>,
    pub due: Vec<DueRecurring>,
    /// Date of the newest cached BNR rates.
    pub rates_on: Option<String>,
}

const ACCOUNT_KINDS: [&str; 5] = ["cash", "bank", "card", "savings", "other"];

// ---------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------

/// Everything the Finance view needs for `month` ('YYYY-MM').
#[tauri::command]
pub async fn finance_overview(
    db: State<'_, Db>,
    month: String,
    today: String,
) -> Result<FinanceOverview> {
    let mut conn = db.conn();
    seed_categories(&mut conn)?;
    overview(&conn, &month, parse_date(&today)?)
}

#[tauri::command]
pub async fn account_save(
    db: State<'_, Db>,
    id: Option<String>,
    input: AccountInput,
) -> Result<String> {
    save_account(&db.conn(), id.as_deref(), input)
}

/// Deletes an unused account; one with transactions is archived instead.
#[tauri::command]
pub async fn account_delete(db: State<'_, Db>, id: String) -> Result<()> {
    let conn = db.conn();
    let used: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM finance_transaction
                        WHERE (account_id = ?1 OR to_account_id = ?1) AND deleted_at IS NULL)",
        [&id],
        |r| r.get(0),
    )?;
    let col = if used { "archived_at" } else { "deleted_at" };
    conn.execute(
        &format!("UPDATE finance_account SET {col} = ?2, updated_at = ?2 WHERE id = ?1"),
        params![id, now_ms()],
    )?;
    Ok(())
}

#[tauri::command]
pub async fn category_save(
    db: State<'_, Db>,
    id: Option<String>,
    input: CategoryInput,
) -> Result<String> {
    save_category(&db.conn(), id.as_deref(), input)
}

#[tauri::command]
pub async fn category_delete(db: State<'_, Db>, id: String) -> Result<()> {
    db.conn().execute(
        "UPDATE finance_category SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1",
        params![id, now_ms()],
    )?;
    Ok(())
}

/// Creates or updates a transaction, fetching BNR rates first if a currency needs them.
#[tauri::command]
pub async fn tx_save(
    db: State<'_, Db>,
    id: Option<String>,
    input: TxInput,
    today: String,
) -> Result<String> {
    prefetch_rates(&db, &input, parse_date(&today)?).await;
    save_tx(&db.conn(), id.as_deref(), input)
}

#[tauri::command]
pub async fn purchase_suggestions_get(db: State<'_, Db>) -> Result<PurchaseSuggestions> {
    purchase_suggestions(&db.conn())
}

#[tauri::command]
pub async fn price_history_get(
    db: State<'_, Db>,
    food_id: Option<String>,
    product_name: Option<String>,
) -> Result<Vec<PricePoint>> {
    price_history(&db.conn(), food_id.as_deref(), product_name.as_deref())
}

#[tauri::command]
pub async fn tx_delete(db: State<'_, Db>, id: String) -> Result<()> {
    db.conn().execute(
        "UPDATE finance_transaction SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1",
        params![id, now_ms()],
    )?;
    Ok(())
}

/// Sets the monthly budget of a category from `month` on (0 = no budget).
#[tauri::command]
pub async fn budget_set(
    db: State<'_, Db>,
    category_id: String,
    month: String,
    amount: i64,
) -> Result<()> {
    set_budget(&db.conn(), &category_id, &month, amount)
}

#[tauri::command]
pub async fn recurring_save(
    db: State<'_, Db>,
    id: Option<String>,
    input: RecurringInput,
    today: String,
) -> Result<String> {
    save_recurring(&db.conn(), id.as_deref(), input, parse_date(&today)?)
}

#[tauri::command]
pub async fn recurring_delete(db: State<'_, Db>, id: String) -> Result<()> {
    db.conn().execute(
        "UPDATE finance_recurring SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1",
        params![id, now_ms()],
    )?;
    Ok(())
}

/// Confirms the occurrence on `date` as a real transaction (amount may be edited).
#[tauri::command]
pub async fn recurring_post(
    db: State<'_, Db>,
    id: String,
    date: String,
    amount: i64,
    today: String,
) -> Result<()> {
    let input = recurring_tx_input(&db.conn(), &id, &date, amount)?;
    prefetch_rates(&db, &input, parse_date(&today)?).await;
    let conn = db.conn();
    save_tx(&conn, None, input)?;
    mark_posted(&conn, &id, &date)
}

#[tauri::command]
pub async fn recurring_skip(db: State<'_, Db>, id: String, date: String) -> Result<()> {
    mark_posted(&db.conn(), &id, &date)
}

/// Refreshes the BNR rates if the cache wasn't updated in the last 6 hours. Returns the newest rate date.
#[tauri::command]
pub async fn fx_refresh(db: State<'_, Db>) -> Result<Option<String>> {
    let last: Option<i64> =
        db.conn()
            .query_row("SELECT MAX(fetched_at) FROM exchange_rate", [], |r| {
                r.get(0)
            })?;
    if last.is_none_or(|t| now_ms() - t > 6 * 3_600_000) {
        let rows = fetch_bnr(None).await?;
        store_rates(&db.conn(), &rows)?;
    }
    Ok(db
        .conn()
        .query_row("SELECT MAX(rate_on) FROM exchange_rate", [], |r| r.get(0))?)
}

// ---------------------------------------------------------------------------------------------
// Setup & lookups
// ---------------------------------------------------------------------------------------------

const DEFAULT_CATEGORIES: [(&str, &str, &str); 12] = [
    ("expense", "Groceries", "emerald"),
    ("expense", "Eating out", "orange"),
    ("expense", "Transport", "sky"),
    ("expense", "Housing", "violet"),
    ("expense", "Utilities", "teal"),
    ("expense", "Health", "rose"),
    ("expense", "Shopping", "amber"),
    ("expense", "Entertainment", "violet"),
    ("expense", "Subscriptions", "slate"),
    ("expense", "Other", "slate"),
    ("income", "Salary", "emerald"),
    ("income", "Other income", "sky"),
];

/// Inserts the starter categories once (deleting them later doesn't bring them back).
pub fn seed_categories(conn: &mut Connection) -> Result<()> {
    let seeded: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM app_setting WHERE key = 'finance.categories_seeded')",
        [],
        |r| r.get(0),
    )?;
    if seeded {
        return Ok(());
    }
    let now = now_ms();
    let tx = conn.transaction()?;
    for (i, (kind, name, color)) in DEFAULT_CATEGORIES.iter().enumerate() {
        tx.execute(
            "INSERT INTO finance_category (id, kind, name, color, sort_order, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
            params![new_id(), kind, name, color, (i + 1) as f64, now],
        )?;
    }
    tx.execute(
        "INSERT INTO app_setting (key, value, updated_at) VALUES ('finance.categories_seeded', 'true', ?1)",
        [now],
    )?;
    tx.commit()?;
    Ok(())
}

fn base_currency(conn: &Connection) -> Result<String> {
    Ok(conn
        .query_row(
            "SELECT base_currency FROM profile WHERE deleted_at IS NULL LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or_else(|| "RON".into()))
}

fn account_currency(conn: &Connection, id: &str) -> Result<String> {
    conn.query_row(
        "SELECT currency FROM finance_account WHERE id = ?1 AND deleted_at IS NULL",
        [id],
        |r| r.get(0),
    )
    .optional()?
    .ok_or_else(|| Error::Invalid("Unknown account".into()))
}

fn check_currency(c: &str) -> Result<String> {
    let c = c.trim().to_ascii_uppercase();
    if c.len() == 3 && c.chars().all(|ch| ch.is_ascii_alphabetic()) {
        Ok(c)
    } else {
        invalid("Currency must be a 3-letter code")
    }
}

fn month_bounds(month: &str) -> Result<(String, String)> {
    let first = NaiveDate::parse_from_str(&format!("{month}-01"), "%Y-%m-%d")
        .map_err(|_| Error::Invalid(format!("Invalid month: {month}")))?;
    let next = if first.month() == 12 {
        NaiveDate::from_ymd_opt(first.year() + 1, 1, 1)
    } else {
        NaiveDate::from_ymd_opt(first.year(), first.month() + 1, 1)
    }
    .expect("valid date");
    Ok((first.to_string(), next.to_string()))
}

// ---------------------------------------------------------------------------------------------
// Accounts, categories, budgets
// ---------------------------------------------------------------------------------------------

pub fn save_account(conn: &Connection, id: Option<&str>, i: AccountInput) -> Result<String> {
    let name = i.name.trim();
    if name.is_empty() {
        return invalid("Name is required");
    }
    if !ACCOUNT_KINDS.contains(&i.kind.as_str()) {
        return invalid("Invalid account type");
    }
    let currency = check_currency(&i.currency)?;
    let now = now_ms();
    match id {
        Some(id) => {
            let used: bool = conn.query_row(
                "SELECT EXISTS (SELECT 1 FROM finance_transaction
                                WHERE (account_id = ?1 OR to_account_id = ?1) AND deleted_at IS NULL)",
                [id],
                |r| r.get(0),
            )?;
            if used && account_currency(conn, id)? != currency {
                return invalid("An account with transactions can't change currency");
            }
            conn.execute(
                "UPDATE finance_account SET name = ?2, kind = ?3, currency = ?4, opening_balance = ?5,
                        archived_at = NULL, updated_at = ?6
                 WHERE id = ?1 AND deleted_at IS NULL",
                params![id, name, i.kind, currency, i.opening_balance, now],
            )?;
            Ok(id.to_string())
        }
        None => {
            let id = new_id();
            let order: f64 = conn.query_row(
                "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM finance_account WHERE deleted_at IS NULL",
                [],
                |r| r.get(0),
            )?;
            conn.execute(
                "INSERT INTO finance_account (id, name, kind, currency, opening_balance, sort_order, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
                params![id, name, i.kind, currency, i.opening_balance, order, now],
            )?;
            Ok(id)
        }
    }
}

pub fn save_category(conn: &Connection, id: Option<&str>, i: CategoryInput) -> Result<String> {
    let name = i.name.trim();
    if name.is_empty() {
        return invalid("Name is required");
    }
    if !matches!(i.kind.as_str(), "income" | "expense") {
        return invalid("Category must be income or expense");
    }
    let now = now_ms();
    match id {
        Some(id) => {
            conn.execute(
                "UPDATE finance_category SET name = ?2, color = ?3, updated_at = ?4 WHERE id = ?1 AND deleted_at IS NULL",
                params![id, name, i.color, now],
            )?;
            Ok(id.to_string())
        }
        None => {
            let id = new_id();
            let order: f64 = conn.query_row(
                "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM finance_category WHERE kind = ?1",
                [&i.kind],
                |r| r.get(0),
            )?;
            conn.execute(
                "INSERT INTO finance_category (id, kind, name, color, sort_order, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
                params![id, i.kind, name, i.color, order, now],
            )?;
            Ok(id)
        }
    }
}

pub fn set_budget(conn: &Connection, category_id: &str, month: &str, amount: i64) -> Result<()> {
    month_bounds(month)?;
    if amount < 0 {
        return invalid("Budget can't be negative");
    }
    let now = now_ms();
    conn.execute(
        "INSERT INTO finance_budget (id, category_id, from_month, amount, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5)
         ON CONFLICT (category_id, from_month) DO UPDATE SET amount = excluded.amount, updated_at = excluded.updated_at",
        params![new_id(), category_id, month, amount, now],
    )?;
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Transactions & currency conversion
// ---------------------------------------------------------------------------------------------

/// RON per 1 unit of `currency` on (or before) `date`, from the cached BNR rates.
fn ron_rate(conn: &Connection, currency: &str, date: &str) -> Result<Option<f64>> {
    if currency == "RON" {
        return Ok(Some(1.0));
    }
    let row: Option<(String, i64)> = conn
        .query_row(
            "SELECT rate, multiplier FROM exchange_rate WHERE currency = ?1 AND rate_on <= ?2
             ORDER BY rate_on DESC LIMIT 1",
            params![currency, date],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    Ok(row.and_then(|(rate, mult)| rate.parse::<f64>().ok().map(|r| r / mult as f64)))
}

/// Units of `to` per 1 unit of `from` on `date`.
fn ratio(conn: &Connection, from: &str, to: &str, date: &str) -> Result<f64> {
    if from == to {
        return Ok(1.0);
    }
    let missing = |c: &str| {
        Error::Invalid(format!(
            "No exchange rate for {c} yet — connect to the internet or enter the rate"
        ))
    };
    let f = ron_rate(conn, from, date)?.ok_or_else(|| missing(from))?;
    let t = ron_rate(conn, to, date)?.ok_or_else(|| missing(to))?;
    Ok(f / t)
}

fn scale(amount: i64, ratio: f64) -> i64 {
    (amount as f64 * ratio).round() as i64
}

pub fn save_tx(conn: &Connection, id: Option<&str>, mut i: TxInput) -> Result<String> {
    if let Some(lines) = i.lines.as_ref().filter(|l| !l.is_empty()) {
        if i.kind != "expense" {
            return invalid("Only expenses can be itemised");
        }
        for l in lines {
            if l.product_name.trim().is_empty()
                || !l.quantity.is_finite()
                || l.quantity <= 0.0
                || l.total_amount < 0
            {
                return invalid("Each item needs a name, an amount above 0 and a price");
            }
            if !matches!(l.unit.as_str(), "g" | "ml" | "pcs") {
                return invalid("Unit must be g, ml or pcs");
            }
        }
        i.amount = lines.iter().map(|l| l.total_amount).sum();
    }
    if !matches!(i.kind.as_str(), "income" | "expense" | "transfer") {
        return invalid("Invalid transaction type");
    }
    if i.amount <= 0 {
        return invalid("Amount must be greater than 0");
    }
    let date = parse_date(&i.occurred_on)?.to_string();
    let currency = check_currency(&i.currency)?;
    let base = base_currency(conn)?;
    let account_cur = account_currency(conn, &i.account_id)?;

    let (to_account, category) = if i.kind == "transfer" {
        let to = i
            .to_account_id
            .clone()
            .ok_or_else(|| Error::Invalid("Choose the destination account".into()))?;
        if to == i.account_id {
            return invalid("Choose two different accounts");
        }
        (Some(to), None)
    } else {
        let cat = i
            .category_id
            .clone()
            .ok_or_else(|| Error::Invalid("Choose a category".into()))?;
        let kind: Option<String> = conn
            .query_row(
                "SELECT kind FROM finance_category WHERE id = ?1 AND deleted_at IS NULL",
                [&cat],
                |r| r.get(0),
            )
            .optional()?;
        if kind.as_deref() != Some(i.kind.as_str()) {
            return invalid("Category doesn't match the transaction type");
        }
        (None, Some(cat))
    };

    // currency → base: manual rate wins, else BNR.
    let (base_ratio, fx_source) = match i.manual_rate {
        _ if currency == base => (1.0, None),
        Some(r) if r.is_finite() && r > 0.0 => (r, Some("manual")),
        Some(_) => return invalid("Exchange rate must be greater than 0"),
        None => (ratio(conn, &currency, &base, &date)?, Some("bnr")),
    };
    let to_ratio = |target: &str| -> Result<f64> {
        if target == currency {
            Ok(1.0)
        } else if target == base {
            Ok(base_ratio)
        } else {
            ratio(conn, &currency, target, &date)
        }
    };
    let account_amount = scale(i.amount, to_ratio(&account_cur)?);
    let to_account_amount = match &to_account {
        Some(to) => Some(match i.to_account_amount {
            Some(v) if v > 0 => v,
            Some(_) => return invalid("Received amount must be greater than 0"),
            None => scale(i.amount, to_ratio(&account_currency(conn, to)?)?),
        }),
        None => None,
    };
    let base_amount = scale(i.amount, base_ratio).max(1);
    let fx_rate = fx_source.map(|_| format!("{base_ratio:.6}"));
    let note = i.note.as_deref().map(str::trim).filter(|n| !n.is_empty());
    let now = now_ms();

    let tx = conn.unchecked_transaction()?;
    let store_id = match i
        .store_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(name) => Some(store_for(&tx, name, now)?),
        None => None,
    };
    let id = match id {
        Some(id) => {
            let n = tx.execute(
                "UPDATE finance_transaction SET kind = ?2, account_id = ?3, to_account_id = ?4, category_id = ?5,
                        amount = ?6, currency = ?7, account_amount = ?8, to_account_amount = ?9, base_amount = ?10,
                        fx_rate = ?11, fx_source = ?12, occurred_on = ?13, note = ?14, store_id = ?15, updated_at = ?16
                 WHERE id = ?1 AND deleted_at IS NULL",
                params![id, i.kind, i.account_id, to_account, category, i.amount, currency, account_amount.max(1),
                        to_account_amount, base_amount, fx_rate, fx_source, date, note, store_id, now],
            )?;
            if n == 0 {
                return Err(Error::NotFound);
            }
            id.to_string()
        }
        None => {
            let id = new_id();
            tx.execute(
                "INSERT INTO finance_transaction (id, kind, account_id, to_account_id, category_id, recurring_id,
                        amount, currency, account_amount, to_account_amount, base_amount, fx_rate, fx_source,
                        occurred_on, note, store_id, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?17)",
                params![id, i.kind, i.account_id, to_account, category, i.recurring_id, i.amount, currency,
                        account_amount.max(1), to_account_amount, base_amount, fx_rate, fx_source, date, note,
                        store_id, now],
            )?;
            id
        }
    };
    if let Some(lines) = &i.lines {
        let lines = if i.kind == "expense" {
            lines.as_slice()
        } else {
            &[]
        };
        write_lines(&tx, &id, lines, now)?;
    }
    tx.commit()?;
    Ok(id)
}

fn store_for(tx: &rusqlite::Transaction, name: &str, now: i64) -> Result<String> {
    let existing: Option<String> = tx
        .query_row(
            "SELECT id FROM store WHERE name = ?1 COLLATE NOCASE AND deleted_at IS NULL",
            [name],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(id) = existing {
        return Ok(id);
    }
    let id = new_id();
    tx.execute(
        "INSERT INTO store (id, name, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)",
        params![id, name, now],
    )?;
    Ok(id)
}

/// Replaces the transaction's lines. Kept lines (same id) are updated; new lines can create pantry batches.
fn write_lines(
    tx: &rusqlite::Transaction,
    tx_id: &str,
    lines: &[LineInput],
    now: i64,
) -> Result<()> {
    let keep: HashSet<&str> = lines.iter().filter_map(|l| l.id.as_deref()).collect();
    let existing: Vec<String> = {
        let mut stmt = tx.prepare(
            "SELECT id FROM finance_transaction_line WHERE transaction_id = ?1 AND deleted_at IS NULL",
        )?;
        stmt.query_map([tx_id], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?
    };
    for old in existing.iter().filter(|e| !keep.contains(e.as_str())) {
        tx.execute(
            "UPDATE finance_transaction_line SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1",
            params![old, now],
        )?;
    }
    for l in lines {
        let name = l.product_name.trim();
        match l
            .id
            .as_deref()
            .filter(|id| existing.iter().any(|e| e == id))
        {
            Some(id) => {
                tx.execute(
                    "UPDATE finance_transaction_line SET product_name = ?2, food_id = ?3, quantity = ?4, unit = ?5,
                            total_amount = ?6, updated_at = ?7 WHERE id = ?1",
                    params![id, name, l.food_id, l.quantity, l.unit, l.total_amount, now],
                )?;
            }
            None => {
                let line_id = new_id();
                tx.execute(
                    "INSERT INTO finance_transaction_line (id, transaction_id, product_name, food_id, quantity, unit,
                            total_amount, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)",
                    params![line_id, tx_id, name, l.food_id, l.quantity, l.unit, l.total_amount, now],
                )?;
                if let Some(p) = &l.add_to_pantry {
                    let item_id = crate::storage::add_purchase_batch(
                        tx,
                        &p.section_id,
                        name,
                        l.food_id.as_deref(),
                        l.quantity,
                        &l.unit,
                        p.package_size,
                        p.expires_on.as_deref(),
                        &line_id,
                    )?;
                    tx.execute(
                        "UPDATE finance_transaction_line SET storage_item_id = ?2 WHERE id = ?1",
                        params![line_id, item_id],
                    )?;
                }
            }
        }
    }
    Ok(())
}

/// Recent stores and products, to pre-fill the receipt form.
pub fn purchase_suggestions(conn: &Connection) -> Result<PurchaseSuggestions> {
    let mut stmt = conn.prepare(
        "SELECT s.name FROM store s
         LEFT JOIN finance_transaction t ON t.store_id = s.id AND t.deleted_at IS NULL
         WHERE s.deleted_at IS NULL GROUP BY s.id ORDER BY MAX(t.occurred_on) DESC NULLS LAST LIMIT 30",
    )?;
    let stores = stmt
        .query_map([], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    // Latest line per product name.
    let mut stmt = conn.prepare(
        "SELECT l.product_name, l.food_id, l.unit, l.quantity, l.total_amount, t.currency
         FROM finance_transaction_line l JOIN finance_transaction t ON t.id = l.transaction_id
         WHERE l.deleted_at IS NULL AND t.deleted_at IS NULL
           AND l.created_at = (SELECT MAX(l2.created_at) FROM finance_transaction_line l2
                               WHERE l2.deleted_at IS NULL AND l2.product_name = l.product_name COLLATE NOCASE)
         GROUP BY l.product_name COLLATE NOCASE ORDER BY MAX(t.occurred_on) DESC LIMIT 200",
    )?;
    let products = stmt
        .query_map([], |r| {
            Ok(ProductSuggestion {
                name: r.get(0)?,
                food_id: r.get(1)?,
                unit: r.get(2)?,
                last_quantity: r.get(3)?,
                last_total: r.get(4)?,
                currency: r.get(5)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    Ok(PurchaseSuggestions { stores, products })
}

/// Purchases of a food (or a product name), newest first.
pub fn price_history(
    conn: &Connection,
    food_id: Option<&str>,
    product_name: Option<&str>,
) -> Result<Vec<PricePoint>> {
    let mut stmt = conn.prepare(
        "SELECT t.occurred_on, s.name, l.quantity, l.unit, l.total_amount, t.currency
         FROM finance_transaction_line l
         JOIN finance_transaction t ON t.id = l.transaction_id
         LEFT JOIN store s ON s.id = t.store_id
         WHERE l.deleted_at IS NULL AND t.deleted_at IS NULL
           AND ((?1 IS NOT NULL AND l.food_id = ?1) OR (?2 IS NOT NULL AND l.product_name = ?2 COLLATE NOCASE))
         ORDER BY t.occurred_on DESC, l.created_at DESC LIMIT 100",
    )?;
    let rows = stmt.query_map(params![food_id, product_name], |r| {
        Ok(PricePoint {
            date: r.get(0)?,
            store: r.get(1)?,
            quantity: r.get(2)?,
            unit: r.get(3)?,
            total_amount: r.get(4)?,
            currency: r.get(5)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

// ---------------------------------------------------------------------------------------------
// Recurring
// ---------------------------------------------------------------------------------------------

pub fn save_recurring(
    conn: &Connection,
    id: Option<&str>,
    i: RecurringInput,
    today: NaiveDate,
) -> Result<String> {
    let name = i.name.trim();
    if name.is_empty() {
        return invalid("Name is required");
    }
    if !matches!(i.kind.as_str(), "income" | "expense" | "transfer") {
        return invalid("Invalid type");
    }
    if i.amount <= 0 {
        return invalid("Amount must be greater than 0");
    }
    if i.kind == "transfer" && i.to_account_id.is_none()
        || i.kind != "transfer" && i.category_id.is_none()
    {
        return invalid("Choose a category (or destination account for transfers)");
    }
    account_currency(conn, &i.account_id)?;
    let currency = check_currency(&i.currency)?;
    let rrule = i
        .rrule
        .trim()
        .trim_start_matches("RRULE:")
        .to_ascii_uppercase();
    let dtstart = parse_date(&i.dtstart_on)?;
    expand(&rrule, dtstart, dtstart, dtstart)?; // validate
    let (to_account, category) = if i.kind == "transfer" {
        (i.to_account_id, None)
    } else {
        (None, i.category_id)
    };
    let now = now_ms();
    match id {
        Some(id) => {
            conn.execute(
                "UPDATE finance_recurring SET kind = ?2, name = ?3, account_id = ?4, to_account_id = ?5,
                        category_id = ?6, amount = ?7, currency = ?8, rrule = ?9, dtstart_on = ?10, updated_at = ?11
                 WHERE id = ?1 AND deleted_at IS NULL",
                params![id, i.kind, name, i.account_id, to_account, category, i.amount, currency, rrule,
                        dtstart.to_string(), now],
            )?;
            Ok(id.to_string())
        }
        None => {
            // Starting in the past: assume earlier occurrences were already handled.
            let posted_until = (dtstart < today).then(|| {
                today
                    .checked_sub_days(Days::new(1))
                    .unwrap_or(today)
                    .to_string()
            });
            let id = new_id();
            conn.execute(
                "INSERT INTO finance_recurring (id, kind, name, account_id, to_account_id, category_id, amount, currency,
                        rrule, dtstart_on, posted_until_on, auto_post, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 0, ?12, ?12)",
                params![id, i.kind, name, i.account_id, to_account, category, i.amount, currency, rrule,
                        dtstart.to_string(), posted_until, now],
            )?;
            Ok(id)
        }
    }
}

fn recurring_from_row(r: &Row) -> rusqlite::Result<Recurring> {
    Ok(Recurring {
        id: r.get(0)?,
        kind: r.get(1)?,
        name: r.get(2)?,
        account_id: r.get(3)?,
        to_account_id: r.get(4)?,
        category_id: r.get(5)?,
        amount: r.get(6)?,
        currency: r.get(7)?,
        rrule: r.get(8)?,
        dtstart_on: r.get(9)?,
        posted_until_on: r.get(10)?,
    })
}

const RECURRING_COLS: &str = "id, kind, name, account_id, to_account_id, category_id, amount, currency, rrule, dtstart_on, posted_until_on";

fn list_recurring(conn: &Connection) -> Result<Vec<Recurring>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {RECURRING_COLS} FROM finance_recurring WHERE deleted_at IS NULL AND archived_at IS NULL
         ORDER BY name COLLATE NOCASE"
    ))?;
    Ok(stmt
        .query_map([], recurring_from_row)?
        .collect::<rusqlite::Result<_>>()?)
}

/// Earliest unconfirmed occurrence (≤ today) per recurring transaction.
pub fn due_recurring(conn: &Connection, today: NaiveDate) -> Result<Vec<DueRecurring>> {
    let mut out = Vec::new();
    for r in list_recurring(conn)? {
        let dtstart = parse_date(&r.dtstart_on)?;
        let from = match &r.posted_until_on {
            Some(p) => parse_date(p)?
                .checked_add_days(Days::new(1))
                .unwrap_or(today),
            None => dtstart,
        };
        if from > today {
            continue;
        }
        let dates = expand(&r.rrule, dtstart, from, today)?;
        if let Some(first) = dates.first() {
            out.push(DueRecurring {
                recurring_id: r.id,
                date: first.to_string(),
                more: dates.len() - 1,
            });
        }
    }
    out.sort_by(|a, b| a.date.cmp(&b.date));
    Ok(out)
}

fn recurring_tx_input(conn: &Connection, id: &str, date: &str, amount: i64) -> Result<TxInput> {
    let r = conn
        .query_row(
            &format!("SELECT {RECURRING_COLS} FROM finance_recurring WHERE id = ?1 AND deleted_at IS NULL"),
            [id],
            recurring_from_row,
        )
        .optional()?
        .ok_or(Error::NotFound)?;
    Ok(TxInput {
        kind: r.kind,
        account_id: r.account_id,
        to_account_id: r.to_account_id,
        category_id: r.category_id,
        amount,
        currency: r.currency,
        occurred_on: date.to_string(),
        note: Some(r.name),
        manual_rate: None,
        to_account_amount: None,
        recurring_id: Some(r.id),
        store_name: None,
        lines: None,
    })
}

fn mark_posted(conn: &Connection, id: &str, date: &str) -> Result<()> {
    parse_date(date)?;
    conn.execute(
        "UPDATE finance_recurring SET posted_until_on = MAX(COALESCE(posted_until_on, ''), ?2), updated_at = ?3
         WHERE id = ?1",
        params![id, date, now_ms()],
    )?;
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Overview / report
// ---------------------------------------------------------------------------------------------

pub fn overview(conn: &Connection, month: &str, today: NaiveDate) -> Result<FinanceOverview> {
    let (start, end) = month_bounds(month)?;

    let mut stmt = conn.prepare(
        "SELECT a.id, a.name, a.kind, a.currency, a.opening_balance, a.archived_at IS NOT NULL,
                a.opening_balance + COALESCE((
                  SELECT SUM(CASE
                    WHEN t.kind = 'income' AND t.account_id = a.id THEN t.account_amount
                    WHEN t.kind IN ('expense', 'transfer') AND t.account_id = a.id THEN -t.account_amount
                    WHEN t.kind = 'transfer' AND t.to_account_id = a.id THEN t.to_account_amount
                    ELSE 0 END)
                  FROM finance_transaction t
                  WHERE t.deleted_at IS NULL AND (t.account_id = a.id OR t.to_account_id = a.id)), 0)
         FROM finance_account a WHERE a.deleted_at IS NULL
         ORDER BY a.archived_at IS NOT NULL, a.sort_order",
    )?;
    let accounts = stmt
        .query_map([], |r| {
            Ok(Account {
                id: r.get(0)?,
                name: r.get(1)?,
                kind: r.get(2)?,
                currency: r.get(3)?,
                opening_balance: r.get(4)?,
                archived: r.get(5)?,
                balance: r.get(6)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;

    let mut stmt = conn.prepare(
        "SELECT id, kind, name, color FROM finance_category WHERE deleted_at IS NULL ORDER BY kind DESC, sort_order",
    )?;
    let categories: Vec<Category> = stmt
        .query_map([], |r| {
            Ok(Category {
                id: r.get(0)?,
                kind: r.get(1)?,
                name: r.get(2)?,
                color: r.get(3)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;

    let mut stmt = conn.prepare(
        "SELECT t.id, t.kind, t.account_id, t.to_account_id, t.category_id, t.amount, t.currency, t.account_amount,
                t.to_account_amount, t.base_amount, t.fx_rate, t.fx_source, t.occurred_on, t.note, t.recurring_id, s.name
         FROM finance_transaction t LEFT JOIN store s ON s.id = t.store_id
         WHERE t.deleted_at IS NULL AND t.occurred_on >= ?1 AND t.occurred_on < ?2
         ORDER BY t.occurred_on DESC, t.created_at DESC",
    )?;
    let transactions: Vec<Transaction> = stmt
        .query_map(params![start, end], |r| {
            Ok(Transaction {
                id: r.get(0)?,
                kind: r.get(1)?,
                account_id: r.get(2)?,
                to_account_id: r.get(3)?,
                category_id: r.get(4)?,
                amount: r.get(5)?,
                currency: r.get(6)?,
                account_amount: r.get(7)?,
                to_account_amount: r.get(8)?,
                base_amount: r.get(9)?,
                fx_rate: r.get(10)?,
                fx_source: r.get(11)?,
                occurred_on: r.get(12)?,
                note: r.get(13)?,
                recurring_id: r.get(14)?,
                store_name: r.get(15)?,
                lines: vec![],
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    let mut lines_stmt = conn.prepare(
        "SELECT id, product_name, food_id, storage_item_id, quantity, unit, total_amount
         FROM finance_transaction_line WHERE transaction_id = ?1 AND deleted_at IS NULL ORDER BY created_at",
    )?;
    let mut transactions = transactions;
    for t in transactions.iter_mut().filter(|t| t.kind == "expense") {
        t.lines = lines_stmt
            .query_map([&t.id], |r| {
                Ok(Line {
                    id: r.get(0)?,
                    product_name: r.get(1)?,
                    food_id: r.get(2)?,
                    storage_item_id: r.get(3)?,
                    quantity: r.get(4)?,
                    unit: r.get(5)?,
                    total_amount: r.get(6)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
    }

    let report = month_report(conn, month, &categories, &transactions)?;
    Ok(FinanceOverview {
        base_currency: base_currency(conn)?,
        accounts,
        categories,
        report,
        transactions,
        recurring: list_recurring(conn)?,
        due: due_recurring(conn, today)?,
        rates_on: conn.query_row("SELECT MAX(rate_on) FROM exchange_rate", [], |r| r.get(0))?,
    })
}

fn month_report(
    conn: &Connection,
    month: &str,
    categories: &[Category],
    txs: &[Transaction],
) -> Result<MonthReport> {
    let mut by: Vec<CategoryTotal> = Vec::new();
    let (mut income, mut expense) = (0, 0);
    for t in txs.iter().filter(|t| t.kind != "transfer") {
        if t.kind == "income" {
            income += t.base_amount;
        } else {
            expense += t.base_amount;
        }
        match by
            .iter_mut()
            .find(|c| c.category_id == t.category_id && c.kind == t.kind)
        {
            Some(c) => c.total += t.base_amount,
            None => by.push(CategoryTotal {
                category_id: t.category_id.clone(),
                kind: t.kind.clone(),
                total: t.base_amount,
                budget: None,
            }),
        }
    }
    // Budgets: the latest row at or before `month`, for every expense category (even unspent ones).
    let mut budget_stmt = conn.prepare(
        "SELECT amount FROM finance_budget WHERE category_id = ?1 AND from_month <= ?2 AND deleted_at IS NULL
         ORDER BY from_month DESC LIMIT 1",
    )?;
    let seen: HashSet<Option<String>> = by.iter().map(|c| c.category_id.clone()).collect();
    for c in categories.iter().filter(|c| c.kind == "expense") {
        if !seen.contains(&Some(c.id.clone())) {
            by.push(CategoryTotal {
                category_id: Some(c.id.clone()),
                kind: "expense".into(),
                total: 0,
                budget: None,
            });
        }
    }
    for c in by.iter_mut().filter(|c| c.kind == "expense") {
        if let Some(id) = &c.category_id {
            let b: Option<i64> = budget_stmt
                .query_row(params![id, month], |r| r.get(0))
                .optional()?;
            c.budget = b.filter(|v| *v > 0);
        }
    }
    by.retain(|c| c.total > 0 || c.budget.is_some());
    by.sort_by_key(|c| std::cmp::Reverse(c.total));
    Ok(MonthReport {
        month: month.to_string(),
        income,
        expense,
        net: income - expense,
        by_category: by,
    })
}

// ---------------------------------------------------------------------------------------------
// BNR rates
// ---------------------------------------------------------------------------------------------

type RateRow = (String, String, String, i64); // (date, currency, rate, multiplier)

/// Fetches BNR reference rates: the last 10 banking days (`year` = None) or a whole year's history.
async fn fetch_bnr(year: Option<i32>) -> Result<Vec<RateRow>> {
    let url = match year {
        Some(y) => format!("https://curs.bnr.ro/files/xml/years/nbrfxrates{y}.xml"),
        None => "https://curs.bnr.ro/nbrfxrates10days.xml".to_string(),
    };
    let net = |e: reqwest::Error| Error::Network(e.to_string());
    let body = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(net)?
        .get(url)
        .send()
        .await
        .map_err(net)?
        .error_for_status()
        .map_err(net)?
        .text()
        .await
        .map_err(net)?;
    parse_bnr(&body)
}

pub fn parse_bnr(xml: &str) -> Result<Vec<RateRow>> {
    let doc = roxmltree::Document::parse(xml)
        .map_err(|e| Error::Network(format!("Bad BNR response: {e}")))?;
    let mut rows = Vec::new();
    for cube in doc.descendants().filter(|n| n.has_tag_name("Cube")) {
        let Some(date) = cube.attribute("date") else {
            continue;
        };
        for rate in cube.children().filter(|n| n.has_tag_name("Rate")) {
            let (Some(cur), Some(value)) = (rate.attribute("currency"), rate.text()) else {
                continue;
            };
            let mult = rate
                .attribute("multiplier")
                .and_then(|m| m.parse().ok())
                .unwrap_or(1);
            rows.push((
                date.to_string(),
                cur.to_string(),
                value.trim().to_string(),
                mult,
            ));
        }
    }
    Ok(rows)
}

fn store_rates(conn: &Connection, rows: &[RateRow]) -> Result<()> {
    let tx = conn.unchecked_transaction()?;
    let now = now_ms();
    for (date, cur, rate, mult) in rows {
        tx.execute(
            "INSERT OR REPLACE INTO exchange_rate (rate_on, currency, rate, multiplier, fetched_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![date, cur, rate, mult, now],
        )?;
    }
    tx.commit()?;
    Ok(())
}

/// Before saving: if a currency involved has no BNR rate near the date, try to download it.
/// Network failures are ignored here — `save_tx` then reports the missing rate.
async fn prefetch_rates(db: &Db, i: &TxInput, today: NaiveDate) {
    let Ok(date) = parse_date(&i.occurred_on) else {
        return;
    };
    let need = {
        let conn = db.conn();
        let mut currencies = vec![
            i.currency.to_ascii_uppercase(),
            base_currency(&conn).unwrap_or_default(),
        ];
        currencies.extend(account_currency(&conn, &i.account_id).ok());
        if let Some(to) = &i.to_account_id {
            currencies.extend(account_currency(&conn, to).ok());
        }
        let week_before = date
            .checked_sub_days(Days::new(7))
            .unwrap_or(date)
            .to_string();
        currencies.iter().filter(|c| c.as_str() != "RON" && !c.is_empty()).any(|c| {
            conn.query_row(
                "SELECT NOT EXISTS (SELECT 1 FROM exchange_rate WHERE currency = ?1 AND rate_on BETWEEN ?2 AND ?3)",
                params![c, week_before, date.to_string()],
                |r| r.get::<_, bool>(0),
            )
            .unwrap_or(true)
        })
    };
    if !need {
        return;
    }
    // Recent dates are in the latest file; older ones need that year's history file.
    let recent = (today - date).num_days() <= 7;
    let fetched = fetch_bnr(if recent { None } else { Some(date.year()) }).await;
    if let Ok(rows) = fetched {
        let _ = store_rates(&db.conn(), &rows);
    }
}

// ---------------------------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<DataSet xmlns="http://www.bnr.ro/xsd">
  <Header><Publisher>National Bank of Romania</Publisher><PublishingDate>2026-11-30</PublishingDate></Header>
  <Body><Subject>Reference rates</Subject><OrigCurrency>RON</OrigCurrency>
    <Cube date="2026-11-30">
      <Rate currency="EUR">4.9700</Rate>
      <Rate currency="USD">4.5000</Rate>
      <Rate currency="HUF" multiplier="100">1.3000</Rate>
    </Cube>
  </Body>
</DataSet>"#;

    fn d(s: &str) -> NaiveDate {
        parse_date(s).unwrap()
    }

    fn setup() -> (Db, String, String, String) {
        let db = Db::open_in_memory().unwrap();
        {
            let mut conn = db.conn();
            seed_categories(&mut conn).unwrap();
            store_rates(&conn, &parse_bnr(SAMPLE).unwrap()).unwrap();
        }
        let (ron, usd, groceries) = {
            let conn = db.conn();
            let ron = save_account(
                &conn,
                None,
                AccountInput {
                    name: "Card".into(),
                    kind: "card".into(),
                    currency: "RON".into(),
                    opening_balance: 100_000,
                },
            )
            .unwrap();
            let usd = save_account(
                &conn,
                None,
                AccountInput {
                    name: "USD".into(),
                    kind: "bank".into(),
                    currency: "usd".into(),
                    opening_balance: 0,
                },
            )
            .unwrap();
            let groceries: String = conn
                .query_row(
                    "SELECT id FROM finance_category WHERE name = 'Groceries'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            (ron, usd, groceries)
        };
        (db, ron, usd, groceries)
    }

    fn expense(account: &str, cat: &str, amount: i64, currency: &str) -> TxInput {
        TxInput {
            kind: "expense".into(),
            account_id: account.into(),
            to_account_id: None,
            category_id: Some(cat.into()),
            amount,
            currency: currency.into(),
            occurred_on: "2026-12-01".into(),
            note: None,
            manual_rate: None,
            to_account_amount: None,
            recurring_id: None,
            store_name: None,
            lines: None,
        }
    }

    #[test]
    fn parses_bnr_and_seeds_categories_once() {
        let rows = parse_bnr(SAMPLE).unwrap();
        assert_eq!(rows.len(), 3);
        assert_eq!(
            rows[2],
            ("2026-11-30".into(), "HUF".into(), "1.3000".into(), 100)
        );

        let db = Db::open_in_memory().unwrap();
        let mut conn = db.conn();
        seed_categories(&mut conn).unwrap();
        conn.execute("DELETE FROM finance_category", []).unwrap();
        seed_categories(&mut conn).unwrap();
        let n: i64 = conn
            .query_row("SELECT count(*) FROM finance_category", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0);
    }

    /// Hits the real BNR servers: `cargo test -- --ignored live_bnr`.
    #[test]
    #[ignore = "network"]
    fn live_bnr_download() {
        let latest = tauri::async_runtime::block_on(fetch_bnr(None)).unwrap();
        assert!(latest.iter().any(|r| r.1 == "EUR"));
        let year = tauri::async_runtime::block_on(fetch_bnr(Some(2025))).unwrap();
        assert!(year.len() > 1000);
    }

    #[test]
    fn parses_real_bnr_feed() {
        // Saved copy of https://curs.bnr.ro/nbrfxrates10days.xml
        let rows = parse_bnr(include_str!("../tests/fixtures/bnr-10days.xml")).unwrap();
        let days: HashSet<&str> = rows.iter().map(|r| r.0.as_str()).collect();
        assert_eq!(days.len(), 10);
        assert!(
            rows.iter()
                .any(|r| r.1 == "EUR" && r.2.parse::<f64>().is_ok())
        );
        assert!(rows.iter().any(|r| r.1 == "HUF" && r.3 == 100));
    }

    #[test]
    fn converts_foreign_currencies_with_bnr_or_manual_rate() {
        let (db, ron, usd, groceries) = setup();
        let conn = db.conn();
        let get = |id: &str| -> (i64, i64, Option<String>, Option<String>) {
            conn.query_row(
                "SELECT account_amount, base_amount, fx_rate, fx_source FROM finance_transaction WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap()
        };

        // 20.00 EUR from a RON card (base RON): 99.40 RON.
        let a = save_tx(&conn, None, expense(&ron, &groceries, 2000, "EUR")).unwrap();
        assert_eq!(
            get(&a),
            (9940, 9940, Some("4.970000".into()), Some("bnr".into()))
        );

        // 20.00 EUR from a USD account: 22.09 USD, 99.40 RON.
        let b = save_tx(&conn, None, expense(&usd, &groceries, 2000, "EUR")).unwrap();
        assert_eq!(get(&b).0, 2209);

        // 1000 HUF (BNR quotes per 100) = 13.00 RON.
        let c = save_tx(&conn, None, expense(&ron, &groceries, 100_000, "HUF")).unwrap();
        assert_eq!(get(&c).1, 1300);

        // Manual rate overrides BNR.
        let mut m = expense(&ron, &groceries, 2000, "EUR");
        m.manual_rate = Some(5.0);
        let m = save_tx(&conn, None, m).unwrap();
        assert_eq!(
            get(&m),
            (10000, 10000, Some("5.000000".into()), Some("manual".into()))
        );

        // No rate cached for GBP.
        assert!(matches!(
            save_tx(&conn, None, expense(&ron, &groceries, 100, "GBP")),
            Err(Error::Invalid(_))
        ));
    }

    #[test]
    fn balances_transfers_report_and_budgets() {
        let (db, ron, usd, groceries) = setup();
        let conn = db.conn();
        let salary: String = conn
            .query_row(
                "SELECT id FROM finance_category WHERE name = 'Salary'",
                [],
                |r| r.get(0),
            )
            .unwrap();

        let mut income = expense(&ron, &salary, 500_000, "RON");
        income.kind = "income".into();
        save_tx(&conn, None, income).unwrap();
        save_tx(&conn, None, expense(&ron, &groceries, 30_000, "RON")).unwrap();
        let transfer = TxInput {
            kind: "transfer".into(),
            to_account_id: Some(usd.clone()),
            category_id: None,
            ..expense(&ron, &groceries, 45_000, "RON")
        };
        save_tx(&conn, None, transfer).unwrap();
        set_budget(&conn, &groceries, "2026-11", 40_000).unwrap();

        let ov = overview(&conn, "2026-12", d("2026-12-01")).unwrap();
        let bal = |id: &str| ov.accounts.iter().find(|a| a.id == id).unwrap().balance;
        assert_eq!(bal(&ron), 100_000 + 500_000 - 30_000 - 45_000);
        assert_eq!(bal(&usd), 10_000); // 450 RON / 4.5 = 100 USD
        assert_eq!(
            (ov.report.income, ov.report.expense, ov.report.net),
            (500_000, 30_000, 470_000)
        );
        let g = ov
            .report
            .by_category
            .iter()
            .find(|c| c.category_id.as_deref() == Some(&groceries))
            .unwrap();
        assert_eq!((g.total, g.budget), (30_000, Some(40_000))); // November budget carries into December
    }

    #[test]
    fn itemised_receipt_sums_lines_fills_pantry_and_builds_price_history() {
        let (db, ron, _, groceries) = setup();
        let mut conn = db.conn();
        let pantry = crate::storage::save_section(
            &mut conn,
            None,
            crate::storage::SectionInput {
                parent_id: None,
                kind: "food".into(),
                name: "Pantry".into(),
                is_private: false,
            },
        )
        .unwrap();
        let line = |name: &str, qty: f64, total: i64, to_pantry: bool| LineInput {
            id: None,
            product_name: name.into(),
            food_id: None,
            quantity: qty,
            unit: "g".into(),
            total_amount: total,
            add_to_pantry: to_pantry.then(|| PantryTarget {
                section_id: pantry.clone(),
                expires_on: Some("2027-01-01".into()),
                package_size: Some(500.0),
            }),
        };

        let mut input = expense(&ron, &groceries, 1, "RON");
        input.store_name = Some("Lidl".into());
        input.lines = Some(vec![
            line("Pasta", 1000.0, 1200, true),
            line("Tomatoes", 500.0, 899, false),
        ]);
        let tx_id = save_tx(&conn, None, input.clone()).unwrap();

        let ov = overview(&conn, "2026-12", d("2026-12-01")).unwrap();
        let t = ov.transactions.iter().find(|t| t.id == tx_id).unwrap();
        assert_eq!(
            (t.amount, t.store_name.as_deref(), t.lines.len()),
            (2099, Some("Lidl"), 2)
        );
        let inv = crate::storage::inventory(&conn).unwrap();
        assert_eq!(inv.items.len(), 1);
        assert_eq!(
            (
                inv.items[0].name.as_str(),
                inv.items[0].quantity,
                inv.items[0].package_size
            ),
            ("Pasta", 1000.0, Some(500.0))
        );

        // Same store reused (case-insensitive) and price history per product.
        let mut again = input;
        again.store_name = Some("lidl".into());
        again.occurred_on = "2026-12-02".into();
        again.lines = Some(vec![line("pasta", 500.0, 650, false)]);
        save_tx(&conn, None, again).unwrap();
        let stores: i64 = conn
            .query_row("SELECT count(*) FROM store", [], |r| r.get(0))
            .unwrap();
        assert_eq!(stores, 1);
        let hist = price_history(&conn, None, Some("Pasta")).unwrap();
        assert_eq!(
            hist.iter().map(|p| p.total_amount).collect::<Vec<_>>(),
            vec![650, 1200]
        );
        let sug = purchase_suggestions(&conn).unwrap();
        assert_eq!(sug.stores, vec!["Lidl".to_string()]);
        assert!(
            sug.products
                .iter()
                .any(|p| p.name.eq_ignore_ascii_case("pasta") && p.last_total == 650)
        );

        // Editing without touching lines keeps them; income can't be itemised.
        let mut income = expense(&ron, &groceries, 100, "RON");
        income.kind = "income".into();
        income.lines = Some(vec![line("x", 1.0, 1, false)]);
        assert!(save_tx(&conn, None, income).is_err());
    }

    #[test]
    fn recurring_waits_for_confirmation_in_order() {
        let (db, ron, _, groceries) = setup();
        let conn = db.conn();
        let id = save_recurring(
            &conn,
            None,
            RecurringInput {
                kind: "expense".into(),
                name: "Netflix".into(),
                account_id: ron.clone(),
                to_account_id: None,
                category_id: Some(groceries.clone()),
                amount: 5_000,
                currency: "RON".into(),
                rrule: "FREQ=MONTHLY;BYMONTHDAY=5".into(),
                dtstart_on: "2026-12-05".into(),
            },
            d("2026-12-01"),
        )
        .unwrap();
        assert!(due_recurring(&conn, d("2026-12-04")).unwrap().is_empty());
        // Two months pass without opening the app.
        let due = due_recurring(&conn, d("2027-01-10")).unwrap();
        assert_eq!(
            due,
            vec![DueRecurring {
                recurring_id: id.clone(),
                date: "2026-12-05".into(),
                more: 1
            }]
        );

        let input = recurring_tx_input(&conn, &id, "2026-12-05", 5_500).unwrap();
        save_tx(&conn, None, input).unwrap();
        mark_posted(&conn, &id, "2026-12-05").unwrap();
        assert_eq!(
            due_recurring(&conn, d("2027-01-10")).unwrap()[0].date,
            "2027-01-05"
        );
        mark_posted(&conn, &id, "2027-01-05").unwrap(); // skip
        assert!(due_recurring(&conn, d("2027-01-10")).unwrap().is_empty());
    }
}
