package cn.panlema.studio;

import android.app.Activity;
import android.app.Dialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.GZIPInputStream;

@CapacitorPlugin(name = "PanlemaNative")
public class PanlemaNativePlugin extends Plugin {

    private final ExecutorService executor = Executors.newCachedThreadPool();

    @Override
    protected void handleOnDestroy() {
        executor.shutdownNow();
        super.handleOnDestroy();
    }

    /**
     * Native HTTP client bypassing WebView CORS and Cookie restrictions.
     * Supports GET/POST/PUT/DELETE, custom Cookie/Headers, text & binary Base64 body upload,
     * redirect control, gzip decompression, and multi-value Set-Cookie extraction.
     */
    @PluginMethod
    public void httpRequest(PluginCall call) {
        final String urlStr = call.getString("url", "");
        if (urlStr == null || urlStr.trim().isEmpty()) {
            call.reject("Missing url parameter");
            return;
        }

        final String rawMethod = call.getString("method", "GET");
        final String method = (rawMethod != null && !rawMethod.trim().isEmpty() ? rawMethod : "GET").toUpperCase(Locale.US);
        final JSObject headersObj = call.getObject("headers", new JSObject());
        final String bodyText = call.getString("body", null);
        final String bodyBase64 = call.getString("bodyBase64", null);
        final String rawRespType = call.getString("responseType", "text");
        final String responseType = (rawRespType != null ? rawRespType : "text").toLowerCase(Locale.US);
        final boolean followRedirects = Boolean.TRUE.equals(call.getBoolean("followRedirects", true));
        final Integer rawTimeout = call.getInt("timeoutMs", 15000);
        final int timeoutMs = rawTimeout != null ? rawTimeout : 15000;

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(urlStr.trim());
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod(method);
                conn.setInstanceFollowRedirects(followRedirects);
                conn.setConnectTimeout(Math.max(2000, timeoutMs));
                conn.setReadTimeout(Math.max(2000, timeoutMs));
                conn.setUseCaches(false);

                if (headersObj != null) {
                    Iterator<String> keys = headersObj.keys();
                    while (keys.hasNext()) {
                        String key = keys.next();
                        Object val = headersObj.opt(key);
                        if (val != null) {
                            conn.setRequestProperty(key, String.valueOf(val));
                        }
                    }
                }

                byte[] payload = null;
                if (bodyBase64 != null && !bodyBase64.isEmpty()) {
                    payload = Base64.decode(stripDataUrlPrefix(bodyBase64), Base64.DEFAULT);
                } else if (bodyText != null) {
                    payload = bodyText.getBytes(StandardCharsets.UTF_8);
                }

                if (payload != null && ("POST".equals(method) || "PUT".equals(method) || "PATCH".equals(method) || "DELETE".equals(method))) {
                    conn.setDoOutput(true);
                    conn.setFixedLengthStreamingMode(payload.length);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(payload);
                        os.flush();
                    }
                }

                int status = conn.getResponseCode();
                InputStream rawStream = (status >= 200 && status < 400)
                        ? conn.getInputStream()
                        : conn.getErrorStream();

                String contentEncoding = conn.getContentEncoding();
                byte[] responseBytes = readAllBytes(rawStream, contentEncoding);

                JSObject respHeaders = new JSObject();
                JSArray setCookies = new JSArray();
                Map<String, List<String>> headerFields = conn.getHeaderFields();
                if (headerFields != null) {
                    for (Map.Entry<String, List<String>> entry : headerFields.entrySet()) {
                        String hKey = entry.getKey();
                        List<String> hVals = entry.getValue();
                        if (hKey == null || hVals == null || hVals.isEmpty()) {
                            continue;
                        }
                        if ("set-cookie".equalsIgnoreCase(hKey)) {
                            for (String sc : hVals) {
                                if (sc != null && !sc.isEmpty()) {
                                    setCookies.put(sc);
                                }
                            }
                        }
                        String lowerKey = hKey.toLowerCase(Locale.US);
                        if (hVals.size() == 1) {
                            respHeaders.put(lowerKey, hVals.get(0));
                        } else {
                            StringBuilder sb = new StringBuilder();
                            for (int i = 0; i < hVals.size(); i++) {
                                if (i > 0) sb.append(", ");
                                sb.append(hVals.get(i));
                            }
                            respHeaders.put(lowerKey, sb.toString());
                        }
                    }
                }

