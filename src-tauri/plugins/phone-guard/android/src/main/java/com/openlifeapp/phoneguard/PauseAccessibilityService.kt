package com.openlifeapp.phoneguard

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.content.SharedPreferences
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityWindowInfo

/**
 * Watches which app comes to the foreground (window-state changes only — cheap) and shows
 * [PauseActivity] before apps that have a pause rule. Rules are kept in memory and reloaded
 * only when the app pushes new ones.
 */
class PauseAccessibilityService : AccessibilityService(), SharedPreferences.OnSharedPreferenceChangeListener {
    private var rules: Rules? = null
    private var lastPackage: String? = null
    private val handler = android.os.Handler(android.os.Looper.getMainLooper())

    override fun onServiceConnected() {
        super.onServiceConnected()
        getSharedPreferences(Rules.PREFS, MODE_PRIVATE).registerOnSharedPreferenceChangeListener(this)
        rules = Rules.load(this)
        Rules.setServiceWanted(this, true)
    }

    /** Called when the service is switched off (not when the process is killed). */
    override fun onUnbind(intent: android.content.Intent?): Boolean {
        Rules.setServiceWanted(this, false)
        return super.onUnbind(intent)
    }

    override fun onSharedPreferenceChanged(prefs: SharedPreferences?, key: String?) {
        if (key == "rules") rules = Rules.load(this)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent) {
        val pkg = when (event.eventType) {
            AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED -> event.packageName?.toString()
            // Sent by the system for every window change — catches apps that don't send the above.
            AccessibilityEvent.TYPE_WINDOWS_CHANGED -> activeAppPackage()
            else -> null
        } ?: return
        // Only react when the foreground app actually changes (not on every dialog/screen inside it).
        if (pkg == lastPackage) return
        lastPackage = pkg
        if (pkg == packageName) return // our own pause screen / app
        val seconds = rules?.pauseSeconds?.get(pkg) ?: return
        if (seconds <= 0 || Rules.isAllowed(this, pkg)) return
        // The system reports the new window while the app is still launching; if we start the pause
        // screen right away, the app's own launch finishes on top of it. Let it settle first.
        handler.removeCallbacksAndMessages(null)
        handler.postDelayed({ showPause(pkg, seconds, retry = true) }, SETTLE_MS)
    }

    private fun showPause(pkg: String, seconds: Long, retry: Boolean) {
        if (currentPackage() != pkg) return // user already left the app
        startActivity(
            Intent(this, PauseActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
                .putExtra(PauseActivity.EXTRA_PACKAGE, pkg)
                .putExtra(PauseActivity.EXTRA_SECONDS, seconds),
        )
        // Safety net: if the app still ended up in front of the pause screen, bring it back once.
        if (retry) {
            handler.postDelayed({
                if (currentPackage() == pkg && !Rules.isAllowed(this, pkg)) showPause(pkg, seconds, retry = false)
            }, RECHECK_MS)
        }
    }

    /** Foreground app right now (system window info, falling back to the last event). */
    private fun currentPackage(): String? = activeAppPackage() ?: lastPackage

    /** Package of the focused app window — only the package name is read, never its content. */
    private fun activeAppPackage(): String? {
        val window = windows.firstOrNull {
            it.type == AccessibilityWindowInfo.TYPE_APPLICATION && (it.isActive || it.isFocused)
        } ?: return null
        val root = window.root ?: return null
        return root.packageName?.toString()
    }

    override fun onInterrupt() {}

    companion object {
        private const val SETTLE_MS = 350L
        private const val RECHECK_MS = 1200L
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        getSharedPreferences(Rules.PREFS, MODE_PRIVATE).unregisterOnSharedPreferenceChangeListener(this)
        super.onDestroy()
    }
}
