mod addictions;
mod commands;
mod db;
mod error;
mod finance;
mod home;
mod news;
mod notifications;
mod nutrition;
mod phone;
mod profile;
mod storage;
mod tags;
mod tasks;

use tauri::Manager;

// `mobile_entry_point` generates the JNI entry used by the Android (and iOS) shell.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_phone_guard::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let db = db::Db::open(&dir.join("openlife.db"))?;
            app.manage(db);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::greet,
            commands::app_info,
            tasks::tasks_overview,
            tasks::tasks_list,
            tasks::tasks_calendar,
            tasks::task_create,
            tasks::task_update,
            tasks::task_delete,
            tasks::task_set_completed,
            tasks::occurrence_set_status,
            tasks::task_move,
            tags::tags_list,
            tags::tag_create,
            tags::tag_delete,
            profile::profile_get,
            profile::profile_save,
            home::home_cards_get,
            home::home_cards_save,
            nutrition::foods_list,
            nutrition::food_save,
            nutrition::food_delete,
            nutrition::nutrition_day,
            nutrition::food_log_add,
            nutrition::food_log_update,
            nutrition::food_log_delete,
            nutrition::exercise_save,
            nutrition::exercise_delete,
            nutrition::exercise_recent,
            storage::inventory_get,
            storage::section_save,
            storage::section_move,
            storage::section_delete,
            storage::item_save,
            storage::item_move,
            storage::item_adjust,
            storage::item_delete,
            storage::food_stock,
            storage::photo_save,
            finance::finance_overview,
            finance::account_save,
            finance::account_delete,
            finance::category_save,
            finance::category_delete,
            finance::tx_save,
            finance::tx_delete,
            finance::purchase_suggestions_get,
            finance::price_history_get,
            finance::budget_set,
            finance::recurring_save,
            finance::recurring_delete,
            finance::recurring_post,
            finance::recurring_skip,
            finance::fx_refresh,
            addictions::habits_list,
            addictions::habit_save,
            addictions::habit_delete,
            addictions::relapses_list,
            addictions::relapse_add,
            addictions::relapse_delete,
            addictions::whys_list,
            addictions::why_save,
            addictions::why_delete,
            news::feeds_list,
            news::feed_add,
            news::feed_set_enabled,
            news::feed_rename,
            news::feed_delete,
            news::news_refresh,
            news::news_list,
            news::article_mark_read,
            phone::phone_apps_list,
            phone::phone_app_save,
            phone::phone_app_delete,
            phone::phone_sync,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
