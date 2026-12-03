-- OpenLifeApp — initial schema (v1)
-- Design notes: docs/database-schema.md
--
-- Conventions
--   id            TEXT     UUIDv7 (time-ordered, generated in Rust)
--   *_at          INTEGER  Unix epoch milliseconds, UTC
--   *_on / *_date TEXT     local calendar date 'YYYY-MM-DD'
--   *_month       TEXT     'YYYY-MM'
--   money         INTEGER  minor units (bani / cents)
--   fx rates      TEXT     exact decimal string, e.g. '4.9768'
--   booleans      INTEGER  0 / 1
--   sort_order    REAL     fractional index (reorder = write one row, sync-friendly)
--   Syncable tables carry created_at / updated_at / deleted_at (soft delete).
--   Tables marked [local] are caches or device data and won't be synced.

PRAGMA foreign_keys = ON;

-- =====================================================================
-- Core: profile, settings, home, privacy
-- =====================================================================

-- Exactly one row for now; becomes per-account when multi-user arrives.
CREATE TABLE profile (
  id                 TEXT PRIMARY KEY,
  first_name         TEXT NOT NULL,
  sex                TEXT CHECK (sex IN ('male', 'female')),
  birth_date         TEXT,
  height_cm          REAL,
  activity_level     TEXT CHECK (activity_level IN ('sedentary', 'light', 'moderate', 'active', 'very_active')),
  weight_goal        TEXT CHECK (weight_goal IN ('lose', 'maintain', 'gain')),
  weekly_rate_kg     REAL,                          -- target change per week, e.g. 0.5
  kcal_goal_override INTEGER,                       -- NULL = use calculated goal
  macro_split        TEXT,                          -- JSON {"protein":30,"carbs":40,"fat":30} (%), NULL = default
  add_exercise_kcal  INTEGER NOT NULL DEFAULT 1 CHECK (add_exercise_kcal IN (0, 1)),
  locale             TEXT NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'ro')),
  base_currency      TEXT NOT NULL DEFAULT 'RON',   -- ISO 4217
  onboarded_at       INTEGER,
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  deleted_at         INTEGER
) STRICT;

-- Loose key/value preferences (theme, greyscale mode, wallpaper interval, total phone limit, …).
CREATE TABLE app_setting (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,                         -- JSON
  updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE weight_entry (
  id          TEXT PRIMARY KEY,
  measured_on TEXT NOT NULL,
  weight_kg   REAL NOT NULL CHECK (weight_kg > 0),
  note        TEXT,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted_at  INTEGER
) STRICT;
CREATE INDEX weight_entry_on ON weight_entry (measured_on);

-- Home dashboard customization. card_key: 'greeting','nutrition','chores','news','addictions', …
CREATE TABLE home_card (
  card_key   TEXT PRIMARY KEY,
  visible    INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0, 1)),
  sort_order REAL NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

-- Privacy lock for app areas. section_key: 'addictions','health','finance','tasks', …
-- (Storage sections have their own is_private column.)
CREATE TABLE section_privacy (
  section_key TEXT PRIMARY KEY,
  is_private  INTEGER NOT NULL DEFAULT 0 CHECK (is_private IN (0, 1)),
  updated_at  INTEGER NOT NULL
) STRICT;

-- =====================================================================
-- Tasks
-- =====================================================================

