package app.morphe.extension.youtube.patches.eternalhistory;

import android.os.Build;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;

import java.lang.ref.WeakReference;

/**
 * YouTube paints a translucent shade behind the status bar and sizes it from the camera cutout, so
 * the shade stays on top of the feed after the status bar itself has been hidden (2027-01-02).
 * Keep the shade only while the status bar is really on screen. Its parent holds nothing but the
 * status bar backgrounds of the feed (global_status_bar_view) and the watch page
 * (watch_status_bar_view, which would cover the top of the video), so the parent is hidden.
 *
 * transitionAlpha is used because YouTube animates the view's own alpha/visibility itself.
 */
final class EternalStatusBarShade {
    private static WeakReference<ViewGroup> rootRef = new WeakReference<>(null);
    private static WeakReference<View> shadeRef = new WeakReference<>(null);

    /** Called on the main thread before a frame; does nothing unless the status bar state changed. */
    static void sync(ViewGroup root) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return;
        View shade = shadeRef.get();
        if (rootRef.get() != root || (shade != null && !shade.isAttachedToWindow())) {
            // One lookup per Activity root (or after YouTube replaced the view), not per frame.
            rootRef = new WeakReference<>(root);
            int id = root.getResources().getIdentifier(
                    "global_status_bar_view", "id", root.getContext().getPackageName());
            shade = id == 0 ? null : root.findViewById(id);
            if (shade != null && shade.getParent() instanceof ViewGroup bars
                    && bars != root && bars.getChildCount() <= 2) shade = bars;
            shadeRef = new WeakReference<>(shade);
        }
        if (shade == null) return;
        WindowInsets insets = root.getRootWindowInsets();
        if (insets == null) return;
        float alpha = insets.isVisible(WindowInsets.Type.statusBars()) ? 1f : 0f;
        if (shade.getTransitionAlpha() != alpha) shade.setTransitionAlpha(alpha);
    }

    private EternalStatusBarShade() { }
}
