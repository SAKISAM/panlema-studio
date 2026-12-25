package cn.panlema.studio;

import android.app.Activity;
import android.app.Dialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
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
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.zip.GZIPInputStream;

@CapacitorPlugin(name = "PanlemaNative")
public class PanlemaNativePlugin extends Plugin {

    private static final String DESKTOP_CHROME_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    private static final String BAIDU_AUTO_JUMP_JS =
            "(function(){"
                    + "if(location.hostname!=='wappass.baidu.com')return;"
                    + "if(window.__panlemaBaiduAutoJumped)return;"
                    + "var tries=0;"
                    + "var timer=setInterval(function(){"
                    + "tries++;"
                    + "var btn=document.querySelector('.normal-button, .other-button');"
                    + "if(btn&&btn.offsetParent!==null){"
                    + "var txt=String(btn.innerText||btn.textContent||'');"
                    + "if(txt.indexOf('百度')!==-1||txt.indexOf('登录')!==-1||txt.indexOf('授权')!==-1){"
                    + "window.__panlemaBaiduAutoJumped=true;"
                    + "clearInterval(timer);"
                    + "setTimeout(function(){try{btn.click();}catch(e){}},120);"
                    + "return;"
                    + "}"
                    + "}"
                    + "if(tries>=28)clearInterval(timer);"
                    + "},250);"
                    + "})();";

    private static final String BAIDU_RESUME_NOTIFY_JS =
            "(function(){"
                    + "try{"
                    + "Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});"
                    + "Object.defineProperty(document,'hidden',{value:false,configurable:true});"
                    + "}catch(e){}"
                    + "try{"
                    + "document.dispatchEvent(new Event('visibilitychange'));"
                    + "window.dispatchEvent(new Event('focus'));"
                    + "window.dispatchEvent(new Event('pageshow'));"
                    + "}catch(e){}"
                    + "})();";

    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final ConcurrentHashMap<String, HttpURLConnection> activeStreams = new ConcurrentHashMap<>();

