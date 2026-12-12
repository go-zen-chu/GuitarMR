package xyz.amasuda.tky

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.os.Looper
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageButton
import org.robolectric.RuntimeEnvironment
import com.google.android.apps.common.testing.accessibility.framework.AccessibilityCheckPreset
import com.google.android.apps.common.testing.accessibility.framework.AccessibilityCheckResult.AccessibilityCheckResultType
import com.google.android.apps.common.testing.accessibility.framework.AccessibilityHierarchyCheck
import com.google.android.apps.common.testing.accessibility.framework.Parameters
import com.google.android.apps.common.testing.accessibility.framework.uielement.AccessibilityHierarchyAndroid
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowDialog
import java.util.Locale

/**
 * Google's Accessibility Test Framework over the app's own screens (the page
 * in the WebView is checked by axe in the web e2e tests): touch targets of
 * 48dp, text contrast, missing and duplicate labels, and the other checks of
 * the latest preset. Native graphics give real text and view sizes.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
// Robolectric runs SDK 36 only on Java 21; the build runs on Java 17.
@Config(sdk = [35])
class AccessibilityChecksTest {

    @Test
    fun `If the app opens it should pass the accessibility checks`() {
        val activity = Robolectric.buildActivity(MainActivity::class.java).setup().visible().get()
        idle()
        assertAccessible(activity.window.decorView)
    }

    @Test
    fun `If the key dialog asks for a first key it should pass the accessibility checks`() {
        val activity = Robolectric.buildActivity(MainActivity::class.java).setup().visible().get()
        activity.askApiKey {}
        idle()
        val dialog = shownDialog()
        assertEquals(View.GONE, dialog.getButton(AlertDialog.BUTTON_NEUTRAL).visibility)
        assertAccessible(dialog.window!!.decorView)
    }

    @Test
    fun `If the key dialog is opened from the shortcut with a stored key it should pass the accessibility checks`() {
        storeKey()
        Robolectric.buildActivity(MainActivity::class.java, keyShortcutIntent()).setup().visible().get()
        idle()
        val dialog = shownDialog()
        assertEquals(View.VISIBLE, dialog.getButton(AlertDialog.BUTTON_NEUTRAL).visibility)
        assertAccessible(dialog.window!!.decorView)
    }

    @Test
    fun `If a screen has a small unlabeled button it should be caught by the checks`() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().visible().get()
        val button = ImageButton(activity).apply { setImageResource(android.R.drawable.ic_menu_add) }
        activity.setContentView(FrameLayout(activity).apply { addView(button, FrameLayout.LayoutParams(20, 20)) })
        idle()
        val checks = errorsIn(activity.window.decorView).map { it.substringBefore(":") }
        assertTrue(checks.toString(), "SpeakableTextPresentCheck" in checks)
        assertTrue(checks.toString(), "TouchTargetSizeCheck" in checks)
    }

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    private fun shownDialog(): AlertDialog {
        val dialog = ShadowDialog.getLatestDialog() as AlertDialog
        assertTrue(dialog.isShowing)
        return dialog
    }

    private fun storeKey() {
        val context = RuntimeEnvironment.getApplication()
        PreferencesApiKeyStore(context.getSharedPreferences("tky", Context.MODE_PRIVATE)).saveApiKey("sk-ant-api03-" + "a".repeat(40))
    }

    private fun keyShortcutIntent() =
        Intent("xyz.amasuda.tky.action.API_KEY").setClassName(RuntimeEnvironment.getApplication(), MainActivity::class.java.name)

    /** Fails with every error the checks find in the hierarchy under [root]. */
    private fun assertAccessible(root: View) {
        assertEquals("", errorsIn(root).joinToString("\n"))
    }

    /** The errors the checks find in the hierarchy under [root], one line each. */
    private fun errorsIn(root: View): List<String> {
        val hierarchy = AccessibilityHierarchyAndroid.newBuilder(root).build()
        return CHECKS
            .flatMap { it.runCheckOnHierarchy(hierarchy, null, Parameters()) }
            .filter { it.type == AccessibilityCheckResultType.ERROR }
            .map { "${it.sourceCheckClass.simpleName}: ${it.getMessage(Locale.ENGLISH)} (${it.element?.className} ${it.element?.boundsInScreen})" }
    }

    private companion object {
        val CHECKS: Set<AccessibilityHierarchyCheck> =
            AccessibilityCheckPreset.getAccessibilityHierarchyChecksForPreset(AccessibilityCheckPreset.LATEST)
    }
}
