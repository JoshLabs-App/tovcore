-keepattributes JavascriptInterface
-keepclassmembers class com.tovcore.app.** {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.tovcore.app.PlaybackService { *; }
-keep class com.tovcore.app.MainActivity$TovJsBridge { *; }
-keep class com.tovcore.app.YouTubeKernel$JsBridge { *; }