CREATE TABLE task (
  id            TEXT PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('one_off', 'recurring')),
  title         TEXT NOT NULL,
  notes         TEXT,
  priority      INTEGER NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 3),  -- 0 none … 3 high
  sort_order    REAL NOT NULL,                      -- manual order (Home shows first 3 open recurring)
  due_time      TEXT,                               -- 'HH:MM' local, NULL = all day (both kinds)
  -- one-off
  due_on        TEXT,                               -- date, NULL = no deadline
  completed_at  INTEGER,
  -- recurring
  rrule         TEXT,                               -- iCal RRULE, e.g. 'FREQ=WEEKLY;BYDAY=MO,TH'
  dtstart_on    TEXT,                               -- first occurrence date
  carry_over    TEXT CHECK (carry_over IN ('merge', 'separate')),
                                                    -- derived from RRULE FREQ on save: daily-or-faster → merge
  generated_until_on TEXT,                          -- occurrences materialized up to this date
  archived_at   INTEGER,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  deleted_at    INTEGER,
  CHECK (kind = 'one_off'   OR (rrule IS NOT NULL AND dtstart_on IS NOT NULL AND carry_over IS NOT NULL)),
  CHECK (kind = 'recurring' OR (rrule IS NULL AND carry_over IS NULL))
) STRICT;
CREATE INDEX task_kind_order ON task (kind, sort_order) WHERE deleted_at IS NULL AND archived_at IS NULL;
CREATE INDEX task_due ON task (due_on) WHERE kind = 'one_off' AND completed_at IS NULL AND deleted_at IS NULL;

-- One row per occurrence of a recurring task = the done/missed history.
--   merge mode:    when a new occurrence is generated, the previous 'pending' one becomes 'missed';
--                  the new one gets overdue_since = first missed date (single overdue item).
--   separate mode: older pending occurrences stay 'pending' (each shown as its own overdue item).
CREATE TABLE task_occurrence (
  id            TEXT PRIMARY KEY,
  task_id       TEXT NOT NULL REFERENCES task (id),
  occurs_on     TEXT NOT NULL,
  due_time      TEXT,                               -- copied from task.due_time
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'missed', 'skipped')),
  overdue_since TEXT,                               -- merge mode only
  completed_at  INTEGER,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  deleted_at    INTEGER,
  UNIQUE (task_id, occurs_on)
) STRICT;
CREATE INDEX task_occurrence_open ON task_occurrence (occurs_on) WHERE status = 'pending';

CREATE TABLE task_reminder (
  id             TEXT PRIMARY KEY,
  task_id        TEXT NOT NULL REFERENCES task (id),
  offset_minutes INTEGER NOT NULL DEFAULT 0,        -- minutes before the due time
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  deleted_at     INTEGER
) STRICT;
CREATE INDEX task_reminder_task ON task_reminder (task_id);

CREATE TABLE tag (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  color      TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
) STRICT;
CREATE UNIQUE INDEX tag_name ON tag (name COLLATE NOCASE) WHERE deleted_at IS NULL;

CREATE TABLE task_tag (
  task_id    TEXT NOT NULL REFERENCES task (id),
  tag_id     TEXT NOT NULL REFERENCES tag (id),
  created_at INTEGER NOT NULL,
  deleted_at INTEGER,
  PRIMARY KEY (task_id, tag_id)
) STRICT;

-- =====================================================================
-- Nutrition
-- =====================================================================

-- Personal food library. A recipe is a food with kind='recipe'; its nutrients are
-- recomputed from recipe_ingredient whenever the recipe changes.
CREATE TABLE food (
  id           TEXT PRIMARY KEY,
  kind         TEXT NOT NULL DEFAULT 'food' CHECK (kind IN ('food', 'recipe')),
  name         TEXT NOT NULL,
  brand        TEXT,
  base_unit    TEXT NOT NULL CHECK (base_unit IN ('g', 'ml', 'pcs')),
  per_qty      REAL NOT NULL DEFAULT 100,           -- nutrients below are per this many base units
  kcal         REAL NOT NULL DEFAULT 0,
  protein_g    REAL NOT NULL DEFAULT 0,
  carbs_g      REAL NOT NULL DEFAULT 0,
  fat_g        REAL NOT NULL DEFAULT 0,
  fiber_g      REAL,
  sugar_g      REAL,
  salt_g       REAL,
  recipe_yield_qty REAL,                            -- recipes: total cooked amount in base_unit
  barcode      TEXT,                                -- reserved for later
  is_favorite  INTEGER NOT NULL DEFAULT 0 CHECK (is_favorite IN (0, 1)),
  notes        TEXT,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  deleted_at   INTEGER
) STRICT;
CREATE INDEX food_name ON food (name COLLATE NOCASE) WHERE deleted_at IS NULL;

