package com.openlifeapp.phoneguard

import android.accessibilityservice.AccessibilityServiceInfo
import android.app.Activity
import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.Process
import android.provider.Settings
import android.text.TextUtils
import android.view.accessibility.AccessibilityManager
import android.webkit.WebView
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.util.Calendar

@InvokeArg
class AppRuleArg {
    var packageName: String = ""
    var pauseSeconds: Long = 0
}

@InvokeArg
class PauseLabelsArg {
    var breathe: String = "Take a breath"
    var openAnyway: String = "Open anyway"
    var notNow: String = "Not now"
}

@InvokeArg
class RulesArgs {
    var apps: Array<AppRuleArg> = arrayOf()
    var whys: Array<String> = arrayOf()
    var labels: PauseLabelsArg = PauseLabelsArg()
}

/**
 * Bridge between the OpenLife app (Rust/JS) and Android:
 * permission status, today's usage, installed apps, and the rules the pause service enforces.
 */
@TauriPlugin
class PhoneGuardPlugin(private val activity: Activity) : Plugin(activity) {

    @Command
    fun status(invoke: Invoke) {
        val ret = JSObject()
        ret.put("supported", true)
        ret.put("usageAccess", hasUsageAccess(activity))
        ret.put("accessibility", isServiceRunning(activity))
        // Enabled in Settings but not connected: killed (e.g. swiped away on HyperOS) and not restarted.
        ret.put("accessibilityStuck", (isServiceEnabled(activity) || Rules.isServiceWanted(activity)) && !isServiceRunning(activity))
        ret.put("selfRepair", canSelfRepair(activity))
        ret.put("backgroundAllowed", isIgnoringBatteryOptimizations(activity))
        ret.put("xiaomi", isXiaomi())
        invoke.resolve(ret)
    }

