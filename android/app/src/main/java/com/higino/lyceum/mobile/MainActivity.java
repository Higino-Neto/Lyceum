package com.higino.lyceum.mobile;

import android.os.Bundle;
import android.content.Intent;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SourceFoldersPlugin.class);
        registerPlugin(IncomingBooksPlugin.class);
        registerPlugin(AppUpdaterPlugin.class);
        registerPlugin(ReaderControlsPlugin.class);
        registerPlugin(LyceumFilesPlugin.class);
        registerPlugin(LyceumPdfPlugin.class);
        if (BuildConfig.WEBVIEW_DEBUGGING) {
            // Only the side-by-side ".dev" build exposes the WebView to DevTools.
            WebView.setWebContentsDebuggingEnabled(true);
        }
        super.onCreate(savedInstanceState);
        IncomingBooksPlugin.queueIntent(getIntent());
        registerBackNavigation();
    }

    /**
     * Back asks the web app first (window.lyceumHandleBack closes the top sheet,
     * leaves the reader, or walks the navigation stack). When the app has
     * nothing left to close, Lyceum goes to the background like any app.
     */
    private void registerBackNavigation() {
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView == null) {
                    moveTaskToBack(true);
                    return;
                }
                webView.evaluateJavascript("(window.lyceumHandleBack ? window.lyceumHandleBack() : null)", (result) -> {
                    if ("true".equals(result)) return;
                    // Only a page without the handler falls back to WebView history.
                    if ("null".equals(result) && webView.canGoBack()) webView.goBack();
                    else moveTaskToBack(true);
                });
            }
        });
    }

    @Override
    public boolean dispatchKeyEvent(android.view.KeyEvent event) {
        return ReaderControlsPlugin.handleVolume(event) || super.dispatchKeyEvent(event);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        IncomingBooksPlugin.queueIntent(intent);
    }
}