-- Named portions: '1 slice' = 30 g, '1 cup' = 240 ml.
CREATE TABLE food_portion (
  id         TEXT PRIMARY KEY,
  food_id    TEXT NOT NULL REFERENCES food (id),
  name       TEXT NOT NULL,
  qty        REAL NOT NULL CHECK (qty > 0),         -- in the food's base_unit
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
) STRICT;
CREATE INDEX food_portion_food ON food_portion (food_id);

CREATE TABLE recipe_ingredient (
  id            TEXT PRIMARY KEY,
  recipe_id     TEXT NOT NULL REFERENCES food (id),
  ingredient_id TEXT NOT NULL REFERENCES food (id),
  qty           REAL NOT NULL CHECK (qty > 0),      -- in the ingredient's base_unit
  portion_id    TEXT REFERENCES food_portion (id),  -- how it was entered (display only)
  sort_order    REAL NOT NULL,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  deleted_at    INTEGER,
  CHECK (recipe_id <> ingredient_id)
) STRICT;
CREATE INDEX recipe_ingredient_recipe ON recipe_ingredient (recipe_id);

-- What was eaten. Nutrients are snapshotted so editing a food never rewrites history.
CREATE TABLE food_log (
  id          TEXT PRIMARY KEY,
  eaten_at    INTEGER NOT NULL,
  eaten_on    TEXT NOT NULL,                        -- local day the entry counts towards
  meal        TEXT NOT NULL CHECK (meal IN ('breakfast', 'lunch', 'dinner', 'snack')),
  food_id     TEXT NOT NULL REFERENCES food (id),
  qty         REAL NOT NULL CHECK (qty > 0),        -- in the food's base_unit
  portion_id  TEXT REFERENCES food_portion (id),
  kcal        REAL NOT NULL,
  protein_g   REAL NOT NULL,
  carbs_g     REAL NOT NULL,
  fat_g       REAL NOT NULL,
  note        TEXT,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted_at  INTEGER
) STRICT;
CREATE INDEX food_log_day ON food_log (eaten_on) WHERE deleted_at IS NULL;

-- =====================================================================
-- Exercise
-- =====================================================================

CREATE TABLE exercise_type (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  met        REAL,                                  -- metabolic equivalent, for kcal estimates
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
) STRICT;

-- Any session on a day ⇒ "exercise done" for that day.
CREATE TABLE exercise_session (
  id               TEXT PRIMARY KEY,
  exercise_type_id TEXT REFERENCES exercise_type (id),
  name             TEXT NOT NULL,                   -- copied from type or free text
  started_at       INTEGER NOT NULL,
  done_on          TEXT NOT NULL,
  duration_min     INTEGER NOT NULL CHECK (duration_min > 0),
  kcal_burned      REAL,
  note             TEXT,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  deleted_at       INTEGER
) STRICT;
CREATE INDEX exercise_session_day ON exercise_session (done_on) WHERE deleted_at IS NULL;

-- =====================================================================
-- Addictions — habit counters (non-phone)
-- =====================================================================

CREATE TABLE habit (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  icon          TEXT,
  color         TEXT,
  tracking_since_at INTEGER NOT NULL,               -- streak start if no relapse yet
  sort_order    REAL NOT NULL,
  archived_at   INTEGER,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  deleted_at    INTEGER
) STRICT;

-- Full relapse history → current / best / average streak and charts.
CREATE TABLE relapse (
  id           TEXT PRIMARY KEY,
  habit_id     TEXT NOT NULL REFERENCES habit (id),
  occurred_at  INTEGER NOT NULL,
  trigger      TEXT,
  note         TEXT,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  deleted_at   INTEGER
) STRICT;
CREATE INDEX relapse_habit_time ON relapse (habit_id, occurred_at);

-- Which milestone notifications were already sent for the current streak. [local]
CREATE TABLE habit_milestone_sent (
  habit_id       TEXT NOT NULL REFERENCES habit (id),
  streak_start_at INTEGER NOT NULL,
  milestone_days INTEGER NOT NULL,
  sent_at        INTEGER NOT NULL,
  PRIMARY KEY (habit_id, streak_start_at, milestone_days)
) STRICT;