                String dataOut;
                if ("base64".equals(responseType)) {
                    dataOut = Base64.encodeToString(responseBytes, Base64.NO_WRAP);
                } else {
                    dataOut = new String(responseBytes, StandardCharsets.UTF_8);
                }

                JSObject ret = new JSObject();
                ret.put("status", status);
                ret.put("ok", status >= 200 && status < 300);
                ret.put("finalUrl", conn.getURL() != null ? conn.getURL().toString() : urlStr);
                ret.put("headers", respHeaders);
                ret.put("setCookies", setCookies);
                ret.put("data", dataOut);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Native HTTP request failed: " + e.getMessage(), e);
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    /**
     * Opens a native full-screen Dialog + WebView so the user can log into Quark or Baidu
     * directly on a single Android phone and capture full multi-domain cookies automatically.
     */
    @PluginMethod
    public void openLoginWebView(PluginCall call) {
        final String rawProvider = call.getString("provider", "quark");
        final String provider = (rawProvider != null ? rawProvider : "quark").toLowerCase(Locale.US);
        final String defaultUrl = "baidu".equals(provider)
                ? "https://pan.baidu.com/"
                : "https://pan.quark.cn/";
        final String rawUrl = call.getString("url", defaultUrl);
        final String targetUrl = (rawUrl != null && !rawUrl.trim().isEmpty()) ? rawUrl.trim() : defaultUrl;
        final JSArray targetKeysArr = call.getArray("targetCookieKeys");

        final List<String> targetKeys = new ArrayList<>();
        if (targetKeysArr != null) {
            for (int i = 0; i < targetKeysArr.length(); i++) {
                try {
                    String k = targetKeysArr.getString(i);
                    if (k != null && !k.trim().isEmpty()) {
                        targetKeys.add(k.trim());
                    }
                } catch (JSONException ignored) {
                }
            }
        }
        if (targetKeys.isEmpty()) {
            if ("baidu".equals(provider)) {
                targetKeys.add("BDUSS");
                targetKeys.add("STOKEN");
            } else {
                targetKeys.add("__pus");
                targetKeys.add("__puus");
                targetKeys.add("__kps");
            }
        }

        final Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable");
            return;
        }

        activity.runOnUiThread(() -> {
            final AtomicBoolean resolved = new AtomicBoolean(false);
            final Dialog dialog = new Dialog(activity, android.R.style.Theme_Light_NoTitleBar);

            LinearLayout root = new LinearLayout(activity);
            root.setOrientation(LinearLayout.VERTICAL);
            root.setBackgroundColor(Color.parseColor("#F7F8FC"));

            // Top Toolbar
            LinearLayout toolbar = new LinearLayout(activity);
            toolbar.setOrientation(LinearLayout.HORIZONTAL);
            toolbar.setGravity(Gravity.CENTER_VERTICAL);
            toolbar.setBackgroundColor(Color.parseColor("#1769F5"));
            int padH = dp(activity, 12);
            int padV = dp(activity, 10);
            toolbar.setPadding(padH, padV, padH, padV);

            Button closeBtn = new Button(activity);
            closeBtn.setText("关闭");
            closeBtn.setAllCaps(false);
            closeBtn.setTextColor(Color.WHITE);
            closeBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            closeBtn.setBackground(makeRoundedBg(Color.parseColor("#33FFFFFF"), dp(activity, 10)));
            closeBtn.setMinHeight(dp(activity, 36));
            closeBtn.setMinimumHeight(dp(activity, 36));
            closeBtn.setPadding(dp(activity, 12), dp(activity, 6), dp(activity, 12), dp(activity, 6));

            LinearLayout titleBox = new LinearLayout(activity);
            titleBox.setOrientation(LinearLayout.VERTICAL);
            titleBox.setPadding(dp(activity, 10), 0, dp(activity, 10), 0);
            LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                    0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.0f);
            titleBox.setLayoutParams(titleParams);

            TextView titleView = new TextView(activity);
            titleView.setText("baidu".equals(provider) ? "登录百度网盘" : "登录夸克网盘");
            titleView.setTextColor(Color.WHITE);
            titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
            titleView.setTypeface(Typeface.DEFAULT_BOLD);

            TextView statusView = new TextView(activity);
            statusView.setText("完成登录后，点击右侧「完成授权」");
            statusView.setTextColor(Color.parseColor("#DBEAFE"));
            statusView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);

