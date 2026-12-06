# The page calls these by name through window.BrineAndBrassHost.
-keepclassmembers class io.github.veigapunk.brineandbrass.HostBridge {
    @android.webkit.JavascriptInterface <methods>;
}