-- Reasons for quitting. habit_id NULL = phone addiction.
CREATE TABLE why (
  id         TEXT PRIMARY KEY,
  habit_id   TEXT REFERENCES habit (id),
  text       TEXT NOT NULL,
  photo_path TEXT,                                  -- relative to the app data dir
  sort_order REAL NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
) STRICT;
CREATE INDEX why_habit ON why (habit_id);

-- =====================================================================
-- Addictions — phone
-- =====================================================================

-- Apps the user has put rules on.
CREATE TABLE managed_app (
  id               TEXT PRIMARY KEY,
  package_name     TEXT NOT NULL,
  label            TEXT NOT NULL,
  is_browser       INTEGER NOT NULL DEFAULT 0 CHECK (is_browser IN (0, 1)),
  pause_seconds    INTEGER CHECK (pause_seconds >= 0),  -- NULL = no pause screen
  daily_limit_min  INTEGER CHECK (daily_limit_min > 0), -- NULL = no limit
  block_in_focus   INTEGER NOT NULL DEFAULT 1 CHECK (block_in_focus IN (0, 1)),
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  deleted_at       INTEGER
) STRICT;
CREATE UNIQUE INDEX managed_app_pkg ON managed_app (package_name) WHERE deleted_at IS NULL;

-- Weakening a rule is delayed: it's stored here and applied once effective_at passes.
-- Covers: removing a managed app, raising a limit, shortening a pause, disabling the blocker, …
CREATE TABLE pending_rule_change (
  id           TEXT PRIMARY KEY,
  target       TEXT NOT NULL,                       -- 'managed_app' | 'setting' | 'focus_session'
  target_id    TEXT,                                -- row id or setting key
  change       TEXT NOT NULL,                       -- JSON patch to apply
  requested_at INTEGER NOT NULL,
  effective_at INTEGER NOT NULL,
  applied_at   INTEGER,
  cancelled_at INTEGER,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
) STRICT;
CREATE INDEX pending_rule_change_due ON pending_rule_change (effective_at)
  WHERE applied_at IS NULL AND cancelled_at IS NULL;

-- Concentration Mode sessions; blocks every managed_app with block_in_focus = 1.
CREATE TABLE focus_session (
  id               TEXT PRIMARY KEY,
  task_id          TEXT REFERENCES task (id),
  started_at       INTEGER NOT NULL,
  planned_end_at   INTEGER NOT NULL,
  end_requested_at INTEGER,                         -- early end asked; takes effect after the delay
  ended_at         INTEGER,
  end_reason       TEXT CHECK (end_reason IN ('completed', 'ended_early')),
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  deleted_at       INTEGER
) STRICT;
CREATE INDEX focus_session_start ON focus_session (started_at);

-- Every time the pause screen was shown. [local]
CREATE TABLE app_open_attempt (
  id            TEXT PRIMARY KEY,
  package_name  TEXT NOT NULL,
  attempted_at  INTEGER NOT NULL,
  attempted_on  TEXT NOT NULL,
  waited_ms     INTEGER NOT NULL,
  outcome       TEXT NOT NULL CHECK (outcome IN ('opened', 'gave_up', 'blocked')),
  reason        TEXT NOT NULL CHECK (reason IN ('pause', 'over_app_limit', 'over_total_limit', 'focus', 'browser_install')),
  why_id        TEXT REFERENCES why (id),           -- what was shown while waiting
  content_id    TEXT REFERENCES content_item (id)
) STRICT;
CREATE INDEX app_open_attempt_day ON app_open_attempt (attempted_on);

-- Imported from Android UsageStatsManager (Android only keeps detail for a few days). [local]
CREATE TABLE app_usage_daily (
  usage_on      TEXT NOT NULL,
  package_name  TEXT NOT NULL,
  foreground_ms INTEGER NOT NULL DEFAULT 0,
  launches      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (usage_on, package_name)
) WITHOUT ROWID, STRICT;

