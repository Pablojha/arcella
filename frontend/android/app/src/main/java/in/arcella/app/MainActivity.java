package in.arcella.app;

import android.content.res.Configuration;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /**
     * The activity handles the phone's dark mode changes itself (uiMode in AndroidManifest's configChanges), so the
     * page isn't reloaded; but then the web view keeps its first prefers-color-scheme. The page hears the change from
     * here instead (an "app:night" event that ThemeContext follows), also when the app comes back to the front.
     */
    private void tellPageNightMode(Configuration config) {
        if (getBridge() == null) return;
        WebView webView = getBridge().getWebView();
        if (webView == null) return;
        boolean night = (config.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('app:night', { detail: " + night + " }))", null);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        tellPageNightMode(newConfig);
    }

    @Override
    public void onResume() {
        super.onResume();
        tellPageNightMode(getResources().getConfiguration());
    }
}
