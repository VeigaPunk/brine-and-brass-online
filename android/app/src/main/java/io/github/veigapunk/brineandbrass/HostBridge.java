package io.github.veigapunk.brineandbrass;

import android.webkit.JavascriptInterface;

/** window.BrineAndBrassHost: the only object the app injects into the page. Its presence tells the page it runs in the app. */
final class HostBridge {
    static final String NAME = "BrineAndBrassHost";

    /** The app's version name, for example "1.0.0". */
    @JavascriptInterface
    public String version() {
        return BuildConfig.VERSION_NAME;
    }
}