-- Whole-phone totals per hour: daily total, unlocks/pickups, time-of-day heatmap. [local]
CREATE TABLE phone_usage_hourly (
  usage_on      TEXT NOT NULL,
  hour          INTEGER NOT NULL CHECK (hour BETWEEN 0 AND 23),
  screen_on_ms  INTEGER NOT NULL DEFAULT 0,
  unlocks       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (usage_on, hour)
) WITHOUT ROWID, STRICT;

CREATE TABLE wallpaper (
  id         TEXT PRIMARY KEY,
  image_path TEXT NOT NULL,                         -- relative to the app data dir
  sort_order REAL NOT NULL,
  enabled    INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
) STRICT;

-- =====================================================================
-- Content: tips, proverbs, recommended apps, DNS providers
-- (built-in rows ship with fixed ids so app updates can refresh them)
-- =====================================================================

CREATE TABLE content_item (
  id            TEXT PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('tip', 'proverb', 'app_suggestion', 'dns_provider')),
  tradition     TEXT,                               -- tips: 'cbt','stoic','smart','self_help'
                                                    -- proverbs: 'biblical','stoic','other', …
  source_title  TEXT,                               -- book / scripture reference
  source_author TEXT,
  source_ref    TEXT,                               -- chapter, verse, page
  meta          TEXT,                               -- JSON: apps {"package","url"}, dns {"hostname"}
  is_builtin    INTEGER NOT NULL DEFAULT 0 CHECK (is_builtin IN (0, 1)),
  is_favorite   INTEGER NOT NULL DEFAULT 0 CHECK (is_favorite IN (0, 1)),
  is_hidden     INTEGER NOT NULL DEFAULT 0 CHECK (is_hidden IN (0, 1)),
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  deleted_at    INTEGER
) STRICT;
CREATE INDEX content_item_kind ON content_item (kind, tradition);

-- Text per language (en / ro). User-added items usually have just one.
CREATE TABLE content_text (
  content_id TEXT NOT NULL REFERENCES content_item (id),
  lang       TEXT NOT NULL CHECK (lang IN ('en', 'ro')),
  title      TEXT,                                  -- app name, provider name
  body       TEXT NOT NULL,                         -- tip, proverb, reason to install
  PRIMARY KEY (content_id, lang)
) STRICT;

-- Proverb of the day, so Home and the notification show the same one.
CREATE TABLE daily_quote (
  quote_on   TEXT PRIMARY KEY,
  content_id TEXT NOT NULL REFERENCES content_item (id)
) STRICT;

-- =====================================================================
-- Daily News (RSS)
-- =====================================================================

CREATE TABLE news_feed (
  id              TEXT PRIMARY KEY,
  url             TEXT NOT NULL,
  title           TEXT,
  enabled         INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  sort_order      REAL NOT NULL,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  deleted_at      INTEGER
) STRICT;
CREATE UNIQUE INDEX news_feed_url ON news_feed (url) WHERE deleted_at IS NULL;

-- Fetch state, kept apart from the synced feed row. [local]
CREATE TABLE news_feed_fetch (
  feed_id         TEXT PRIMARY KEY REFERENCES news_feed (id),
  last_fetched_at INTEGER,
  etag            TEXT,
  last_modified   TEXT,
  last_error      TEXT
) STRICT;

-- Offline cache, pruned after N days. [local]
CREATE TABLE news_article (
  id           TEXT PRIMARY KEY,
  feed_id      TEXT NOT NULL REFERENCES news_feed (id),
  guid         TEXT NOT NULL,
  url          TEXT,
  title        TEXT NOT NULL,
  summary      TEXT,
  image_url    TEXT,
  published_at INTEGER,
  fetched_at   INTEGER NOT NULL,
  read_at      INTEGER,
  UNIQUE (feed_id, guid)
) STRICT;
CREATE INDEX news_article_published ON news_article (published_at DESC);

-- =====================================================================
-- Storage — inventory
-- =====================================================================

