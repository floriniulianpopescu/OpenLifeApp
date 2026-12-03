package com.openlifeapp.phoneguard

import android.app.Activity
import android.content.Intent
import android.graphics.Typeface
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Full-screen pause shown before a distracting app: countdown + one of your WHYs.
 * "Open anyway" becomes available after the countdown (and lets the app through for a few minutes);
 * "Not now" / Back goes to the home screen.
 */
class PauseActivity : Activity() {
    private val handler = Handler(Looper.getMainLooper())
    private var remaining = 0L
    private lateinit var target: String

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        target = intent.getStringExtra(EXTRA_PACKAGE) ?: run { finish(); return }
        remaining = intent.getLongExtra(EXTRA_SECONDS, 10)
        val rules = Rules.load(this)
        val label = PhoneGuardPlugin.labelFor(packageManager, target)

        val dp = { v: Int -> TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt() }
        val title = TextView(this).apply {
            text = label
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f)
            setTypeface(typeface, Typeface.BOLD)
            gravity = Gravity.CENTER
        }
        val message = TextView(this).apply {
            text = rules.whys.randomOrNull()?.let { "“$it”" } ?: rules.breathe
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            gravity = Gravity.CENTER
            setPadding(0, dp(24), 0, dp(24))
        }
        val countdown = TextView(this).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 64f)
            setTypeface(typeface, Typeface.BOLD)
            gravity = Gravity.CENTER
        }
        val open = Button(this).apply {
            text = rules.openAnyway
            isEnabled = false
            setOnClickListener {
                Rules.allowFor(this@PauseActivity, target)
                packageManager.getLaunchIntentForPackage(target)?.let { startActivity(it) }
                finish()
            }
        }
        val notNow = Button(this).apply {
            text = rules.notNow
            setOnClickListener { goHome() }
        }
        setContentView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(32), dp(32), dp(32), dp(32))
            addView(title)
            addView(message)
            addView(countdown)
            addView(open)
            addView(notNow)
        })

        val tick = object : Runnable {
            override fun run() {
                if (remaining <= 0) {
                    countdown.text = "✓"
                    open.isEnabled = true
                    return
                }
                countdown.text = remaining.toString()
                remaining--
                handler.postDelayed(this, 1000)
            }
        }
        tick.run()
    }

    @Deprecated("Back always leaves to the home screen")
    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        goHome()
    }

    private fun goHome() {
        startActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        finish()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    companion object {
        const val EXTRA_PACKAGE = "package"
        const val EXTRA_SECONDS = "seconds"
    }
}
