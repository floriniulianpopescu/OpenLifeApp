# Database schema

The SQL is in [`src-tauri/migrations/0001_init.sql`](../src-tauri/migrations/0001_init.sql). This page explains the
design. The product requirements behind it are in [product-decisions.md](product-decisions.md).

## Engine & access

- **SQLite**, one file in the app's data directory, owned by **Rust**. The frontend never runs SQL. It calls typed
  Tauri commands (`src/lib/tauri.ts`).
- Planned crates: `rusqlite` (with `bundled`, so every Android device gets the same SQLite version) plus
  `rusqlite_migration`, which applies the files in `migrations/` in order.
- The **Kotlin phone-blocking service doesn't read the database.** Whenever the rules change, Rust pushes a small
  snapshot to it (managed apps, limits, pause times, focus state); the service keeps it in memory. The service
  reports usage and open attempts back to Rust, which writes them to the database.
- `PRAGMA foreign_keys = ON` and `journal_mode = WAL` are set on every connection.

## Conventions

| What | How | Why |
| --- | --- | --- |
| Primary keys | `TEXT` UUIDv7 | Can be created offline on any device without clashing; ordered by time |
| Timestamps | `INTEGER` Unix ms, UTC (`*_at`) | Cheap to compare, no timezone ambiguity |
| Calendar days | `TEXT 'YYYY-MM-DD'` (`*_on`) | "Which day does this count for" is a local-day question; stored once when written |
| Money | `INTEGER` minor units | No floating-point rounding errors |
| Exchange rates | `TEXT` decimal string | Exact; BNR publishes 4 decimals |
| Manual ordering | `sort_order REAL` | Moving an item only rewrites that one row (fractional index), which suits sync |
| Deletion | `deleted_at` soft delete | A future sync server can propagate deletions |
| Tables | `STRICT` | SQLite enforces the column types |

**Synced vs local.** Tables marked `[local]` in the SQL are caches or per-device data: usage stats, open attempts,
news articles, exchange rates, sent milestone notifications. They're left out of a future sync. Every other table
has `created_at` / `updated_at` / `deleted_at` and can sync as-is.

**Users.** There's one `profile` row. There's no `user_id` on each table, because the local database belongs to one
person by definition. A future server scopes data by account. Shared household data would need an `owner_id`
added to the shared tables, which is a small migration.

## Areas

```mermaid
erDiagram
  task ||--o{ task_occurrence : "recurring history"
  task ||--o{ task_reminder : ""
  task }o--o{ tag : "task_tag"
  task ||--o{ focus_session : "optional"

  food ||--o{ food_portion : ""
  food ||--o{ recipe_ingredient : "recipe / ingredient"
  food ||--o{ food_log : ""
  exercise_type ||--o{ exercise_session : ""

  habit ||--o{ relapse : ""
  habit ||--o{ why : "NULL habit = phone"
  managed_app ||--o{ pending_rule_change : "delayed weakening"
  content_item ||--o{ content_text : "en / ro"

  storage_section ||--o{ storage_section : "nested"
  storage_section ||--o{ storage_item : ""
  storage_item ||--o{ storage_movement : "stock history"
  food_log ||--o{ storage_movement : "meal deducts"
  food ||--o{ storage_item : ""

  finance_account ||--o{ finance_transaction : ""
  finance_category ||--o{ finance_transaction : ""
  finance_category ||--o{ finance_budget : ""
  store ||--o{ finance_transaction : ""
  finance_recurring ||--o{ finance_transaction : "posts"
  finance_transaction ||--o{ finance_transaction_line : "itemized"
  finance_transaction_line ||--o{ storage_movement : "purchase adds"

  news_feed ||--o{ news_article : ""
```

### Core

- `profile`: name, body data for the calorie formula, `kcal_goal_override`, the "add exercise kcal back" switch,
  locale (`en`/`ro`) and base currency.
- `weight_entry`: weight history. The latest entry feeds the calorie goal.
- `app_setting`: key → JSON for everything else (theme, greyscale mode, wallpaper interval, total phone limit, …).
- `home_card`: visibility and order of the Home cards.
- `section_privacy`: per-area privacy lock. Storage sections have their own `is_private` column.

### Tasks

- A single `task` table. `kind` is `one_off` (uses `due_on`, `due_time`, `completed_at`) or `recurring` (uses
  `rrule`, `dtstart_on`). CHECK constraints stop one kind from using the other kind's fields.
- **Occurrences are stored as rows** (`task_occurrence`) so there is history. Rust generates them up to today
  (`generated_until_on`) whenever the app opens or the day changes.
- `carry_over` is set from the RRULE when the task is saved:
  - **merge** (repeats daily or more often): when today's occurrence is generated, the old pending one becomes
    `missed`. Today's gets `overdue_since`, so it shows as one overdue item.
  - **separate** (repeats weekly or less often): old occurrences stay `pending`, and each shows as its own overdue
    item.