-- Nested, typed sections. A child's kind must equal its parent's (enforced in Rust).
CREATE TABLE storage_section (
  id         TEXT PRIMARY KEY,
  parent_id  TEXT REFERENCES storage_section (id),
  kind       TEXT NOT NULL CHECK (kind IN ('food', 'general')),
  name       TEXT NOT NULL,
  icon       TEXT,
  is_private INTEGER NOT NULL DEFAULT 0 CHECK (is_private IN (0, 1)),
  sort_order REAL NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  CHECK (parent_id IS NULL OR parent_id <> id)
) STRICT;
CREATE INDEX storage_section_parent ON storage_section (parent_id);

-- Food items: quantity + unit + expiry + food link. General items: quantity is a simple count.
CREATE TABLE storage_item (
  id          TEXT PRIMARY KEY,
  section_id  TEXT NOT NULL REFERENCES storage_section (id),
  name        TEXT NOT NULL,
  food_id     TEXT REFERENCES food (id),
  quantity    REAL NOT NULL DEFAULT 1 CHECK (quantity >= 0),  -- current stock, kept in sync with movements
  unit        TEXT NOT NULL DEFAULT 'pcs' CHECK (unit IN ('g', 'ml', 'pcs')),
  expires_on  TEXT,
  photo_path  TEXT,
  notes       TEXT,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted_at  INTEGER
) STRICT;
CREATE INDEX storage_item_section ON storage_item (section_id);
CREATE INDEX storage_item_expiry ON storage_item (expires_on) WHERE expires_on IS NOT NULL AND deleted_at IS NULL;

-- Every stock change, with what caused it.
CREATE TABLE storage_movement (
  id                  TEXT PRIMARY KEY,
  item_id             TEXT NOT NULL REFERENCES storage_item (id),
  delta               REAL NOT NULL,                -- + added, − removed (item's unit)
  reason              TEXT NOT NULL CHECK (reason IN ('purchase', 'eaten', 'used', 'expired', 'adjust')),
  food_log_id         TEXT REFERENCES food_log (id),            -- deducted by a meal
  transaction_line_id TEXT REFERENCES finance_transaction_line (id), -- added by a purchase
  occurred_at         INTEGER NOT NULL,
  created_at          INTEGER NOT NULL,
  updated_at          INTEGER NOT NULL,
  deleted_at          INTEGER
) STRICT;
CREATE INDEX storage_movement_item ON storage_movement (item_id, occurred_at);
CREATE INDEX storage_movement_food_log ON storage_movement (food_log_id) WHERE food_log_id IS NOT NULL;

-- =====================================================================
-- Storage — finance
-- =====================================================================

CREATE TABLE finance_account (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('cash', 'bank', 'card', 'savings', 'other')),
  currency        TEXT NOT NULL,                    -- ISO 4217
  opening_balance INTEGER NOT NULL DEFAULT 0,       -- minor units, account currency
  sort_order      REAL NOT NULL,
  archived_at     INTEGER,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  deleted_at      INTEGER
) STRICT;

CREATE TABLE finance_category (
  id          TEXT PRIMARY KEY,
  parent_id   TEXT REFERENCES finance_category (id),  -- optional sub-categories
  kind        TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
  name        TEXT NOT NULL,
  icon        TEXT,
  color       TEXT,
  sort_order  REAL NOT NULL,
  archived_at INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted_at  INTEGER
) STRICT;

-- Shops / payees; groundwork for per-store price history and comparison.
CREATE TABLE store (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  location   TEXT,
  website    TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
) STRICT;

-- Template for rent, subscriptions, salary, …; due instances are posted as finance_transaction rows.
CREATE TABLE finance_recurring (
  id               TEXT PRIMARY KEY,
  kind             TEXT NOT NULL CHECK (kind IN ('income', 'expense', 'transfer')),
  name             TEXT NOT NULL,
  account_id       TEXT NOT NULL REFERENCES finance_account (id),
  to_account_id    TEXT REFERENCES finance_account (id),
  category_id      TEXT REFERENCES finance_category (id),
  amount           INTEGER NOT NULL CHECK (amount > 0),
  currency         TEXT NOT NULL,
  rrule            TEXT NOT NULL,
  dtstart_on       TEXT NOT NULL,
  posted_until_on  TEXT,
  auto_post        INTEGER NOT NULL DEFAULT 1 CHECK (auto_post IN (0, 1)),  -- 0 = ask to confirm
  archived_at      INTEGER,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  deleted_at       INTEGER
) STRICT;