    @Override
    protected void handleOnDestroy() {
        for (HttpURLConnection conn : activeStreams.values()) {
            try {
                conn.disconnect();
            } catch (Exception ignored) {
            }
        }
        activeStreams.clear();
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
        final boolean followRedirects = call.getData().optBoolean("followRedirects", true);
        final int timeoutMs = Math.max(2000, call.getData().optInt("timeoutMs", 15000));

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(urlStr.trim());
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod(method);
                conn.setInstanceFollowRedirects(followRedirects);
                conn.setConnectTimeout(Math.min(15000, timeoutMs));
                conn.setReadTimeout(timeoutMs);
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
            } catch (Throwable t) {
                Exception err = (t instanceof Exception) ? (Exception) t : new RuntimeException(t);
                call.reject("Native HTTP request failed: " + t.getMessage(), err);
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    /**
     * Streams a cloud drive file download directly to Android cache disk in 64 KB chunks
     * (zero Base64 across the WebView bridge, 64 KB constant RAM regardless of file size),
     * preserving auth cookies across same-drive redirects and computing full MD5, SHA-1,
     * and per-block MD5 slices in a single streaming pass.
     */
    @PluginMethod
    public void downloadToTempFile(PluginCall call) {
        final String startUrl = call.getString("url", "");
        if (startUrl == null || startUrl.trim().isEmpty()) {
            call.reject("Missing url parameter");
            return;
        }
        final Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }

        final JSObject headersObj = call.getObject("headers", new JSObject());
        final String rawDrive = call.getString("driveType", "quark");
        final String driveType = (rawDrive != null ? rawDrive : "quark").toLowerCase(Locale.US);
        final String streamId = call.getString("streamId", "");
        final int rawBlockSize = call.getData().optInt("blockSize", 4 * 1024 * 1024);
        final int blockSize = rawBlockSize >= 256 * 1024 ? rawBlockSize : (4 * 1024 * 1024);
        final int rawTimeout = call.getData().optInt("timeoutMs", 60000);
        final int readTimeoutMs = Math.min(Math.max(15000, rawTimeout), 45000);

        executor.execute(() -> {
            File outFile = null;
            HttpURLConnection conn = null;
            boolean success = false;
            try {
                File transferDir = getCrossTransferTempDir(context);
                sweepStaleTransferFiles(transferDir);

                String baseUa = "";
                String baseReferer = "";
                String baseOrigin = "";
                String activeCookie = "";
                Map<String, String> extraHeaders = new LinkedHashMap<>();

                if (headersObj != null) {
                    Iterator<String> keys = headersObj.keys();
                    while (keys.hasNext()) {
                        String k = keys.next();
                        Object vObj = headersObj.opt(k);
                        if (k == null || vObj == null) continue;
                        String v = String.valueOf(vObj);
                        if ("user-agent".equalsIgnoreCase(k)) {
                            baseUa = v;
                        } else if ("referer".equalsIgnoreCase(k)) {
                            baseReferer = v;
                        } else if ("origin".equalsIgnoreCase(k)) {
                            baseOrigin = v;
                        } else if ("cookie".equalsIgnoreCase(k)) {
                            activeCookie = v;
                        } else {
                            extraHeaders.put(k, v);
                        }
                    }
                }

                String currentUrl = startUrl.trim();
                int status = 0;

                for (int hop = 0; hop <= 6; hop++) {
                    URL parsed = new URL(currentUrl);
                    conn = (HttpURLConnection) parsed.openConnection();
                    if (streamId != null && !streamId.isEmpty()) {
                        activeStreams.put(streamId, conn);
                    }
                    conn.setRequestMethod("GET");
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(readTimeoutMs);
                    conn.setUseCaches(false);
                    conn.setRequestProperty("Accept-Encoding", "identity");

                    if (!baseUa.isEmpty()) {
                        conn.setRequestProperty("User-Agent", baseUa);
                    }
                    for (Map.Entry<String, String> entry : extraHeaders.entrySet()) {
                        conn.setRequestProperty(entry.getKey(), entry.getValue());
                    }
                    if (hop == 0 || isDriveCookieHost(driveType, parsed.getHost())) {
                        if (!activeCookie.isEmpty()) {
                            conn.setRequestProperty("Cookie", activeCookie);
                        }
                        if (!baseReferer.isEmpty()) {
                            conn.setRequestProperty("Referer", baseReferer);
                        }
                        if (!baseOrigin.isEmpty()) {
                            conn.setRequestProperty("Origin", baseOrigin);
                        }
                    }

                    status = conn.getResponseCode();
                    activeCookie = mergeSetCookiesHeader(activeCookie, conn.getHeaderFields());

                    if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        conn = null;
                        if (loc == null || loc.trim().isEmpty()) {
                            break;
                        }
                        currentUrl = new URL(parsed, loc.trim()).toString();
                        continue;
                    }
                    break;
                }

                if (conn == null || status < 200 || status >= 300) {
                    String errSnippet = "";
                    if (conn != null) {
                        try {
                            byte[] errBytes = readAllBytes(conn.getErrorStream(), conn.getContentEncoding());
                            if (errBytes.length > 0) {
                                String txt = new String(errBytes, StandardCharsets.UTF_8).trim();
                                errSnippet = txt.length() > 180 ? txt.substring(0, 180) : txt;
                            }
                        } catch (Exception ignored) {
                        }
                    }
                    JSObject errRet = new JSObject();
                    errRet.put("ok", false);
                    errRet.put("status", status);
                    errRet.put("error", errSnippet.isEmpty() ? ("HTTP " + status) : ("HTTP " + status + ": " + errSnippet));
                    call.resolve(errRet);
                    return;
                }

                long expectedTotalBytes = -1L;
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                        expectedTotalBytes = conn.getContentLengthLong();
                    } else {
                        String cl = conn.getHeaderField("Content-Length");
                        if (cl != null && !cl.trim().isEmpty()) {
                            expectedTotalBytes = Long.parseLong(cl.trim());
                        }
                    }
                } catch (Exception ignored) {
                }

                outFile = new File(
                        transferDir,
                        "ct_" + System.currentTimeMillis() + "_" + UUID.randomUUID().toString().replace("-", "") + ".part"
                );

                MessageDigest fullMd5 = MessageDigest.getInstance("MD5");
                MessageDigest fullSha1 = MessageDigest.getInstance("SHA-1");
                MessageDigest blockMd5 = MessageDigest.getInstance("MD5");
                JSArray blockMd5List = new JSArray();

                long totalDownloaded = 0L;
                int currentBlockBytes = 0;
                long lastProgressEmitMs = 0L;

                InputStream rawIn = conn.getInputStream();
                String encoding = conn.getContentEncoding();
                InputStream in = (encoding != null && encoding.toLowerCase(Locale.US).contains("gzip"))
                        ? new GZIPInputStream(rawIn)
                        : rawIn;

                try (InputStream stream = in; FileOutputStream fos = new FileOutputStream(outFile)) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = stream.read(buf)) != -1) {
                        if (n == 0) continue;
                        fos.write(buf, 0, n);
                        fullMd5.update(buf, 0, n);
                        fullSha1.update(buf, 0, n);
                        totalDownloaded += n;

                        int pos = 0;
                        while (pos < n) {
                            int spaceInBlock = blockSize - currentBlockBytes;
                            int take = Math.min(spaceInBlock, n - pos);
                            blockMd5.update(buf, pos, take);
                            currentBlockBytes += take;
                            pos += take;
                            if (currentBlockBytes == blockSize) {
                                blockMd5List.put(bytesToHex(blockMd5.digest()));
                                blockMd5.reset();
                                currentBlockBytes = 0;
                            }
                        }

                        if (streamId != null && !streamId.isEmpty()) {
                            long nowMs = System.nanoTime() / 1_000_000L;
                            if (nowMs - lastProgressEmitMs >= 380L) {
                                lastProgressEmitMs = nowMs;
                                emitStreamProgress(streamId, "download", totalDownloaded, expectedTotalBytes);
                            }
                        }
                    }
                    fos.flush();
                }

                if (streamId != null && !streamId.isEmpty()) {
                    emitStreamProgress(streamId, "download", totalDownloaded, totalDownloaded);
                }

                if (currentBlockBytes > 0 || totalDownloaded == 0L) {
                    blockMd5List.put(bytesToHex(blockMd5.digest()));
                }

                success = true;
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("status", status);
                ret.put("tempPath", outFile.getAbsolutePath());
                ret.put("sizeBytes", totalDownloaded);
                ret.put("md5", bytesToHex(fullMd5.digest()));
                ret.put("sha1", bytesToHex(fullSha1.digest()));
                ret.put("blockMd5List", blockMd5List);
                call.resolve(ret);
            } catch (Throwable t) {
                Exception err = (t instanceof Exception) ? (Exception) t : new RuntimeException(t);
                call.reject("Native stream download failed: " + t.getMessage(), err);
            } finally {
                if (streamId != null && !streamId.isEmpty()) {
                    activeStreams.remove(streamId);
                }
                if (conn != null) {
                    conn.disconnect();
                }
                if (!success && outFile != null && outFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    outFile.delete();
                }
            }
        });
    }

    /**
     * Streams a byte range [offset, offset + length) directly from the temporary file on disk
     * to a target cloud storage endpoint (raw binary PUT for Quark/UC OSS, or streaming
     * multipart/form-data POST for Baidu PCS superfile2) with fixed-length streaming (64 KB RAM).
     */
    @PluginMethod
    public void uploadTempFileChunk(PluginCall call) {
        final String tempPath = call.getString("tempPath", "");
        final String urlStr = call.getString("url", "");
        if (tempPath == null || tempPath.trim().isEmpty() || urlStr == null || urlStr.trim().isEmpty()) {
            call.reject("Missing tempPath or url parameter");
            return;
        }
        final Context context = getContext();
        if (context == null) {
            call.reject("Context unavailable");
            return;
        }

        final long offset = call.getData().optLong("offset", 0L);
        final int requestedLen = Math.max(0, call.getData().optInt("length", 0));
        final String rawMethod = call.getString("method", "PUT");
        final String method = (rawMethod != null && !rawMethod.trim().isEmpty() ? rawMethod : "PUT").toUpperCase(Locale.US);
        final String rawMode = call.getString("mode", "raw");
        final String mode = (rawMode != null ? rawMode : "raw").toLowerCase(Locale.US);
        final String rawFileName = call.getString("fileName", "chunk.bin");
        final String safeHeaderFileName = (rawFileName != null ? rawFileName : "chunk.bin")
                .replace("\"", "_")
                .replace("\r", "")
                .replace("\n", "");
        final String rawMime = call.getString("mimeType", "application/octet-stream");
        final String mimeType = (rawMime != null && !rawMime.trim().isEmpty()) ? rawMime.trim() : "application/octet-stream";
        final JSObject headersObj = call.getObject("headers", new JSObject());
        final String streamId = call.getString("streamId", "");
        final int rawTimeout = call.getData().optInt("timeoutMs", 60000);
        final int readTimeoutMs = Math.min(Math.max(15000, rawTimeout), 60000);

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                File safeFile = resolveSafeTransferTempFile(context, tempPath);
                if (safeFile == null || !safeFile.isFile()) {
                    call.reject("Temp file not found or invalid path");
                    return;
                }
                long fileLen = safeFile.length();
                if (offset < 0L || offset > fileLen) {
                    call.reject("Invalid chunk offset");
                    return;
                }
                int actualLen = (int) Math.min((long) requestedLen, fileLen - offset);

                URL url = new URL(urlStr.trim());
                conn = (HttpURLConnection) url.openConnection();
                if (streamId != null && !streamId.isEmpty()) {
                    activeStreams.put(streamId, conn);
                }
                conn.setRequestMethod(method);
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(readTimeoutMs);
                conn.setUseCaches(false);
                conn.setDoOutput(true);

                if (headersObj != null) {
                    Iterator<String> keys = headersObj.keys();
                    while (keys.hasNext()) {
                        String k = keys.next();
                        Object v = headersObj.opt(k);
                        if (k == null || v == null) continue;
                        if ("multipart".equals(mode) && "content-type".equalsIgnoreCase(k)) {
                            continue;
                        }
                        conn.setRequestProperty(k, String.valueOf(v));
                    }
                }

                byte[] multipartPrefix = null;
                byte[] multipartSuffix = null;
                if ("multipart".equals(mode)) {
                    String boundary = "----PanlemaBoundary" + System.currentTimeMillis() + UUID.randomUUID().toString().substring(0, 8);
                    conn.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
                    String preStr = "--" + boundary + "\r\n"
                            + "Content-Disposition: form-data; name=\"file\"; filename=\"" + safeHeaderFileName + "\"\r\n"
                            + "Content-Type: " + mimeType + "\r\n\r\n";
                    String sufStr = "\r\n--" + boundary + "--\r\n";
                    multipartPrefix = preStr.getBytes(StandardCharsets.UTF_8);
                    multipartSuffix = sufStr.getBytes(StandardCharsets.UTF_8);
                    long totalBodyLen = (long) multipartPrefix.length + (long) actualLen + (long) multipartSuffix.length;
                    conn.setFixedLengthStreamingMode(totalBodyLen);
                } else {
                    conn.setFixedLengthStreamingMode((long) actualLen);
                }

                try (RandomAccessFile raf = new RandomAccessFile(safeFile, "r");
                     OutputStream os = conn.getOutputStream()) {
                    if (multipartPrefix != null) {
                        os.write(multipartPrefix);
                    }
                    raf.seek(offset);
                    byte[] buf = new byte[65536];
                    int remaining = actualLen;
                    long lastProgressEmitMs = 0L;
                    while (remaining > 0) {
                        int read = raf.read(buf, 0, Math.min(buf.length, remaining));
                        if (read <= 0) break;
                        os.write(buf, 0, read);
                        remaining -= read;

                        if (streamId != null && !streamId.isEmpty()) {
                            long nowMs = System.nanoTime() / 1_000_000L;
                            if (nowMs - lastProgressEmitMs >= 380L) {
                                lastProgressEmitMs = nowMs;
                                emitStreamProgress(streamId, "upload", (long) (actualLen - remaining), (long) actualLen);
                            }
                        }
                    }
                    if (multipartSuffix != null) {
                        os.write(multipartSuffix);
                    }
                    os.flush();
                }

                int status = conn.getResponseCode();
                InputStream respStream = (status >= 200 && status < 400)
                        ? conn.getInputStream()
                        : conn.getErrorStream();
                byte[] respBytes = readAllBytes(respStream, conn.getContentEncoding());

                JSObject respHeaders = new JSObject();
                Map<String, List<String>> headerFields = conn.getHeaderFields();
                if (headerFields != null) {
                    for (Map.Entry<String, List<String>> entry : headerFields.entrySet()) {
                        String hKey = entry.getKey();
                        List<String> hVals = entry.getValue();
                        if (hKey == null || hVals == null || hVals.isEmpty()) continue;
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

                JSObject ret = new JSObject();
                ret.put("ok", status >= 200 && status < 300);
                ret.put("status", status);
                ret.put("headers", respHeaders);
                ret.put("data", new String(respBytes, StandardCharsets.UTF_8));
                call.resolve(ret);
            } catch (Throwable t) {
                Exception err = (t instanceof Exception) ? (Exception) t : new RuntimeException(t);
                call.reject("Native chunk upload failed: " + t.getMessage(), err);
            } finally {
                if (streamId != null && !streamId.isEmpty()) {
                    activeStreams.remove(streamId);
                }
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    /**
     * Deletes a temporary cross-transfer file inside cacheDir/cross_transfer.
     */
    @PluginMethod
    public void deleteTempFile(PluginCall call) {
        final String tempPath = call.getString("tempPath", "");
        final Context context = getContext();
        boolean deleted = false;
        if (context != null && tempPath != null && !tempPath.trim().isEmpty()) {
            File safeFile = resolveSafeTransferTempFile(context, tempPath);
            if (safeFile != null && safeFile.exists()) {
                deleted = safeFile.delete();
            }
        }
        JSObject ret = new JSObject();
        ret.put("deleted", deleted);
        call.resolve(ret);
    }

    /**
     * Immediately disconnects an active native download/upload HttpURLConnection on pause/cancel.
     */
    @PluginMethod
    public void abortStream(PluginCall call) {
        final String streamId = call.getString("streamId", "");
        boolean aborted = false;
        if (streamId != null && !streamId.isEmpty()) {
            HttpURLConnection conn = activeStreams.remove(streamId);
            if (conn != null) {
                try {
                    conn.disconnect();
                } catch (Exception ignored) {
                }
                aborted = true;
            }
        }
        JSObject ret = new JSObject();
        ret.put("aborted", aborted);
        call.resolve(ret);
    }

    /**
     * Opens a native full-screen Dialog + WebView so the user can log into Quark or Baidu
     * directly on a single Android phone and capture full multi-domain cookies automatically.
     */
    @PluginMethod
    public void openLoginWebView(PluginCall call) {
        final String rawProvider = call.getString("provider", "quark");
        final String provider = (rawProvider != null ? rawProvider : "quark").toLowerCase(Locale.US);
        final boolean autoJumpApp = Boolean.TRUE.equals(call.getBoolean("autoJumpApp", false));
        final boolean verifyMode = Boolean.TRUE.equals(call.getBoolean("verifyMode", false));
        final String seedCookie = call.getString("seedCookie", "");
        final Context ctx = getContext();
        final PackageManager pm = ctx != null ? ctx.getPackageManager() : null;
        final BaiduGrantWebTarget baiduTarget = "baidu".equals(provider) ? resolveBaiduGrantWebTarget(pm) : null;

        final String defaultUrl = verifyMode
                ? "https://pan.baidu.com/disk/main"
                : ("baidu".equals(provider)
                        ? buildBaiduWappassLoginUrl(baiduTarget)
                        : "https://pan.quark.cn/");
        final String rawUrl = call.getString("url", null);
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
            final AtomicBoolean triggeredBaiduSsoHop = new AtomicBoolean(false);
            final AtomicBoolean triggeredBaiduPassportFallback = new AtomicBoolean(false);
            final AtomicLong baiduSsoHopAtMs = new AtomicLong(0L);
            final Map<String, String> capturedAuthSnapshot = new LinkedHashMap<>();
            final Handler uiHandler = new Handler(Looper.getMainLooper());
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
            titleView.setText(verifyMode
                    ? "百度网盘删除安全验证"
                    : ("baidu".equals(provider) ? "登录百度网盘" : "登录夸克网盘"));
            titleView.setTextColor(Color.WHITE);
            titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
            titleView.setTypeface(Typeface.DEFAULT_BOLD);

            TextView statusView = new TextView(activity);
            if (verifyMode) {
                statusView.setText("请在下方网页勾任意文件点一次「删除」并完成百度验证码，完成后点右侧「已完成验证」");
            } else if ("baidu".equals(provider) && autoJumpApp && baiduTarget != null && baiduTarget.canJump) {
                statusView.setText("正在唤起" + baiduTarget.appName + "免密授权，点「授权登录」返回即自动绑好");
            } else if ("baidu".equals(provider) && baiduTarget != null && baiduTarget.canJump) {
                statusView.setText("可点下方「" + baiduTarget.buttonLabel + "」一键免密，或直接手机号登录");
            } else {
                statusView.setText("完成登录后将自动识别绑定，也可点右侧「完成授权」");
            }
            statusView.setTextColor(Color.parseColor("#DBEAFE"));
            statusView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);

            titleBox.addView(titleView);
            titleBox.addView(statusView);

            Button saveBtn = new Button(activity);
            saveBtn.setText(verifyMode ? "已完成验证 ✓" : "完成授权");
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
            if (verifyMode) {
                settings.setUserAgentString(DESKTOP_CHROME_UA);
            } else if (defaultUa != null && defaultUa.contains("; wv")) {
                settings.setUserAgentString(defaultUa.replace("; wv", ""));
            }

            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            cookieManager.setAcceptThirdPartyCookies(webView, true);
            if (verifyMode) {
                seedProviderCookies(cookieManager, provider, seedCookie);
            } else {
                clearStaleAuthCookies(cookieManager, provider);
            }
            final Map<String, String> initialResidualCookies = verifyMode
                    ? new LinkedHashMap<>()
                    : collectProviderCookies(provider, null);
            final String initialResidualBduss = initialResidualCookies.get("BDUSS");
            final String initialResidualStoken = initialResidualCookies.get("STOKEN");
            final String initialResidualPus = initialResidualCookies.get("__pus");

            final Runnable checkCookieStatus = () -> {
                if (resolved.get() || verifyMode) return;
                cookieManager.flush();
                String currentUrl = webView.getUrl();
                Map<String, String> merged = collectProviderCookies(provider, currentUrl);

                // Ignore undeletable residual HttpOnly/Secure cookies from before login started until changed
                if ("baidu".equals(provider)
                        && initialResidualBduss != null
                        && !initialResidualBduss.isEmpty()
                        && initialResidualBduss.equals(merged.get("BDUSS"))) {
                    return;
                }
                if ("baidu".equals(provider)
                        && initialResidualStoken != null
                        && !initialResidualStoken.isEmpty()
                        && initialResidualStoken.equals(merged.get("STOKEN"))) {
                    // Force fresh SSO hop instead of accepting stale pre-login HttpOnly STOKEN
                    merged.remove("STOKEN");
                }
                if ("quark".equals(provider)
                        && initialResidualPus != null
                        && !initialResidualPus.isEmpty()
                        && initialResidualPus.equals(merged.get("__pus"))) {
                    return;
                }

                // Preserve fresh BDUSS/PTOKEN snapshot before any SSO redirect so an error hop can never wipe them
                if ("baidu".equals(provider)) {
                    for (String k : new String[]{"BDUSS", "BDUSS_BFESS", "PTOKEN", "PTOKEN_BFESS"}) {
                        if (hasNonEmpty(merged, k)) {
                            capturedAuthSnapshot.put(k, merged.get(k));
                        } else if (capturedAuthSnapshot.containsKey(k)) {
                            merged.put(k, capturedAuthSnapshot.get(k));
                        }
                    }
                }

                boolean matched = hasTargetCookie(merged, targetKeys);
                boolean complete = hasCompleteProviderAuth(provider, merged);

                if ("baidu".equals(provider)
                        && hasNonEmpty(merged, "BDUSS")
                        && !hasNonEmpty(merged, "STOKEN")) {
                    if (triggeredBaiduSsoHop.compareAndSet(false, true)) {
                        baiduSsoHopAtMs.set(System.currentTimeMillis());
                        statusView.setText("✅ 已完成百度授权，正在同步网盘登录态...");
                        statusView.setTextColor(Color.parseColor("#FEF08A"));
                        webView.getSettings().setUserAgentString(DESKTOP_CHROME_UA);
                        // Android login mints PTOKEN on wappass.baidu.com; return_type=5 mints STOKEN@.pan.baidu.com
                        // in 2 hops without emitting BDUSS deletion cookies.
                        webView.loadUrl(
                                "https://wappass.baidu.com/v3/login/api/auth?return_type=5&tpl=netdisk&u="
                                        + Uri.encode("https://pan.baidu.com/disk/main")
                        );
                        return;
                    }
                    long hopStart = baiduSsoHopAtMs.get();
                    long elapsed = hopStart > 0L ? (System.currentTimeMillis() - hopStart) : 0L;
                    if (elapsed >= 4500L && triggeredBaiduPassportFallback.compareAndSet(false, true)) {
                        webView.loadUrl(
                                "https://passport.baidu.com/v3/login/api/auth?return_type=5&tpl=netdisk&u="
                                        + Uri.encode("https://pan.baidu.com/disk/main")
                        );
                        return;
                    }
                    if (elapsed >= 12000L) {
                        complete = true;
                    }
                }

                if (matched) {
                    statusView.setText("✅ 已检测到登录状态，正在自动完成绑定...");
                    statusView.setTextColor(Color.parseColor("#BBF7D0"));
                    saveBtn.setText("保存授权 ✓");
                    saveBtn.setTextColor(Color.WHITE);
                    saveBtn.setBackground(makeRoundedBg(Color.parseColor("#16A34A"), dp(activity, 10)));
                }

                if (complete && resolved.compareAndSet(false, true)) {
                    String cookieStr = serializeCookieMap(merged);
                    JSObject ret = new JSObject();
                    ret.put("success", !cookieStr.isEmpty());
                    ret.put("matched", true);
                    ret.put("cookie", cookieStr);
                    ret.put("provider", provider);
                    call.resolve(ret);
                    dialog.dismiss();
                }
            };

            final ViewTreeObserver.OnWindowFocusChangeListener focusListener = hasFocus -> {
                if (!hasFocus || resolved.get() || !dialog.isShowing()) return;
                if ("baidu".equals(provider)) {
                    try {
                        webView.evaluateJavascript(BAIDU_RESUME_NOTIFY_JS, null);
                    } catch (Exception ignored) {
                    }
                    uiHandler.postDelayed(() -> {
                        if (!resolved.get() && dialog.isShowing()) {
                            try {
                                webView.evaluateJavascript(BAIDU_RESUME_NOTIFY_JS, null);
                            } catch (Exception ignored) {
                            }
                            checkCookieStatus.run();
                        }
                    }, 500);
                }
                checkCookieStatus.run();
            };
            root.getViewTreeObserver().addOnWindowFocusChangeListener(focusListener);

            final Runnable destroyWebView = () -> {
                uiHandler.removeCallbacksAndMessages(null);
                try {
                    if (root.getViewTreeObserver().isAlive()) {
                        root.getViewTreeObserver().removeOnWindowFocusChangeListener(focusListener);
                    }
                } catch (Exception ignored) {
                }
                try {
                    webView.stopLoading();
                    webView.loadUrl("about:blank");
                    webView.destroy();
                } catch (Exception ignored) {
                }
            };

            final Runnable periodicCookiePoll = new Runnable() {
                @Override
                public void run() {
                    if (resolved.get() || !dialog.isShowing()) return;
                    checkCookieStatus.run();
                    if (!resolved.get()) {
                        uiHandler.postDelayed(this, 1000);
                    }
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
                    // Allow official App-jump SSO schemes (including Baidu SAPI openapp://.../passport/grantweb)
                    if (uri != null && isAllowedAuthScheme(scheme)) {
                        String pageUrl = view.getUrl();
                        boolean userTap = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && request.hasGesture();
                        if (userTap || isAuthLoginPage(pageUrl)) {
                            try {
                                Intent extIntent;
                                if ("intent".equalsIgnoreCase(scheme)) {
                                    extIntent = Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME);
                                } else {
                                    extIntent = new Intent(Intent.ACTION_VIEW, uri);
                                    extIntent.addCategory(Intent.CATEGORY_BROWSABLE);
                                }
                                extIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                                activity.startActivity(extIntent);
                            } catch (Exception e) {
                                if ("baidu".equals(provider)) {
                                    statusView.setText("当前百度客户端暂不支持一键唤起，请直接在下方输入手机号或密码登录");
                                    try {
                                        view.evaluateJavascript(
                                                "try{var h=document.querySelector('.top-hint');if(h)h.style.display='none';}catch(e){}",
                                                null
                                        );
                                    } catch (Exception ignored) {
                                    }
                                }
                            }
                        }
                    }
                    return true;
                }

                @Override
                public void onPageFinished(WebView view, String url) {
                    super.onPageFinished(view, url);
                    if ("baidu".equals(provider)
                            && autoJumpApp
                            && baiduTarget != null
                            && baiduTarget.canJump
                            && url != null
                            && url.toLowerCase(Locale.US).contains("wappass.baidu.com")) {
                        try {
                            view.evaluateJavascript(BAIDU_AUTO_JUMP_JS, null);
                        } catch (Exception ignored) {
                        }
                    }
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

            saveBtn.setOnClickListener(v -> {
                cookieManager.flush();
                Map<String, String> merged = collectProviderCookies(provider, webView.getUrl());
                if ("baidu".equals(provider)) {
                    for (Map.Entry<String, String> entry : capturedAuthSnapshot.entrySet()) {
                        if (!hasNonEmpty(merged, entry.getKey())) {
                            merged.put(entry.getKey(), entry.getValue());
                        }
                    }
                }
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
            uiHandler.postDelayed(periodicCookiePoll, 1200);
        });
    }

    /**
     * Checks whether Quark App, Baidu Netdisk App, or Baidu App are installed on this Android phone.
     */
    @PluginMethod
    public void checkInstalledAuthApps(PluginCall call) {
        Context ctx = getContext();
        PackageManager pm = ctx != null ? ctx.getPackageManager() : null;
        boolean hasQuark = isPackageInstalled(pm, "com.quark.browser")
                || isPackageInstalled(pm, "com.quark.clouddrive")
                || isPackageInstalled(pm, "com.quark.ohosbrowser")
                || isPackageInstalled(pm, "com.UCMobile")
                || isPackageInstalled(pm, "com.ucmobile");
        boolean hasBaiduNetdisk = isPackageInstalled(pm, "com.baidu.netdisk");
        boolean hasBaiduApp = isPackageInstalled(pm, "com.baidu.searchbox") || isPackageInstalled(pm, "com.baidu.searchbox.lite");

        JSObject ret = new JSObject();
        ret.put("quark", hasQuark);
        ret.put("baiduNetdisk", hasBaiduNetdisk);
        ret.put("baiduApp", hasBaiduApp);
        call.resolve(ret);
    }

    /**
     * One-tap wake up installed Quark App or Baidu App / Baidu Netdisk App to complete passwordless login.
     */
    @PluginMethod
    public void openAppForAuth(PluginCall call) {
        final String rawProvider = call.getString("provider", "quark");
        final String provider = (rawProvider != null ? rawProvider : "quark").toLowerCase(Locale.US);
        final String qrUrl = call.getString("qrUrl", "");
        final String rawMode = call.getString("mode", "auto");
        final String mode = (rawMode != null ? rawMode : "auto").toLowerCase(Locale.US);
        final String qrDataUrl = call.getString("qrDataUrl", "");

        if (qrUrl == null || qrUrl.trim().isEmpty()) {
            call.reject("Missing qrUrl parameter");
            return;
        }

        final Activity activity = getActivity();
        final Context context = getContext();
        if (activity == null || context == null) {
            call.reject("Activity unavailable");
            return;
        }

        executor.execute(() -> {
            boolean savedToGallery = false;
            if ("scan_gallery".equals(mode) && qrDataUrl != null && !qrDataUrl.trim().isEmpty()) {
                try {
                    String prefix = "baidu".equals(provider) ? "baidu_login_qr_" : "quark_login_qr_";
                    saveImageBytesToGallery(
                            context,
                            Base64.decode(stripDataUrlPrefix(qrDataUrl), Base64.DEFAULT),
                            prefix + System.currentTimeMillis() + ".png",
                            "image/png"
                    );
                    savedToGallery = true;
                } catch (Exception ignored) {
                }
            }

            final boolean finalSavedToGallery = savedToGallery;
            final PackageManager pm = context.getPackageManager();

            activity.runOnUiThread(() -> {
                JSObject ret = new JSObject();

                if ("quark".equals(provider)) {
                    boolean hasQuarkBrowser = isPackageInstalled(pm, "com.quark.browser")
                            || isPackageInstalled(pm, "com.quark.ohosbrowser");
                    boolean hasQuarkCloudDrive = isPackageInstalled(pm, "com.quark.clouddrive");
                    boolean hasUc = isPackageInstalled(pm, "com.UCMobile") || isPackageInstalled(pm, "com.ucmobile");

                    if ("scan_gallery".equals(mode) && (hasQuarkBrowser || hasQuarkCloudDrive || hasUc)) {
                        String pkg = hasQuarkBrowser
                                ? "com.quark.browser"
                                : (hasQuarkCloudDrive ? "com.quark.clouddrive" : "com.UCMobile");
                        if (tryStartLaunchPackage(activity, pm, pkg) || tryStartLaunchPackage(activity, pm, "com.ucmobile")) {
                            ret.put("launched", true);
                            ret.put("installed", true);
                            ret.put("savedToGallery", finalSavedToGallery);
                            ret.put("mode", "scan_gallery");
                            ret.put("appName", "夸克 App");
                            ret.put("message", "已存二维码到相册第 1 张并拉起夸克 App，点搜索框右侧「扫一扫 → 相册」确认后返回即可！");
                            call.resolve(ret);
                            return;
                        }
                    }

                    // Official Quark signed deep-link schemes (qklink:// for com.quark.browser, qkcloudlink:// for com.quark.clouddrive)
                    // Raw https:// ACTION_VIEW intents only wake Quark to its home screen without opening the Broccoli auth page.
                    String confirmUrl = buildQuarkConfirmPageUrl(qrUrl.trim());
                    String encConfirm = Uri.encode(confirmUrl);
                    String encChannel = Uri.encode("kkcloud@product_pcclient_qrcode");

                    Uri qkLinkUri = Uri.parse(
                            "qklink://www.uc.cn/b20b84fd735a8dd3f7541129bacc4e9a?src_pkg=kuake&src_ch="
                                    + encChannel + "&action=open_url&url=" + encConfirm + "&disable_ad_show=1"
                    );
                    Uri ucLinkQuarkUri = Uri.parse(
                            "uclink://www.uc.cn/b20b84fd735a8dd3f7541129bacc4e9a?src_pkg=kuake&src_ch="
                                    + encChannel + "&action=open_url&url=" + encConfirm + "&disable_ad_show=1"
                    );
                    Uri qkCloudLinkUri = Uri.parse(
                            "qkcloudlink://www.uc.cn/d28241335bda4522a538cc12052f89dd?src_ch="
                                    + encChannel + "&action=open_url&url=" + encConfirm + "&disable_ad_show=1"
                    );

                    boolean launchedQuark = false;
                    String launchedName = "夸克 App";

                    if (hasQuarkBrowser) {
                        launchedQuark = tryStartViewUri(activity, qkLinkUri, "com.quark.browser")
                                || tryStartViewUri(activity, qkLinkUri, null)
                                || tryStartViewUri(activity, ucLinkQuarkUri, "com.quark.browser")
                                || tryStartViewUri(activity, ucLinkQuarkUri, null);
                    }
                    if (!launchedQuark && hasQuarkCloudDrive) {
                        launchedQuark = tryStartViewUri(activity, qkCloudLinkUri, "com.quark.clouddrive")
                                || tryStartViewUri(activity, qkCloudLinkUri, null);
                        if (launchedQuark) {
                            launchedName = "夸克网盘 App";
                        }
                    }
                    if (!launchedQuark) {
                        // Even if PackageManager visibility was restricted on a custom ROM, try dispatching the schemes directly
                        launchedQuark = tryStartViewUri(activity, qkLinkUri, null)
                                || tryStartViewUri(activity, qkCloudLinkUri, null)
                                || tryStartViewUri(activity, ucLinkQuarkUri, null);
                    }

                    if (launchedQuark) {
                        ret.put("launched", true);
                        ret.put("installed", true);
                        ret.put("mode", "direct_confirm");
                        ret.put("appName", launchedName);
                        ret.put("message", "已拉起" + launchedName + "登录确认页，点击「确认登录」后切回盘了嘛即可自动绑好！");
                        call.resolve(ret);
                        return;
                    }

                    ret.put("launched", false);
                    ret.put("installed", false);
                    ret.put("mode", "not_installed");
                    ret.put("appName", "夸克 App");
                    ret.put("message", "未检测到本机安装夸克 App，正在打开应用内网页登录");
                    call.resolve(ret);
                    return;
                }

                // Baidu provider
                BaiduGrantWebTarget baiduTarget = resolveBaiduGrantWebTarget(pm);
                boolean hasBaiduApp = isPackageInstalled(pm, "com.baidu.searchbox")
                        || isPackageInstalled(pm, "com.baidu.searchbox.lite");
                boolean hasBaiduNetdisk = isPackageInstalled(pm, "com.baidu.netdisk");

                if ("scan_gallery".equals(mode)) {
                    boolean opened = tryStartViewUri(activity, Uri.parse("bdnetdisk://"), null)
                            || tryStartLaunchPackage(activity, pm, "com.baidu.netdisk")
                            || tryStartViewUri(activity, Uri.parse("baiduboxapp://"), null)
                            || tryStartLaunchPackage(activity, pm, "com.baidu.searchbox")
                            || tryStartLaunchPackage(activity, pm, "com.baidu.searchbox.lite");
                    String scanApp = hasBaiduNetdisk ? "百度网盘 App" : "百度 App";
                    ret.put("launched", opened);
                    ret.put("installed", hasBaiduNetdisk || hasBaiduApp);
                    ret.put("savedToGallery", finalSavedToGallery);
                    ret.put("mode", opened ? "scan_gallery" : "not_installed");
                    ret.put("appName", scanApp);
                    ret.put("message", opened
                            ? "二维码已存到相册第 1 张并拉起" + scanApp + "，点「扫一扫 → 相册」确认后返回即可！"
                            : "二维码已存到相册，未检测到本机安装百度网盘或百度 App");
                    call.resolve(ret);
                    return;
                }

                // Official Baidu SAPI GrantWebActivity (openapp://<pkg>/passport/grantweb) SSO via openLoginWebView
                // Avoids baiduboxapp:// easybrowse opening /wp/?qrlogin without SAPI QR context ("系统错误")!
                if (baiduTarget.canJump) {
                    ret.put("launched", false);
                    ret.put("installed", true);
                    ret.put("mode", "use_webview_sso");
                    ret.put("appName", baiduTarget.appName);
                    ret.put("message", "正在唤起" + baiduTarget.appName + "免密授权...");
                    call.resolve(ret);
                    return;
                }

                ret.put("launched", false);
                ret.put("installed", false);
                ret.put("mode", "not_installed");
                ret.put("appName", "百度网盘 App");
                ret.put("message", "未检测到本机安装百度网盘或百度 App，正在打开官方网页登录");
                call.resolve(ret);
            });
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
                JSObject ret = saveImageBytesToGallery(context, imageBytes, safeName, mimeType);
                call.resolve(ret);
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

    private void emitStreamProgress(String streamId, String phase, long loadedBytes, long totalBytes) {
        try {
            JSObject prog = new JSObject();
            prog.put("streamId", streamId);
            prog.put("phase", phase);
            prog.put("loadedBytes", loadedBytes);
            prog.put("totalBytes", totalBytes);
            notifyListeners("streamProgress", prog);
        } catch (Throwable ignored) {
        }
    }

    private static File getCrossTransferTempDir(Context context) {
        File dir = new File(context.getCacheDir(), "cross_transfer");
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    private static File resolveSafeTransferTempFile(Context context, String rawPath) {
        try {
            File baseDir = getCrossTransferTempDir(context).getCanonicalFile();
            File candidate = new File(rawPath.trim()).getCanonicalFile();
            String basePrefix = baseDir.getPath() + File.separator;
            if (candidate.getPath().startsWith(basePrefix)) {
                return candidate;
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private static void sweepStaleTransferFiles(File transferDir) {
        try {
            File[] files = transferDir.listFiles();
            if (files == null) return;
            long cutoff = System.currentTimeMillis() - 2L * 3600L * 1000L;
            for (File f : files) {
                if (f != null && f.isFile() && f.lastModified() < cutoff) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
        } catch (Exception ignored) {
        }
    }

    private static boolean isDriveCookieHost(String driveType, String rawHost) {
        if (rawHost == null || rawHost.isEmpty()) return false;
        String host = rawHost.toLowerCase(Locale.US);
        if ("quark".equals(driveType)) {
            return "quark.cn".equals(host) || host.endsWith(".quark.cn");
        }
        if ("uc".equals(driveType)) {
            return "uc.cn".equals(host) || host.endsWith(".uc.cn");
        }
        if ("baidu".equals(driveType)) {
            return "baidu.com".equals(host)
                    || host.endsWith(".baidu.com")
                    || "baidupcs.com".equals(host)
                    || host.endsWith(".baidupcs.com");
        }
        return false;
    }

    private static String mergeSetCookiesHeader(String baseCookie, Map<String, List<String>> headerFields) {
        if (headerFields == null || headerFields.isEmpty()) return baseCookie;
        List<String> lines = new ArrayList<>();
        for (Map.Entry<String, List<String>> entry : headerFields.entrySet()) {
            if ("set-cookie".equalsIgnoreCase(entry.getKey()) && entry.getValue() != null) {
                lines.addAll(entry.getValue());
            }
        }
        if (lines.isEmpty()) return baseCookie;

        Map<String, String> jar = new LinkedHashMap<>();
        if (baseCookie != null && !baseCookie.isEmpty()) {
            for (String seg : baseCookie.split(";")) {
                int idx = seg.indexOf('=');
                if (idx > 0) {
                    String k = seg.substring(0, idx).trim();
                    String v = seg.substring(idx + 1).trim();
                    if (!k.isEmpty()) jar.put(k, v);
                }
            }
        }
        for (String line : lines) {
            if (line == null || line.isEmpty()) continue;
            String first = line.split(";", 2)[0];
            int idx = first.indexOf('=');
            if (idx > 0) {
                String k = first.substring(0, idx).trim();
                String v = first.substring(idx + 1).trim();
                if (!k.isEmpty() && !v.isEmpty()) {
                    jar.put(k, v);
                }
            }
        }
        return serializeCookieMap(jar);
    }

    private static String bytesToHex(byte[] bytes) {
        char[] hexChars = "0123456789abcdef".toCharArray();
        char[] out = new char[bytes.length * 2];
        for (int j = 0; j < bytes.length; j++) {
            int v = bytes[j] & 0xFF;
            out[j * 2] = hexChars[v >>> 4];
            out[j * 2 + 1] = hexChars[v & 0x0F];
        }
        return new String(out);
    }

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

    private static final class BaiduGrantWebTarget {
        final boolean canJump;
        final String authApp;
        final String appScheme;
        final String appName;
        final String buttonLabel;

        BaiduGrantWebTarget(boolean canJump, String authApp, String appScheme, String appName, String buttonLabel) {
            this.canJump = canJump;
            this.authApp = authApp;
            this.appScheme = appScheme;
            this.appName = appName;
            this.buttonLabel = buttonLabel;
        }
    }

    private static BaiduGrantWebTarget resolveBaiduGrantWebTarget(PackageManager pm) {
        if (canResolveGrantWebHost(pm, "com.baidu.netdisk")) {
            return new BaiduGrantWebTarget(true, "netDisk", "com.baidu.netdisk", "百度网盘 App", "百度网盘登录");
        }
        if (canResolveGrantWebHost(pm, "bdnetdisk")) {
            return new BaiduGrantWebTarget(true, "netDisk", "bdnetdisk", "百度网盘 App", "百度网盘登录");
        }
        if (canResolveGrantWebHost(pm, "com.baidu.searchbox")) {
            return new BaiduGrantWebTarget(true, "baidu", "com.baidu.searchbox", "百度 App", "百度登录");
        }
        if (canResolveGrantWebHost(pm, "baiduboxapp")) {
            return new BaiduGrantWebTarget(true, "baidu", "baiduboxapp", "百度 App", "百度登录");
        }
        if (canResolveGrantWebHost(pm, "com.baidu.searchbox.lite")) {
            return new BaiduGrantWebTarget(true, "baidu", "com.baidu.searchbox.lite", "百度极速版 App", "百度登录");
        }
        if (canResolveGrantWebHost(pm, "baiduboxlite")) {
            return new BaiduGrantWebTarget(true, "baidu", "baiduboxlite", "百度极速版 App", "百度登录");
        }
        if (isPackageInstalled(pm, "com.baidu.netdisk")) {
            return new BaiduGrantWebTarget(true, "netDisk", "com.baidu.netdisk", "百度网盘 App", "百度网盘登录");
        }
        if (isPackageInstalled(pm, "com.baidu.searchbox")) {
            return new BaiduGrantWebTarget(true, "baidu", "com.baidu.searchbox", "百度 App", "百度登录");
        }
        if (isPackageInstalled(pm, "com.baidu.searchbox.lite")) {
            return new BaiduGrantWebTarget(true, "baidu", "com.baidu.searchbox.lite", "百度极速版 App", "百度登录");
        }
        return new BaiduGrantWebTarget(false, "", "", "百度网盘", "");
    }

    private static boolean canResolveGrantWebHost(PackageManager pm, String host) {
        if (pm == null || host == null || host.isEmpty()) return false;
        try {
            Intent intent = new Intent(
                    Intent.ACTION_VIEW,
                    Uri.parse("openapp://" + host + "/passport/grantweb")
            );
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            return intent.resolveActivity(pm) != null;
        } catch (Exception e) {
            return false;
        }
    }

    private static String buildBaiduWappassLoginUrl(BaiduGrantWebTarget target) {
        String redirectU = Uri.encode("https://pan.baidu.com/disk/main");
        if (target != null && target.canJump) {
            return "https://wappass.baidu.com/passport/?login&tpl=netdisk"
                    + "&authApp=" + Uri.encode(target.authApp)
                    + "&appScheme=" + Uri.encode(target.appScheme)
                    + "&force=true&authsite=1&overseas=1&smsLoginLink=1&display=mobile"
                    + "&u=" + redirectU;
        }
        return "https://wappass.baidu.com/passport/?login&tpl=netdisk"
                + "&authsite=1&overseas=1&smsLoginLink=1&display=mobile"
                + "&u=" + redirectU;
    }

    private static void seedProviderCookies(CookieManager cm, String provider, String rawCookie) {
        if (cm == null || rawCookie == null || rawCookie.trim().isEmpty()) return;
        try {
            for (String seg : rawCookie.split(";")) {
                int eq = seg.indexOf('=');
                if (eq <= 0) continue;
                String k = seg.substring(0, eq).trim();
                String v = seg.substring(eq + 1).trim();
                if (k.isEmpty() || v.isEmpty()) continue;
                if ("baidu".equals(provider)) {
                    if ("STOKEN".equalsIgnoreCase(k) || "STOKEN_BFESS".equalsIgnoreCase(k)
                            || "PANPSC".equalsIgnoreCase(k) || "csrfToken".equalsIgnoreCase(k)) {
                        cm.setCookie("https://pan.baidu.com", k + "=" + v + "; Domain=.pan.baidu.com; Path=/; Secure");
                        cm.setCookie("https://pan.baidu.com", k + "=" + v + "; Domain=pan.baidu.com; Path=/; Secure");
                    } else if ("PTOKEN".equalsIgnoreCase(k) || "PTOKEN_BFESS".equalsIgnoreCase(k)) {
                        cm.setCookie("https://passport.baidu.com", k + "=" + v + "; Domain=.passport.baidu.com; Path=/; Secure");
                        cm.setCookie("https://passport.baidu.com", k + "=" + v + "; Domain=passport.baidu.com; Path=/; Secure");
                        cm.setCookie("https://wappass.baidu.com", k + "=" + v + "; Domain=.wappass.baidu.com; Path=/; Secure");
                        cm.setCookie("https://baidu.com", k + "=" + v + "; Domain=.baidu.com; Path=/; Secure");
                    } else {
                        cm.setCookie("https://baidu.com", k + "=" + v + "; Domain=.baidu.com; Path=/; Secure");
                        cm.setCookie("https://pan.baidu.com", k + "=" + v + "; Path=/; Secure");
                    }
                } else {
                    cm.setCookie("https://quark.cn", k + "=" + v + "; Domain=.quark.cn; Path=/; Secure");
                    cm.setCookie("https://pan.quark.cn", k + "=" + v + "; Path=/; Secure");
                }
            }
            cm.flush();
        } catch (Exception ignored) {
        }
    }

    private static void clearStaleAuthCookies(CookieManager cm, String provider) {
        if (cm == null) return;
        try {
            if ("baidu".equals(provider)) {
                String[] keys = new String[]{"BDUSS", "BDUSS_BFESS", "STOKEN", "PTOKEN"};
                cm.setCookie("https://baidu.com", "BDUSS=; Domain=.baidu.com; Path=/; Max-Age=0");
                cm.setCookie("https://baidu.com", "BDUSS_BFESS=; Domain=.baidu.com; Path=/; Max-Age=0");
                String[] hosts = new String[]{
                        "https://baidu.com",
                        "https://passport.baidu.com",
                        "https://wappass.baidu.com",
                        "https://pan.baidu.com",
                        "https://yun.baidu.com"
                };
                for (String h : hosts) {
                    String hostOnly = Uri.parse(h).getHost();
                    for (String k : keys) {
                        cm.setCookie(h, k + "=; Path=/; Max-Age=0");
                        cm.setCookie(h, k + "=; Path=/; Max-Age=0; Secure");
                        if (hostOnly != null) {
                            cm.setCookie(h, k + "=; Domain=" + hostOnly + "; Path=/; Max-Age=0");
                            cm.setCookie(h, k + "=; Domain=" + hostOnly + "; Path=/; Max-Age=0; Secure");
                            cm.setCookie(h, k + "=; Domain=." + hostOnly + "; Path=/; Max-Age=0");
                            cm.setCookie(h, k + "=; Domain=." + hostOnly + "; Path=/; Max-Age=0; Secure");
                        }
                    }
                }
            } else {
                String[] keys = new String[]{"__pus", "__puus", "__kps"};
                cm.setCookie("https://quark.cn", "__pus=; Domain=.quark.cn; Path=/; Max-Age=0");
                cm.setCookie("https://quark.cn", "__puus=; Domain=.quark.cn; Path=/; Max-Age=0");
                cm.setCookie("https://quark.cn", "__kps=; Domain=.quark.cn; Path=/; Max-Age=0");
                String[] hosts = new String[]{
                        "https://quark.cn",
                        "https://uop.quark.cn",
                        "https://pan.quark.cn",
                        "https://drive-pc.quark.cn"
                };
                for (String h : hosts) {
                    String hostOnly = Uri.parse(h).getHost();
                    for (String k : keys) {
                        cm.setCookie(h, k + "=; Path=/; Max-Age=0");
                        cm.setCookie(h, k + "=; Path=/; Max-Age=0; Secure");
                        if (hostOnly != null) {
                            cm.setCookie(h, k + "=; Domain=" + hostOnly + "; Path=/; Max-Age=0");
                            cm.setCookie(h, k + "=; Domain=" + hostOnly + "; Path=/; Max-Age=0; Secure");
                            cm.setCookie(h, k + "=; Domain=." + hostOnly + "; Path=/; Max-Age=0");
                            cm.setCookie(h, k + "=; Domain=." + hostOnly + "; Path=/; Max-Age=0; Secure");
                        }
                    }
                }
            }
            cm.flush();
        } catch (Exception ignored) {
        }
    }

    private static Map<String, String> collectProviderCookies(String provider, String currentUrl) {
        CookieManager cm = CookieManager.getInstance();
        Map<String, String> merged = new LinkedHashMap<>();
        if ("baidu".equals(provider)) {
            // Read root & passport cookies WITHOUT accepting passport/wappass host-scoped STOKEN
            List<String> passportUrls = new ArrayList<>();
            passportUrls.add("https://baidu.com");
            passportUrls.add("https://passport.baidu.com");
            passportUrls.add("https://passport.baidu.com/v2/");
            passportUrls.add("https://passport.baidu.com/v3/");
            passportUrls.add("https://passport.baidu.com/v3/login/");
            passportUrls.add("https://passport.baidu.com/v3/login/api/auth");
            passportUrls.add("https://wappass.baidu.com");
            passportUrls.add("https://wappass.baidu.com/passport/");
            passportUrls.add("https://wappass.baidu.com/v2/");
            passportUrls.add("https://wappass.baidu.com/v3/");
            passportUrls.add("https://wappass.baidu.com/v3/login/");
            passportUrls.add("https://wappass.baidu.com/v3/login/api/auth");
            if (currentUrl != null && currentUrl.startsWith("http")) {
                String lower = currentUrl.toLowerCase(Locale.US);
                if (!lower.contains("pan.baidu.com") && !lower.contains("yun.baidu.com")) {
                    passportUrls.add(currentUrl);
                }
            }
            readCookiesFromUrls(cm, passportUrls, merged, true);

            // Read pan.baidu.com / yun.baidu.com cookies INCLUDING pan.baidu.com's own STOKEN
            List<String> panUrls = new ArrayList<>();
            panUrls.add("https://yun.baidu.com");
            panUrls.add("https://pan.baidu.com");
            panUrls.add("https://pan.baidu.com/disk/home");
            panUrls.add("https://pan.baidu.com/disk/main");
            if (currentUrl != null && currentUrl.startsWith("http")) {
                String lower = currentUrl.toLowerCase(Locale.US);
                if (lower.contains("pan.baidu.com") || lower.contains("yun.baidu.com")) {
                    panUrls.add(currentUrl);
                }
            }
            readCookiesFromUrls(cm, panUrls, merged, false);
            return merged;
        }

        List<String> urls = new ArrayList<>();
        urls.add("https://quark.cn");
        urls.add("https://uop.quark.cn");
        urls.add("https://pan.quark.cn");
        urls.add("https://drive-pc.quark.cn");
        if (currentUrl != null && currentUrl.startsWith("http")) {
            urls.add(currentUrl);
        }
        readCookiesFromUrls(cm, urls, merged, false);
        return merged;
    }

    private static void readCookiesFromUrls(
            CookieManager cm,
            List<String> urls,
            Map<String, String> merged,
            boolean skipStoken
    ) {
        for (String u : urls) {
            String raw = cm.getCookie(u);
            if (raw == null || raw.trim().isEmpty()) continue;
            String[] parts = raw.split(";");
            for (String p : parts) {
                int eq = p.indexOf('=');
                if (eq <= 0) continue;
                String k = p.substring(0, eq).trim();
                String v = p.substring(eq + 1).trim();
                if (k.isEmpty() || v.isEmpty()) continue;
                if (skipStoken && ("STOKEN".equalsIgnoreCase(k) || "STOKEN_BFESS".equalsIgnoreCase(k))) continue;
                merged.put(k, v);
            }
        }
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

    private static boolean hasNonEmpty(Map<String, String> cookies, String key) {
        String val = cookies.get(key);
        return val != null && !val.trim().isEmpty();
    }

    private static boolean hasCompleteProviderAuth(String provider, Map<String, String> cookies) {
        if ("baidu".equals(provider)) {
            return hasNonEmpty(cookies, "BDUSS") && hasNonEmpty(cookies, "STOKEN");
        }
        return hasNonEmpty(cookies, "__pus") && (hasNonEmpty(cookies, "__puus") || hasNonEmpty(cookies, "__kps"));
    }

    private static boolean isAllowedAuthScheme(String scheme) {
        if (scheme == null) return false;
        String s = scheme.toLowerCase(Locale.US);
        return "intent".equals(s)
                || "openapp".equals(s)
                || "qklink".equals(s)
                || "qkcloudlink".equals(s)
                || "uclink".equals(s)
                || "bdnetdisk".equals(s)
                || "baiduyun".equals(s)
                || "baidunetdisk".equals(s)
                || "baiduboxapp".equals(s)
                || "quark".equals(s)
                || "ucweb".equals(s);
    }

    private static String buildQuarkConfirmPageUrl(String rawQrUrl) {
        try {
            Uri parsed = Uri.parse(rawQrUrl);
            String token = parsed.getQueryParameter("token");
            String clientId = parsed.getQueryParameter("client_id");
            if (token != null && !token.trim().isEmpty()) {
                String cid = (clientId != null && !clientId.trim().isEmpty()) ? clientId.trim() : "532";
                return "https://b.quark.cn/apps/DuJrlezmS/routes/EATJRLSvv"
                        + "?uc_param_str=dsdnfrpfbivesscpgimibtbmnijblauputogpintnwktprchmt"
                        + "&token=" + Uri.encode(token.trim())
                        + "&client_id=" + Uri.encode(cid)
                        + "&ssb=weblogin"
                        + "&uc_biz_str=" + Uri.encode("S:custom|OPT:SAREA@0|OPT:IMMERSIVE@1|OPT:BACK_BTN_STYLE@0");
            }
        } catch (Exception ignored) {
        }
        return rawQrUrl;
    }

    private static boolean isAuthLoginPage(String pageUrl) {
        if (pageUrl == null) return true;
        String u = pageUrl.toLowerCase(Locale.US);
        return u.contains("wappass.baidu.com")
                || u.contains("passport.baidu.com")
                || u.contains("uop.quark.cn")
                || u.contains("b.quark.cn")
                || u.contains("su.quark.cn");
    }

    private static boolean isPackageInstalled(PackageManager pm, String pkg) {
        if (pm == null || pkg == null || pkg.isEmpty()) return false;
        try {
            pm.getPackageInfo(pkg, 0);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean tryStartViewUri(Activity activity, Uri uri, String targetPackage) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            if (targetPackage != null && !targetPackage.isEmpty()) {
                intent.setPackage(targetPackage);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(intent);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean tryStartLaunchPackage(Activity activity, PackageManager pm, String pkg) {
        try {
            if (pm == null) return false;
            Intent launch = pm.getLaunchIntentForPackage(pkg);
            if (launch == null) return false;
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(launch);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static JSObject saveImageBytesToGallery(
            Context context,
            byte[] imageBytes,
            String safeName,
            String mimeType
    ) throws IOException {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Images.Media.DISPLAY_NAME, safeName);
            values.put(MediaStore.Images.Media.MIME_TYPE, mimeType);
            values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Panlema");
            values.put(MediaStore.Images.Media.IS_PENDING, 1);

            ContentResolver resolver = context.getContentResolver();
            Uri uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
            if (uri == null) {
                throw new IOException("Failed to create MediaStore entry");
            }
            try (OutputStream out = resolver.openOutputStream(uri)) {
                if (out == null) {
                    throw new IOException("Failed to open output stream");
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
            return ret;
        }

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
        return ret;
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
