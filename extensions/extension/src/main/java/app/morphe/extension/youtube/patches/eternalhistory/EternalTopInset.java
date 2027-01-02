package app.morphe.extension.youtube.patches.eternalhistory;

import android.os.Build;
import android.view.DisplayCutout;
import android.view.View;
import android.view.WindowInsets;

/**
 * YouTube keeps the camera cutout height free at the top of the watch page even after the system has
 * hidden the status bar for the app (immersive mode, 2027-01-02). Its one cutout reader asks here for
 * the root insets; the top cutout is left out while the bar is hidden. Untouched: a visible status
 * bar, landscape (the cutout is on the side) and YouTube's own fullscreen.
 */
@SuppressWarnings("unused")
public final class EternalTopInset {
    /** Bytecode injection point, replaces {@link View#getRootWindowInsets()} in YouTube's cutout reader. */
    @SuppressWarnings("deprecation")
    public static WindowInsets rootInsets(View view) {
        WindowInsets insets = view.getRootWindowInsets();
        if (insets == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return insets;
        DisplayCutout cutout = insets.getDisplayCutout();
        if (cutout == null || cutout.getSafeInsetTop() == 0
                || insets.isVisible(WindowInsets.Type.statusBars())
                || (view.getWindowSystemUiVisibility() & View.SYSTEM_UI_FLAG_FULLSCREEN) != 0) return insets;
        return new WindowInsets.Builder(insets).setDisplayCutout(null).build();
    }

    private EternalTopInset() { }
}