-- Three amounts per transaction:
--   amount / currency        what was paid (e.g. 20.00 EUR)
--   account_amount           what left the account, in the account's currency
--   base_amount              converted to profile.base_currency, used by reports
-- Transfers: account_id → to_account_id; to_account_amount in the destination's currency;
-- excluded from income/expense totals.
CREATE TABLE finance_transaction (
  id                TEXT PRIMARY KEY,
  kind              TEXT NOT NULL CHECK (kind IN ('income', 'expense', 'transfer')),
  account_id        TEXT NOT NULL REFERENCES finance_account (id),
  to_account_id     TEXT REFERENCES finance_account (id),
  category_id       TEXT REFERENCES finance_category (id),
  store_id          TEXT REFERENCES store (id),
  recurring_id      TEXT REFERENCES finance_recurring (id),
  amount            INTEGER NOT NULL CHECK (amount > 0),
  currency          TEXT NOT NULL,
  account_amount    INTEGER NOT NULL CHECK (account_amount > 0),
  to_account_amount INTEGER CHECK (to_account_amount > 0),
  base_amount       INTEGER NOT NULL CHECK (base_amount > 0),
  fx_rate           TEXT,                           -- currency → base; NULL when same currency
  fx_source         TEXT CHECK (fx_source IN ('bnr', 'manual')),
  occurred_on       TEXT NOT NULL,
  occurred_at       INTEGER,
  note              TEXT,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  deleted_at        INTEGER,
  CHECK (kind <> 'transfer' OR (to_account_id IS NOT NULL AND to_account_amount IS NOT NULL AND category_id IS NULL)),
  CHECK (kind = 'transfer'  OR (to_account_id IS NULL AND category_id IS NOT NULL))
) STRICT;
CREATE INDEX finance_transaction_day ON finance_transaction (occurred_on) WHERE deleted_at IS NULL;
CREATE INDEX finance_transaction_account ON finance_transaction (account_id, occurred_on);
CREATE INDEX finance_transaction_category ON finance_transaction (category_id, occurred_on);

-- Itemized purchase lines (optional) → pantry stock + price history per product per store.
CREATE TABLE finance_transaction_line (
  id             TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL REFERENCES finance_transaction (id),
  product_name   TEXT NOT NULL,
  food_id        TEXT REFERENCES food (id),
  storage_item_id TEXT REFERENCES storage_item (id),
  quantity       REAL NOT NULL CHECK (quantity > 0),
  unit           TEXT NOT NULL CHECK (unit IN ('g', 'ml', 'pcs')),
  total_amount   INTEGER NOT NULL CHECK (total_amount >= 0),  -- transaction currency, minor units
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  deleted_at     INTEGER
) STRICT;
CREATE INDEX finance_line_tx ON finance_transaction_line (transaction_id);
CREATE INDEX finance_line_food ON finance_transaction_line (food_id) WHERE food_id IS NOT NULL;

-- Monthly budget per expense category. A row applies from its month until a later row replaces it.
CREATE TABLE finance_budget (
  id          TEXT PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES finance_category (id),
  from_month  TEXT NOT NULL,
  amount      INTEGER NOT NULL CHECK (amount >= 0), -- base currency, minor units; 0 = no budget
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  deleted_at  INTEGER,
  UNIQUE (category_id, from_month)
) STRICT;

-- BNR daily reference rates: 1 unit of `currency` = rate / multiplier RON. [local]
-- Cross rates (base ≠ RON) are derived via RON.
CREATE TABLE exchange_rate (
  rate_on    TEXT NOT NULL,
  currency   TEXT NOT NULL,
  rate       TEXT NOT NULL,
  multiplier INTEGER NOT NULL DEFAULT 1,            -- BNR quotes e.g. HUF per 100 units
  fetched_at INTEGER NOT NULL,
  PRIMARY KEY (rate_on, currency)
) WITHOUT ROWID, STRICT;
