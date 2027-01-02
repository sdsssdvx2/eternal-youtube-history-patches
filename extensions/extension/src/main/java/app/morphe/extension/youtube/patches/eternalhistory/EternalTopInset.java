package app.morphe.extension.youtube.patches.eternalhistory;

import android.app.Activity;
import android.graphics.Insets;
import android.os.Build;
import android.view.DisplayCutout;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;

/**
 * YouTube keeps the status bar/camera cutout height free at the top of the watch page even after the
 * system has hidden the status bar for the app (immersive mode, 2027-01-02). Report that height as
 * zero to YouTube's views while the bar is hidden. Untouched: a visible status bar, landscape (the
 * cutout is on the side) and YouTube's own fullscreen.
 */
final class EternalTopInset {
    static void install(Activity activity) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return;
        View decor = activity.getWindow().getDecorView();
        decor.setOnApplyWindowInsetsListener((view, insets) ->
                view.onApplyWindowInsets(ownFullscreen(activity, view) ? insets : withoutHiddenBar(insets)));
        decor.requestApplyInsets();
    }

    @SuppressWarnings("deprecation")
    private static boolean ownFullscreen(Activity activity, View decor) {
        return (decor.getWindowSystemUiVisibility() & View.SYSTEM_UI_FLAG_FULLSCREEN) != 0
                || (activity.getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_FULLSCREEN) != 0;
    }

    private static WindowInsets withoutHiddenBar(WindowInsets insets) {
        DisplayCutout cutout = insets.getDisplayCutout();
        int bar = WindowInsets.Type.statusBars();
        if (cutout == null || cutout.getSafeInsetTop() == 0 || insets.isVisible(bar)) return insets;
        return new WindowInsets.Builder(insets)
                .setInsets(bar, Insets.NONE)
                .setInsetsIgnoringVisibility(bar, Insets.NONE)
                .setInsets(WindowInsets.Type.displayCutout(), Insets.NONE)
                .setInsetsIgnoringVisibility(WindowInsets.Type.displayCutout(), Insets.NONE)
                .setDisplayCutout(null)
                .build();
    }

    private EternalTopInset() { }
}