    /** Android's own "Allow app to run in the background?" prompt (battery optimisation exemption). */
    @Command
    fun requestBackground(invoke: Invoke) {
        val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS)
            .setData(Uri.parse("package:${activity.packageName}"))
        startFirst(listOf(intent, appDetails()))
        invoke.resolve()
    }

    /** HyperOS/MIUI "Autostart" list (falls back to the app's info page elsewhere). */
    @Command
    fun openAutostartSettings(invoke: Invoke) {
        startFirst(
            listOf(
                Intent().setComponent(ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity")),
                appDetails(),
            ),
        )
        invoke.resolve()
    }

    /** HyperOS/MIUI per-app "Battery saver" (choose "No restrictions"); app info page elsewhere. */
    @Command
    fun openBatterySettings(invoke: Invoke) {
        startFirst(
            listOf(
                Intent().setComponent(ComponentName("com.miui.powerkeeper", "com.miui.powerkeeper.ui.HiddenAppsConfigActivity"))
                    .putExtra("package_name", activity.packageName)
                    .putExtra("package_label", activity.applicationInfo.loadLabel(activity.packageManager).toString()),
                appDetails(),
            ),
        )
        invoke.resolve()
    }

    private fun appDetails() =
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).setData(Uri.parse("package:${activity.packageName}"))

    /** Starts the first intent that exists on this phone (vendor screens move between versions). */
    private fun startFirst(intents: List<Intent>) {
        for (intent in intents) {
            try {
                activity.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                return
            } catch (_: Exception) {
            }
        }
    }

    /** Each time the app opens: bring a killed pause service back, if allowed to. */
    override fun load(webView: WebView) {
        super.load(webView)
        repairIfNeeded(activity)
    }

    override fun onResume() {
        super.onResume()
        repairIfNeeded(activity)
    }

    @Command
    fun openUsageSettings(invoke: Invoke) {
        activity.startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        invoke.resolve()
    }

    @Command
    fun openAccessibilitySettings(invoke: Invoke) {
        activity.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        invoke.resolve()
    }

    /** Foreground time per app since local midnight, from usage events (more exact than daily buckets). */
    @Command
    fun usageToday(invoke: Invoke) {
        if (!hasUsageAccess(activity)) {
            invoke.reject("Usage access is not granted")
            return
        }
        val usm = activity.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
        val start = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
        }.timeInMillis
        val now = System.currentTimeMillis()
        val events = usm.queryEvents(start, now)
        val resumedAt = HashMap<String, Long>()
        val totals = HashMap<String, Long>()
        var unlocks = 0L
        val e = UsageEvents.Event()
        while (events.hasNextEvent()) {
            events.getNextEvent(e)
            when (e.eventType) {
                UsageEvents.Event.ACTIVITY_RESUMED -> resumedAt[e.packageName] = e.timeStamp
                UsageEvents.Event.ACTIVITY_PAUSED, UsageEvents.Event.ACTIVITY_STOPPED -> {
                    val s = resumedAt.remove(e.packageName)
                    if (s != null) totals[e.packageName] = (totals[e.packageName] ?: 0L) + (e.timeStamp - s)
                }
                UsageEvents.Event.KEYGUARD_HIDDEN -> unlocks++
            }
        }
        // Apps still in the foreground right now.
        for ((pkg, s) in resumedAt) totals[pkg] = (totals[pkg] ?: 0L) + (now - s)

        val pm = activity.packageManager
        val own = activity.packageName
        val apps = JSArray()
        var total = 0L
        totals.filter { it.key != own && it.value >= 1000 }
            .entries.sortedByDescending { it.value }
            .forEach { (pkg, ms) ->
                total += ms
                val o = JSObject()
                o.put("packageName", pkg)
                o.put("label", labelFor(pm, pkg))
                o.put("foregroundMs", ms)
                apps.put(o)
            }
        val ret = JSObject()
        ret.put("totalMs", total)
        ret.put("unlocks", unlocks)
        ret.put("apps", apps)
        invoke.resolve(ret)
    }

    /** Apps with a launcher icon (needs the <queries> entry in the manifest on Android 11+). */
    @Command
    fun installedApps(invoke: Invoke) {
        val pm = activity.packageManager
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val list = JSArray()
        pm.queryIntentActivities(intent, 0)
            .map { it.activityInfo.packageName to it.loadLabel(pm).toString() }
            .distinctBy { it.first }
            .filter { it.first != activity.packageName }
            .sortedBy { it.second.lowercase() }
            .forEach { (pkg, label) ->
                val o = JSObject()
                o.put("packageName", pkg)
                o.put("label", label)
                list.put(o)
            }
        val ret = JSObject()
        ret.put("apps", list)
        invoke.resolve(ret)
    }

    /** Stores the rules for [PauseAccessibilityService]; it reloads them on change. */
    @Command
    fun setRules(invoke: Invoke) {
        val args = invoke.parseArgs(RulesArgs::class.java)
        Rules.save(activity, args)
        invoke.resolve()
    }

    companion object {
        fun hasUsageAccess(ctx: Context): Boolean {
            val ops = ctx.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
            val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.packageName)
            } else {
                @Suppress("DEPRECATION")
                ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.packageName)
            }
            return mode == AppOpsManager.MODE_ALLOWED
        }

        fun isIgnoringBatteryOptimizations(ctx: Context): Boolean =
            (ctx.getSystemService(Context.POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(ctx.packageName)

        fun isXiaomi(): Boolean =
            Build.MANUFACTURER.lowercase() in setOf("xiaomi", "redmi", "poco")

        /** Connected right now (Android only lists bound services here — not crashed/killed ones). */
        fun isServiceRunning(ctx: Context): Boolean {
            val am = ctx.getSystemService(Context.ACCESSIBILITY_SERVICE) as AccessibilityManager
            return am.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK).any {
                it.resolveInfo.serviceInfo.packageName == ctx.packageName &&
                    it.resolveInfo.serviceInfo.name == PauseAccessibilityService::class.java.name
            }
        }

        /** Granted once via `adb shell pm grant <pkg> android.permission.WRITE_SECURE_SETTINGS`. */
        fun canSelfRepair(ctx: Context): Boolean =
            ctx.checkSelfPermission("android.permission.WRITE_SECURE_SETTINGS") == PackageManager.PERMISSION_GRANTED

        /**
         * If the user wants the service on but the phone killed it (left "enabled" but unbound, or removed
         * from the list by a force-stop), switch it off and on so Android binds it again.
         * Only touches our own entry in the enabled-services list. Returns true if a repair started.
         */
        fun repairIfNeeded(ctx: Context): Boolean {
            if (!canSelfRepair(ctx) || isServiceRunning(ctx)) return false
            if (!isServiceEnabled(ctx) && !Rules.isServiceWanted(ctx)) return false
            val cr = ctx.contentResolver
            val ours = ComponentName(ctx, PauseAccessibilityService::class.java).flattenToString()
            val current = Settings.Secure.getString(cr, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
            val others = current.split(':').filter { it.isNotBlank() && !it.equals(ours, ignoreCase = true) }
            return try {
                Settings.Secure.putString(cr, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, others.joinToString(":"))
                Handler(Looper.getMainLooper()).postDelayed({
                    Settings.Secure.putString(cr, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, (others + ours).joinToString(":"))
                    Settings.Secure.putString(cr, Settings.Secure.ACCESSIBILITY_ENABLED, "1")
                }, 600)
                true
            } catch (_: SecurityException) {
                false
            }
        }

        fun isServiceEnabled(ctx: Context): Boolean {
            val wanted = ComponentName(ctx, PauseAccessibilityService::class.java).flattenToString()
            val enabled = Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES)
                ?: return false
            val splitter = TextUtils.SimpleStringSplitter(':')
            splitter.setString(enabled)
            return splitter.any { it.equals(wanted, ignoreCase = true) }
        }

        fun labelFor(pm: android.content.pm.PackageManager, pkg: String): String =
            try {
                pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
            } catch (_: Exception) {
                pkg
            }
    }
}
