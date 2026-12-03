package com.openlifeapp.phoneguard

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * Rules snapshot shared between the plugin (writer) and the accessibility service (reader),
 * stored as JSON in SharedPreferences. The service never touches the app's database.
 */
data class Rules(
    val pauseSeconds: Map<String, Long>,
    val whys: List<String>,
    val breathe: String,
    val openAnyway: String,
    val notNow: String,
) {
    companion object {
        const val PREFS = "phone_guard"
        private const val KEY = "rules"
        /** After "Open anyway", the app isn't paused again for this long. */
        const val GRACE_MS = 5 * 60_000L

        fun save(ctx: Context, args: RulesArgs) {
            val apps = JSONArray()
            args.apps.filter { it.packageName.isNotBlank() }.forEach {
                apps.put(JSONObject().put("packageName", it.packageName).put("pauseSeconds", it.pauseSeconds))
            }
            val json = JSONObject()
                .put("apps", apps)
                .put("whys", JSONArray(args.whys.toList()))
                .put("breathe", args.labels.breathe)
                .put("openAnyway", args.labels.openAnyway)
                .put("notNow", args.labels.notNow)
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, json.toString()).apply()
        }

        fun load(ctx: Context): Rules {
            val raw = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null)
                ?: return Rules(emptyMap(), emptyList(), "Take a breath", "Open anyway", "Not now")
            val json = JSONObject(raw)
            val apps = json.optJSONArray("apps") ?: JSONArray()
            val map = HashMap<String, Long>()
            for (i in 0 until apps.length()) {
                val o = apps.getJSONObject(i)
                map[o.getString("packageName")] = o.optLong("pauseSeconds", 0)
            }
            val whysJson = json.optJSONArray("whys") ?: JSONArray()
            val whys = (0 until whysJson.length()).map { whysJson.getString(it) }
            return Rules(
                map,
                whys,
                json.optString("breathe", "Take a breath"),
                json.optString("openAnyway", "Open anyway"),
                json.optString("notNow", "Not now"),
            )
        }

        private fun allowKey(pkg: String) = "allowed_until:$pkg"

        fun allowFor(ctx: Context, pkg: String) {
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putLong(allowKey(pkg), System.currentTimeMillis() + GRACE_MS).apply()
        }

        private const val WANTED = "service_wanted"

        /**
         * The user wants the pause service on. Set when it connects; cleared only when it is switched off
         * (onUnbind) — a kill by the phone gives no callback, so it stays true and self-repair can restore it.
         */
        fun setServiceWanted(ctx: Context, wanted: Boolean) {
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(WANTED, wanted).commit()
        }

        fun isServiceWanted(ctx: Context): Boolean =
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(WANTED, false)

        fun isAllowed(ctx: Context, pkg: String): Boolean =
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong(allowKey(pkg), 0) > System.currentTimeMillis()
    }
}
