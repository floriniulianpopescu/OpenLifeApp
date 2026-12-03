# Product decisions

Answers from the requirements Q&A (2026-12-01). These drive the upcoming data-model design.
Items marked **[open]** still need a decision.

## Architecture

- **Local-first, sync later.** SQLite on the device, accessed through Rust. Design for a future sync server now:
  UUID (v7) primary keys, `created_at` / `updated_at` / `deleted_at` (soft delete) on every syncable table.
- **Single user now, multi-user later.** Keep a `profile` / `user_id` concept in the schema, but no accounts yet.
- **Locale:** metric units only. UI in **English + Romanian**, so set up i18n from the start.
- **Privacy lock is per section.** Any section (Addictions, Health, a Storage section, …) can be marked private in
  Settings. A private section is hidden or blurred until you tap or unlock with biometrics.

## Onboarding & profile

- First-run onboarding collects the name plus the profile used for calorie math (sex, birth date, height, weight,
  activity level, goal). Everything stays editable in Settings.

## Home

- Cards: Greeting, Calories/Exercise, Remaining Daily Chores (3 shown), Remaining Tasks (3 open one-off tasks,
  overdue and earliest first), Daily News, Addictions.
- **Customizable:** show/hide and reorder cards in Settings.

## Health: nutrition & exercise

- **Calorie goal:** calculated from the profile (Mifflin-St Jeor × activity factor ± goal adjustment) and can be
  manually overridden. Needs a **weight history**.
- **Exercise calories added back to the budget:** configurable in Settings.
- **Food logging:** food items with portions, drawn from your own **food library** (no external DB). Later:
  **recipes** made of library foods.
- **Macros (protein / carbs / fat):** tracked and shown from the start.
- **Exercise:** logged by hand. Any logged session marks the day as "exercise done".
- Logging a meal can **optionally deduct** the ingredients from pantry stock (Storage).

## Tasks

- One `task` model with two kinds: **one-off** and **recurring**.
- Fields: due date/time, priority, categories/tags, notes, reminders (notifications).
- Recurrence: **full iCal RRULE**.
- Home "Remaining Daily Chores" shows the first 3 unfinished recurring tasks due today, in your **manual order**
  (drag to reorder).
- **Carry-over + history:** each occurrence is recorded (done / missed). An unfinished occurrence carries over as a
  **single item marked overdue**; it doesn't stack with today's occurrence. Completing it counts for today, and the
  previous day stays recorded as missed.
  - This merging applies to tasks that repeat daily or more often. Tasks that repeat **weekly or less often**
    (weekly, monthly, …) carry over as **separate overdue items**: last week's missed occurrence stays alongside
    this week's, and each one is completed on its own.

## Addictions