- Home "Remaining Daily Chores" = today's pending occurrences plus overdue ones, ordered by `task.sort_order`,
  first 3.
- `task_reminder.offset_minutes` is relative to the due time, so one row works for every occurrence.

### Nutrition & exercise

- `food` holds the personal library. Nutrients are stored **per `per_qty` base units**: 100 g, 100 ml or 1 pcs.
- A **recipe is a `food`** with `kind='recipe'`. Rust recomputes its nutrient columns from `recipe_ingredient` on
  every edit, so a recipe can be logged exactly like any food.
- `food_portion` holds named portions ("1 slice = 30 g").
- `food_log` **copies the nutrient values at the time of logging**, so later edits to a food never change past
  days.
- `exercise_session`: any row on a `done_on` day means "exercise done". `exercise_type.met` is there so kcal can be
  estimated later.
- Calorie budget for a day = goal (override, otherwise calculated from `profile` + latest `weight_entry`) −
  Σ `food_log.kcal`, plus Σ `exercise_session.kcal_burned` if `add_exercise_kcal` is on.

### Addictions

- `habit` + `relapse`: the current streak starts at the last relapse (or `tracking_since_at` if there's none).
  Best and average streaks come from the gaps between relapses.
- `habit_milestone_sent` stops the same milestone notification from being sent twice in one streak.
- `why`: text plus an optional photo. A `habit_id` of NULL means the WHY belongs to phone addiction.
- `managed_app`: one row per app with rules, holding the pause seconds (set per app), the daily limit, whether it's
  blocked in focus, and `is_browser` for browser lock-down.
- `pending_rule_change`: **every weakening change waits here** until `effective_at` and is applied after that.
  Strengthening changes apply at once.
- `focus_session`: optional `task_id`. `end_requested_at` handles the delay on ending a session early.
- `app_usage_daily` and `phone_usage_hourly` hold usage imported from Android. Android only keeps detailed usage
  for a few days, so the app stores its own copy.
  - The hourly table gives the daily total, unlocks/pickups and the time-of-day heatmap.
  - Total-limit checks use the live data, not these tables.
- `app_open_attempt` logs each time the pause screen was shown, whether you opened the app or gave up, and which WHY
  or proverb was on screen. This feeds statistics like "gave up 12 times this week".
- `wallpaper`: the rotation set. The interval is an `app_setting`.

### Content

- `content_item` + `content_text` (one row per language) hold **tips, proverbs, recommended apps and DNS
  providers**.
  - Built-in rows have fixed ids, so an app update can refresh them without touching user-added rows.
  - Kind-specific fields go in `meta` JSON (an app's package/URL, a DNS hostname).
  - No content has been written yet; it gets reviewed with the user first.
- `daily_quote` pins the proverb of the day, so Home and the morning notification show the same one.

### News

- `news_feed` (synced: your subscriptions), plus `news_feed_fetch` and `news_article` (local: fetch state and the
  offline cache, pruned after a few days).

### Storage: inventory

- `storage_section` is a tree (`parent_id`) with `kind` = `food` | `general`. A child section must have the same
  kind as its parent; Rust checks this on save.
- `storage_item.quantity` is the **current stock**. Every change is recorded in `storage_movement` with its reason:
  - `purchase`: linked to a `finance_transaction_line`
  - `eaten`: linked to a `food_log` (the optional "deduct from pantry")
  - `used` / `expired` / `adjust`

### Storage: finance

- `finance_transaction` stores **three amounts**:
  - `amount` + `currency`: what you paid
  - `account_amount`: what left the account, in the account's currency
  - `base_amount`: converted to the base currency, used by every report

  `fx_rate` and `fx_source` record whether the rate came from BNR or was typed in.
- **Transfers** are a single row (`account_id` → `to_account_id`) with no category, so they never count as income or
  spending.
- Account balance = `opening_balance` + income − expenses ± transfers, all in the account's currency.
- `finance_recurring` holds the RRULE templates (rent, subscriptions, salary). Due instances are posted as normal
  transactions with `recurring_id` set, or offered for confirmation if `auto_post = 0`.
- `finance_budget` is valid from its `from_month` until a later row replaces it. Changing a budget therefore keeps
  past months' reports correct.
- `finance_transaction_line` holds the optional itemized purchase lines, each linked to `food` and `storage_item`.
  Together with `store` this gives **price history per product per store**, the groundwork for price comparison.
- `exchange_rate` caches BNR rates (RON-based, including BNR's ×100 multiplier for some currencies). If the base
  currency isn't RON, rates are converted through RON.

## Open points

1. **Generic products for price comparison.** Price history is only keyed by `food_id`. Non-food products (soap,
   batteries) have no product identity yet, just `product_name`. A `product` table can be added when price
   comparison is designed.
2. **"Pauses off for a day."** Not modelled yet (still marked *ask later*). It will probably be an `app_setting` or
   a small `pause_free_day` table.
3. **Photos and attachments** are stored as files in the app data folder, and the database keeps their path. Syncing
   them later will need a separate file-upload mechanism.