            titleBox.addView(titleView);
            titleBox.addView(statusView);

            Button saveBtn = new Button(activity);
            saveBtn.setText("完成授权");
            saveBtn.setAllCaps(false);
            saveBtn.setTextColor(Color.parseColor("#1F2437"));
            saveBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            saveBtn.setTypeface(Typeface.DEFAULT_BOLD);
            saveBtn.setBackground(makeRoundedBg(Color.parseColor("#F8B800"), dp(activity, 10)));
            saveBtn.setMinHeight(dp(activity, 36));
            saveBtn.setMinimumHeight(dp(activity, 36));
            saveBtn.setPadding(dp(activity, 14), dp(activity, 6), dp(activity, 14), dp(activity, 6));

            toolbar.addView(closeBtn);
            toolbar.addView(titleBox);
            toolbar.addView(saveBtn);

            ProgressBar progressBar = new ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal);
            progressBar.setMax(100);
            progressBar.setLayoutParams(new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, dp(activity, 3)));

            WebView webView = new WebView(activity);
            webView.setLayoutParams(new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, 0, 1.0f));

            WebSettings settings = webView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            settings.setUseWideViewPort(true);
            settings.setLoadWithOverviewMode(true);
            settings.setSupportZoom(true);
            settings.setBuiltInZoomControls(true);
            settings.setDisplayZoomControls(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            String defaultUa = settings.getUserAgentString();
            if (defaultUa != null && defaultUa.contains("; wv")) {
                settings.setUserAgentString(defaultUa.replace("; wv", ""));
            }

            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            cookieManager.setAcceptThirdPartyCookies(webView, true);

            final Runnable checkCookieStatus = () -> {
                Map<String, String> merged = collectProviderCookies(provider, webView.getUrl());
                boolean matched = hasTargetCookie(merged, targetKeys);
                if (matched) {
                    statusView.setText("✅ 已检测到登录状态，点右上角「完成授权」立即保存");
                    statusView.setTextColor(Color.parseColor("#BBF7D0"));
                    saveBtn.setText("保存授权 ✓");
                    saveBtn.setTextColor(Color.WHITE);
                    saveBtn.setBackground(makeRoundedBg(Color.parseColor("#16A34A"), dp(activity, 10)));
                }
            };

            webView.setWebChromeClient(new WebChromeClient() {
                @Override
                public void onProgressChanged(WebView view, int newProgress) {
                    progressBar.setProgress(newProgress);
                    progressBar.setVisibility(newProgress >= 100 ? android.view.View.GONE : android.view.View.VISIBLE);
                }
            });

            webView.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    Uri uri = request.getUrl();
                    String scheme = uri != null ? uri.getScheme() : null;
                    if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
                        return false;
                    }
                    // Block custom app scheme hijacks (e.g. quark:// or baidunetdisk://) so login stays inside WebView
                    return true;
                }

                @Override
                public void onPageFinished(WebView view, String url) {
                    super.onPageFinished(view, url);
                    cookieManager.flush();
                    checkCookieStatus.run();
                }
            });

            root.addView(toolbar);
            root.addView(progressBar);
            root.addView(webView);
            dialog.setContentView(root);

            if (dialog.getWindow() != null) {
                dialog.getWindow().setLayout(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                );
            }

            final Runnable destroyWebView = () -> {
                try {
                    webView.stopLoading();
                    webView.loadUrl("about:blank");
                    webView.destroy();
                } catch (Exception ignored) {
                }
            };

            saveBtn.setOnClickListener(v -> {
                cookieManager.flush();
                Map<String, String> merged = collectProviderCookies(provider, webView.getUrl());
                String cookieStr = serializeCookieMap(merged);
                boolean matched = hasTargetCookie(merged, targetKeys);
                if (resolved.compareAndSet(false, true)) {
                    JSObject ret = new JSObject();
                    ret.put("success", !cookieStr.isEmpty());
                    ret.put("matched", matched);
                    ret.put("cookie", cookieStr);
                    ret.put("provider", provider);
                    call.resolve(ret);
                }
                dialog.dismiss();
                destroyWebView.run();
            });

            closeBtn.setOnClickListener(v -> {
                if (resolved.compareAndSet(false, true)) {
                    JSObject ret = new JSObject();
                    ret.put("success", false);
                    ret.put("cancelled", true);
                    ret.put("cookie", "");
                    ret.put("provider", provider);
                    call.resolve(ret);
                }
                dialog.dismiss();
                destroyWebView.run();
            });

            dialog.setOnKeyListener((d, keyCode, event) -> {
                if (keyCode == KeyEvent.KEYCODE_BACK && event.getAction() == KeyEvent.ACTION_UP) {
                    if (webView.canGoBack()) {
                        webView.goBack();
                        return true;
                    }
                }
                return false;
            });

            dialog.setOnDismissListener(d -> {
                if (resolved.compareAndSet(false, true)) {
                    JSObject ret = new JSObject();
                    ret.put("success", false);
                    ret.put("cancelled", true);
                    ret.put("cookie", "");
                    ret.put("provider", provider);
                    call.resolve(ret);
                }
                destroyWebView.run();
            });

            dialog.show();
            webView.loadUrl(targetUrl);
        });
    }

    /**
     * Saves a Base64-encoded image directly to the Android system gallery (Pictures/Panlema).
     * Uses MediaStore on Android 10+ (zero storage permission needed).
     */
    @PluginMethod
    public void saveImageToGallery(PluginCall call) {
        final String base64 = call.getString("base64", "");
        if (base64 == null || base64.trim().isEmpty()) {
            call.reject("Missing base64 image data");
            return;
        }
        final String rawName = call.getString("filename", "panlema_" + System.currentTimeMillis() + ".png");
        final String mimeType = call.getString("mimeType", "image/png");
        final String safeName = sanitizeFilename(rawName, ".png");

        executor.execute(() -> {
            try {
                byte[] imageBytes = Base64.decode(stripDataUrlPrefix(base64), Base64.DEFAULT);
                if (imageBytes == null || imageBytes.length == 0) {
                    call.reject("Empty image bytes");
                    return;
                }

                Context context = getContext();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Images.Media.DISPLAY_NAME, safeName);
                    values.put(MediaStore.Images.Media.MIME_TYPE, mimeType);
                    values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Panlema");
                    values.put(MediaStore.Images.Media.IS_PENDING, 1);

                    ContentResolver resolver = context.getContentResolver();
                    Uri uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) {
                        call.reject("Failed to create MediaStore entry");
                        return;
                    }
                    try (OutputStream out = resolver.openOutputStream(uri)) {
                        if (out == null) {
                            call.reject("Failed to open output stream");
                            return;
                        }
                        out.write(imageBytes);
                        out.flush();
                    }
                    values.clear();
                    values.put(MediaStore.Images.Media.IS_PENDING, 0);
                    resolver.update(uri, values, null, null);

                    JSObject ret = new JSObject();
                    ret.put("saved", true);
                    ret.put("uri", uri.toString());
                    ret.put("path", "Pictures/Panlema/" + safeName);
                    call.resolve(ret);
                } else {
                    File picturesDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES);
                    File targetDir = new File(picturesDir, "Panlema");
                    if (!targetDir.exists() && !targetDir.mkdirs()) {
                        targetDir = context.getExternalFilesDir(Environment.DIRECTORY_PICTURES);
                    }
                    File outFile = new File(targetDir, safeName);
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        fos.write(imageBytes);
                        fos.flush();
                    }
                    MediaScannerConnection.scanFile(
                            context,
                            new String[]{outFile.getAbsolutePath()},
                            new String[]{mimeType},
                            null
                    );

                    JSObject ret = new JSObject();
                    ret.put("saved", true);
                    ret.put("uri", Uri.fromFile(outFile).toString());
                    ret.put("path", outFile.getAbsolutePath());
                    call.resolve(ret);
                }
            } catch (Exception e) {
                call.reject("Failed to save image to gallery: " + e.getMessage(), e);
            }
        });
    }

    /**
     * Copies promo text to system clipboard and invokes Android ACTION_SEND chooser
     * with optional FileProvider image attachment for 1-tap sharing to WeChat/Xiaohongshu/Douyin/QQ.
     */
    @PluginMethod
    public void shareContent(PluginCall call) {
        final String text = call.getString("text", "");
        final String imageBase64 = call.getString("imageBase64", "");
        final String title = call.getString("title", "分享推广内容");

        final Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable");
            return;
        }

        executor.execute(() -> {
            Uri imageUri = null;
            try {
                if (imageBase64 != null && !imageBase64.trim().isEmpty()) {
                    byte[] bytes = Base64.decode(stripDataUrlPrefix(imageBase64), Base64.DEFAULT);
                    if (bytes != null && bytes.length > 0) {
                        File shareDir = new File(activity.getCacheDir(), "shared");
                        if (!shareDir.exists()) {
                            //noinspection ResultOfMethodCallIgnored
                            shareDir.mkdirs();
                        }
                        File outFile = new File(shareDir, "panlema_share_" + System.currentTimeMillis() + ".png");
                        try (FileOutputStream fos = new FileOutputStream(outFile)) {
                            fos.write(bytes);
                            fos.flush();
                        }
                        imageUri = FileProvider.getUriForFile(
                                activity,
                                activity.getPackageName() + ".fileprovider",
                                outFile
                        );
                    }
                }
            } catch (Exception e) {
                call.reject("Failed to prepare share image: " + e.getMessage(), e);
                return;
            }

            final Uri finalImageUri = imageUri;
            activity.runOnUiThread(() -> {
                try {
                    boolean copied = false;
                    if (text != null && !text.isEmpty()) {
                        ClipboardManager cm = (ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE);
                        if (cm != null) {
                            cm.setPrimaryClip(ClipData.newPlainText("盘了嘛推广文案", text));
                            copied = true;
                        }
                    }

                    Intent sendIntent = new Intent(Intent.ACTION_SEND);
                    if (finalImageUri != null) {
                        sendIntent.setType("image/png");
                        sendIntent.putExtra(Intent.EXTRA_STREAM, finalImageUri);
                        sendIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        sendIntent.setClipData(ClipData.newRawUri("盘了嘛推广海报", finalImageUri));
                        if (text != null && !text.isEmpty()) {
                            sendIntent.putExtra(Intent.EXTRA_TEXT, text);
                        }
                    } else {
                        sendIntent.setType("text/plain");
                        sendIntent.putExtra(Intent.EXTRA_TEXT, text != null ? text : "");
                    }

                    Intent chooser = Intent.createChooser(sendIntent, title);
                    chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    activity.startActivity(chooser);

                    JSObject ret = new JSObject();
                    ret.put("shared", true);
                    ret.put("copiedToClipboard", copied);
                    call.resolve(ret);
                } catch (Exception e) {
                    call.reject("Failed to launch Android share sheet: " + e.getMessage(), e);
                }
            });
        });
    }

    // ── Helpers ──────────────────────────────────────────────────────────────

    private static byte[] readAllBytes(InputStream rawStream, String contentEncoding) throws IOException {
        if (rawStream == null) {
            return new byte[0];
        }
        InputStream stream = rawStream;
        if (contentEncoding != null && contentEncoding.toLowerCase(Locale.US).contains("gzip")) {
            stream = new GZIPInputStream(rawStream);
        }
        try (InputStream in = stream; ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) != -1) {
                bos.write(buf, 0, n);
            }
            return bos.toByteArray();
        }
    }

    private static String stripDataUrlPrefix(String raw) {
        String trimmed = raw.trim();
        int commaIdx = trimmed.indexOf(',');
        if (trimmed.startsWith("data:") && commaIdx > 0) {
            return trimmed.substring(commaIdx + 1);
        }
        return trimmed;
    }

    private static String sanitizeFilename(String name, String defaultExt) {
        String cleaned = (name == null ? "" : name).replaceAll("[^A-Za-z0-9._\\-\\u4e00-\\u9fa5]", "_").trim();
        if (cleaned.isEmpty()) {
            cleaned = "panlema_" + System.currentTimeMillis() + defaultExt;
        }
        if (!cleaned.contains(".")) {
            cleaned = cleaned + defaultExt;
        }
        return cleaned;
    }

    private static Map<String, String> collectProviderCookies(String provider, String currentUrl) {
        CookieManager cm = CookieManager.getInstance();
        Map<String, String> merged = new LinkedHashMap<>();
        List<String> urls = new ArrayList<>();
        if ("baidu".equals(provider)) {
            urls.add("https://baidu.com");
            urls.add("https://passport.baidu.com");
            urls.add("https://yun.baidu.com");
            urls.add("https://pan.baidu.com");
            urls.add("https://pan.baidu.com/disk/main");
        } else {
            urls.add("https://quark.cn");
            urls.add("https://uop.quark.cn");
            urls.add("https://pan.quark.cn");
            urls.add("https://drive-pc.quark.cn");
        }
        if (currentUrl != null && currentUrl.startsWith("http")) {
            urls.add(currentUrl);
        }
        for (String u : urls) {
            String raw = cm.getCookie(u);
            if (raw == null || raw.trim().isEmpty()) continue;
            String[] parts = raw.split(";");
            for (String p : parts) {
                int eq = p.indexOf('=');
                if (eq <= 0) continue;
                String k = p.substring(0, eq).trim();
                String v = p.substring(eq + 1).trim();
                if (!k.isEmpty() && !v.isEmpty()) {
                    merged.put(k, v);
                }
            }
        }
        return merged;
    }

    private static boolean hasTargetCookie(Map<String, String> cookies, List<String> targetKeys) {
        for (String key : targetKeys) {
            String val = cookies.get(key);
            if (val != null && !val.trim().isEmpty()) {
                return true;
            }
        }
        return false;
    }

    private static String serializeCookieMap(Map<String, String> cookies) {
        StringBuilder sb = new StringBuilder();
        for (Map.Entry<String, String> entry : cookies.entrySet()) {
            if (sb.length() > 0) sb.append("; ");
            sb.append(entry.getKey()).append("=").append(entry.getValue());
        }
        return sb.toString();
    }

    private static int dp(Context ctx, int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, value, ctx.getResources().getDisplayMetrics()));
    }

    private static GradientDrawable makeRoundedBg(int color, int radiusPx) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(radiusPx);
        return d;
    }
}