- **Location:** inside the **Health** tab, as one of its views (like Storage's Inventory / Finance).
- **Focus is phone addiction.** Relapse counters remain for other habits (smoking, alcohol, …).
- Covered by the per-section privacy lock.

### Habit counters (non-phone)

- Abstinence tracking only (time since last relapse).
- Full relapse history with an optional note/trigger, which gives best and average streaks and charts.
- Milestones with notifications ("1 week clean!"): days 1, 3, 7, 14, 21, 30, 60, 90, 180, 270, 365, then every
  year. Planned 7 days ahead together with task reminders.
- Several **WHYs** per habit (text + optional photo).

### Phone addiction

- **Distribution: sideloaded APK / F-Droid** (no Google Play). The app can freely use Android's Accessibility
  Service, usage stats and drawing over other apps.
- **No clean-streak for the phone.** Usage stats and limits take its place.
- **Screen-time tracking & analysis:**
  - total phone time per day
  - time per app per day
  - unlocks / pickups
  - time-of-day heatmap
  - daily and weekly charts and trends
- **Daily limit per app**, plus a **daily limit for total phone time**. Past a limit: track it, warn, and add friction
  (the pause screen appears before every distracting app).
  - **[ask later]** A Settings switch to turn off all pauses for one day, with that day marked in the history. Talk
    through the details before building it.
- **Pause screen before distracting apps** (ScreenZen-style). The wait time is **set per app** when you add the app
  to the list. It shows a random WHY and a proverb while you wait.
- **Friction on weakening rules:** removing a blocked app, raising a limit or shortening a pause only takes effect
  after a delay.
- **Concentration Mode:** blocks chosen apps, and can be **linked to a task** with a timer. Ending a session early
  also has a delay before it takes effect.
- **Browser lock-down:** the Accessibility Service detects Play Store / installer screens for browser apps and closes
  them. Turning the service off falls under the weakening-rules delay.
- **Greyscale (customizable):** either a step-by-step guide to turn on Android's own greyscale, or a grey overlay the
  app draws itself.
- **DNS:** recommend filtering DNS providers, copy the hostname, and open Android's Private DNS settings screen.
- **Wallpapers:** rotate through a set of images you choose.
- **Recommended apps list:** healthier alternative apps (e.g. Radio Garden) with a short reason and a link.
- **WHYs:** several reasons for quitting, as text with an optional photo, shown on the pause screen.
- **Tips:** CBT, Stoic, SMART Recovery and general self-help, as short paraphrased tips with sources (book, author,
  chapter).
- **Proverbs:** Biblical, Stoic and others. Shown on the pause screen, as a daily quote on Home and as a daily
  notification.
- **Content:** a built-in curated set of tips and proverbs, and you can add your own.
  - **[ask first]** Review everything with the user before writing any tips, proverbs or other built-in content.
- **Implementation note:** needs a custom **Tauri Android plugin (Kotlin)** for:
  - usage stats (`UsageStatsManager`, `PACKAGE_USAGE_STATS`)
  - an `AccessibilityService` to detect the app on screen, show the pause screen and block apps
  - drawing over other apps (`SYSTEM_ALERT_WINDOW`) for the pause screen and the grey overlay
  - setting the wallpaper (`WallpaperManager`)
  - a foreground service for Concentration Mode

## Daily News

- Source: **RSS feeds** you add in Settings. Rust fetches them and caches them for offline reading. Mock data for now.

## Storage

- Combined **home inventory + pantry/fridge**, organized in **sections you create yourself** (not fixed).
- Pantry/food items have quantity, unit and expiry, and link to the food library, so they tie into calorie logging
  and recipes.
- **Sections are typed:** a *food* section's items have quantity, unit, expiry and a food library link; a *general*
  section's items are plain inventory. The type decides which fields an item has.
- **Sections nest** (Kitchen › Fridge › Top shelf). Each section has a parent section (none for a top-level one).
  Shown as an **expandable tree**.
- **Packages + size:** food stock is "3 × 500 g" (partial packs allowed). The total is stored in the food's unit, so
  meals can deduct it.
- **One row per batch** (purchase), each with its own expiry date. Logging a meal can take from the pantry: the
  soonest-expiring batch is suggested, you can pick another, and anything beyond that batch comes from the next
  soonest-expiring. Deleting the log entry puts the stock back.
- First version also has: a **low-stock level** per item, **photos**, **moving** items and sections, and a
  **"Needs attention"** list (expired, expiring within 3 days, low stock). There are no expiry notifications yet.

- **Storage tab layout:** two views switched at the top of the tab, **Inventory** (sections & items) and
  **Finance** (money tracking).

### Finance (personal bookkeeping, inside Storage)

- Track **income and expenses**, each assigned to a **category you create yourself**.
- **Multiple accounts** (cash, card, savings, …), each with its own balance. **Transfers** between accounts don't
  count as income or spending.
- **Currencies:** one **base currency** chosen in Settings. A transaction can be in another currency (EUR, USD, …);
  store its original amount, currency and exchange rate, and convert to the base currency for reports.
- **Exchange rates are fetched automatically from BNR** (National Bank of Romania daily feed,
  `https://curs.bnr.ro/nbrfxrates10days.xml`, yearly history at
  `https://curs.bnr.ro/files/xml/years/nbrfxrates<year>.xml`) by Rust and cached locally. When offline, use the last saved rate. The rate
  can be overridden by hand on a transaction.
- **Recurring transactions** (rent, subscriptions, bills) use iCal RRULE, the same as recurring tasks. When one is
  due it waits in a **"To confirm"** list: add it (amount editable) or skip it, oldest occurrence first.
- **Starter categories** are created once: Groceries, Eating out, Transport, Housing, Utilities, Health, Shopping,
  Entertainment, Subscriptions, Other; income: Salary, Other income. They can be edited or deleted.
- Reports and budgets use **calendar months**.
- **Monthly budgets per category**, with progress shown in the report (a Home card is possible later).
- **Monthly financial report:** income, spending and net by category, budget vs actual, and per-account balances.
- **Pantry link:** a grocery purchase can optionally list the items it added to a food section, with quantity and
  price per item. This builds a **price history per product and per store**.

### Price comparison (future, to discuss later)

- Collect product prices from stores' websites and show which products are cheaper and where.
- The per-product, per-store price history from the pantry link is the groundwork for this.
