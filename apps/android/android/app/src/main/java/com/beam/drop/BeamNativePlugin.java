package com.beam.drop;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.util.Size;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import android.os.ParcelFileDescriptor;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "BeamNative",
    permissions = {
        @Permission(alias = "camera", strings = { Manifest.permission.CAMERA })
    }
)
public class BeamNativePlugin extends Plugin {
    private static final int UDP_PORT = 48481;
    private static final int HTTP_BASE_PORT = 4849;
    private static final int BUFFER_SIZE = 128 * 1024;

    private static BeamNativePlugin activeInstance = null;

    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final ExecutorService deckUdpExecutor = Executors.newSingleThreadExecutor();
    private final String lanToken = UUID.randomUUID().toString().replace("-", "").substring(0, 20);
    private final Map<String, JSObject> lanPeers = new ConcurrentHashMap<>();
    private final Map<String, OutboxItem> outboxOffers = new ConcurrentHashMap<>();
    private final Map<String, CastMediaEntry> castMediaMap = new ConcurrentHashMap<>();
    private final Map<String, Runnable> activeAborts = new ConcurrentHashMap<>();

    private static final class CastMediaEntry {
        final String id;
        final String uriStr;
        final String title;
        final long size;
        final String mimeType;

        CastMediaEntry(String id, String uriStr, String title, long size, String mimeType) {
            this.id = id;
            this.uriStr = uriStr;
            this.title = title;
            this.size = size;
            this.mimeType = mimeType;
        }
    }

    private static final class OutboxItem {
        final String transferId;
        final String uriStr;
        final String fileName;
        final long fileSize;
        final String targetDeviceId;
        final String peerId;
        final String peerName;
        final long createdAt;

        OutboxItem(String transferId, String uriStr, String fileName, long fileSize,
                   String targetDeviceId, String peerId, String peerName, long createdAt) {
            this.transferId = transferId;
            this.uriStr = uriStr;
            this.fileName = fileName;
            this.fileSize = fileSize;
            this.targetDeviceId = targetDeviceId;
            this.peerId = peerId;
            this.peerName = peerName;
            this.createdAt = createdAt;
        }
    }

    private volatile boolean running = false;
    private File pendingScanFile = null;
    private volatile int httpPort = HTTP_BASE_PORT;
    private volatile String deviceId = "";
    private volatile String deviceName = "Android Device";
    private volatile String deviceKind = "android";
    private volatile String roomCode = "";
    private volatile boolean autoAcceptPaired = true;

    private ServerSocket httpServer = null;
    private DatagramSocket udpSocket = null;
    private WifiManager.MulticastLock multicastLock = null;

    @Override
    public void load() {
        super.load();
        activeInstance = this;
    }

    @Override
    protected void handleOnDestroy() {
        stopLanThreads();
        super.handleOnDestroy();
    }

    public static void emitShare(JSObject bundle) {
        if (activeInstance == null) return;
        activeInstance.notifyListeners("beamShare", bundle);
    }

    private void emitProgress(JSObject item) {
        notifyListeners("beamProgress", item);
    }

    private void emitPeers() {
        JSArray arr = new JSArray();
        for (JSObject p : lanPeers.values()) {
            arr.put(p);
        }
        JSObject wrapper = new JSObject();
        wrapper.put("peers", arr);
        notifyListeners("beamLanPeers", wrapper);
    }

    private boolean isSkippedAndroidInterface(String ifName) {
        String lower = ifName != null ? ifName.toLowerCase(Locale.US) : "";
        return lower.startsWith("rmnet") || lower.startsWith("ccmni")
                || lower.startsWith("tun") || lower.startsWith("ppp") || lower.startsWith("dummy");
    }

    private boolean isPreferredWifiOrHotspot(String ifName) {
        String lower = ifName != null ? ifName.toLowerCase(Locale.US) : "";
        return lower.startsWith("wlan") || lower.startsWith("ap")
                || lower.startsWith("swlan") || lower.startsWith("softap")
                || lower.startsWith("wifi") || lower.startsWith("rndis") || lower.startsWith("eth");
    }

    private String getLocalIpv4() {
        String fallback = null;
        try {
            for (NetworkInterface nif : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!nif.isUp() || nif.isLoopback() || isSkippedAndroidInterface(nif.getName())) continue;
                boolean preferred = isPreferredWifiOrHotspot(nif.getName());
                for (InetAddress addr : Collections.list(nif.getInetAddresses())) {
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress() && addr.isSiteLocalAddress()) {
                        if (preferred) return addr.getHostAddress();
                        if (fallback == null) fallback = addr.getHostAddress();
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return fallback != null ? fallback : "127.0.0.1";
    }

    private String getLanUrl() {
        return "http://" + getLocalIpv4() + ":" + httpPort;
    }

    @PluginMethod
    public void startLanServices(PluginCall call) {
        deviceId = call.getString("deviceId", "");
        deviceName = call.getString("name", "Android");
        deviceKind = call.getString("kind", "android");
        roomCode = call.getString("roomCode", "");
        autoAcceptPaired = Boolean.TRUE.equals(call.getBoolean("autoAcceptPaired", true));

        if (!running) {
            running = true;
            startHttpServer();
            startUdpDiscovery();
        }

        JSObject res = new JSObject();
        res.put("lanUrl", getLanUrl());
        res.put("loopbackUrl", "http://127.0.0.1:" + httpPort);
        res.put("lanToken", lanToken);
        call.resolve(res);
    }

    @PluginMethod
    public void updateIdentity(PluginCall call) {
        deviceId = call.getString("deviceId", deviceId);
        deviceName = call.getString("name", deviceName);
        deviceKind = call.getString("kind", deviceKind);
        roomCode = call.getString("roomCode", roomCode);
        autoAcceptPaired = Boolean.TRUE.equals(call.getBoolean("autoAcceptPaired", true));
        call.resolve();
    }

    @PluginMethod
    public void consumePendingShare(PluginCall call) {
        JSObject share = MainActivity.consumePendingShare();
        JSObject res = new JSObject();
        if (share != null) res.put("share", share);
        call.resolve(res);
    }

    @PluginMethod
    public void readClipboard(PluginCall call) {
        Activity act = getActivity();
        if (act == null) {
            JSObject res = new JSObject();
            res.put("text", "");
            call.resolve(res);
            return;
        }
        act.runOnUiThread(() -> {
            String out = "";
            try {
                ClipboardManager cm = (ClipboardManager) act.getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null && cm.hasPrimaryClip() && cm.getPrimaryClip() != null
                        && cm.getPrimaryClip().getItemCount() > 0) {
                    CharSequence cs = cm.getPrimaryClip().getItemAt(0).coerceToText(act);
                    if (cs != null) out = cs.toString();
                }
            } catch (Exception ignored) {
            }
            JSObject res = new JSObject();
            res.put("text", out);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void writeClipboard(PluginCall call) {
        String text = call.getString("text", "");
        Activity act = getActivity();
        if (act != null && text != null) {
            act.runOnUiThread(() -> {
                try {
                    ClipboardManager cm = (ClipboardManager) act.getSystemService(Context.CLIPBOARD_SERVICE);
                    if (cm != null) {
                        cm.setPrimaryClip(ClipData.newPlainText("Beam", text));
                    }
                } catch (Exception ignored) {
                }
                call.resolve();
            });
        } else {
            call.resolve();
        }
    }

    @PluginMethod
    public void ensureCameraPermission(PluginCall call) {
        if (getPermissionState("camera") == PermissionState.GRANTED) {
            call.resolve(new JSObject().put("granted", true));
        } else {
            requestPermissionForAlias("camera", call, "cameraPermsCallback");
        }
    }

    @PermissionCallback
    private void cameraPermsCallback(PluginCall call) {
        boolean granted = getPermissionState("camera") == PermissionState.GRANTED;
        call.resolve(new JSObject().put("granted", granted));
    }

    @PluginMethod
    public void captureDocumentPhoto(PluginCall call) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            call.resolve(new JSObject().put("ok", false).put("error", "Camera permission required"));
            return;
        }
        try {
            File scansDir = new File(getContext().getCacheDir(), "beam_scans");
            if (!scansDir.exists()) scansDir.mkdirs();
            pendingScanFile = new File(scansDir, "scan_" + System.currentTimeMillis() + ".jpg");
            Uri photoUri = FileProvider.getUriForFile(
                    getContext(),
                    getContext().getPackageName() + ".fileprovider",
                    pendingScanFile);
            Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            intent.putExtra(MediaStore.EXTRA_OUTPUT, photoUri);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            startActivityForResult(call, intent, "handleCaptureDocResult");
        } catch (Exception e) {
            call.resolve(new JSObject().put("ok", false).put("error", e.getMessage()));
        }
    }

    @ActivityCallback
    private void handleCaptureDocResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || pendingScanFile == null || !pendingScanFile.exists()) {
            call.resolve(new JSObject().put("ok", false));
            return;
        }
        File captured = pendingScanFile;
        pendingScanFile = null;
        executor.execute(() -> {
            try {
                String dataUrl = decodeFileToMaxDataUrl(captured.getAbsolutePath(), 2048);
                try {
                    captured.delete();
                } catch (Exception ignored) {
                }
                if (dataUrl != null) {
                    call.resolve(new JSObject().put("ok", true).put("dataUrl", dataUrl));
                } else {
                    call.resolve(new JSObject().put("ok", false).put("error", "Decode failed"));
                }
            } catch (Exception e) {
                call.resolve(new JSObject().put("ok", false).put("error", e.getMessage()));
            }
        });
    }

    private String decodeFileToMaxDataUrl(String filePath, int maxSide) {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeFile(filePath, bounds);
        int sample = 1;
        int w = bounds.outWidth;
        int h = bounds.outHeight;
        while ((w / sample) > maxSide || (h / sample) > maxSide) {
            sample *= 2;
        }
        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inSampleSize = sample;
        Bitmap bmp = BitmapFactory.decodeFile(filePath, opts);
        if (bmp == null) return null;
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        bmp.compress(Bitmap.CompressFormat.JPEG, 90, baos);
        bmp.recycle();
        return "data:image/jpeg;base64," + Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
    }

    @PluginMethod
    public void pickScanImages(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("image/*");
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivityForResult(call, intent, "handlePickScanImagesResult");
    }

    @ActivityCallback
    private void handlePickScanImagesResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSArray dataUrls = new JSArray();
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            executor.execute(() -> {
                ContentResolver cr = getContext().getContentResolver();
                ClipData clip = data.getClipData();
                if (clip != null) {
                    for (int i = 0; i < clip.getItemCount(); i++) {
                        Uri u = clip.getItemAt(i).getUri();
                        if (u != null) {
                            String d = decodeUriToMaxDataUrl(cr, u, 2048);
                            if (d != null) dataUrls.put(d);
                        }
                    }
                } else if (data.getData() != null) {
                    String d = decodeUriToMaxDataUrl(cr, data.getData(), 2048);
                    if (d != null) dataUrls.put(d);
                }
                call.resolve(new JSObject().put("images", dataUrls));
            });
            return;
        }
        call.resolve(new JSObject().put("images", dataUrls));
    }

    private String decodeUriToMaxDataUrl(ContentResolver cr, Uri uri, int maxSide) {
        try (InputStream is1 = cr.openInputStream(uri)) {
            if (is1 == null) return null;
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeStream(is1, null, bounds);
            int sample = 1;
            int w = bounds.outWidth;
            int h = bounds.outHeight;
            while ((w / sample) > maxSide || (h / sample) > maxSide) {
                sample *= 2;
            }
            try (InputStream is2 = cr.openInputStream(uri)) {
                if (is2 == null) return null;
                BitmapFactory.Options opts = new BitmapFactory.Options();
                opts.inSampleSize = sample;
                Bitmap bmp = BitmapFactory.decodeStream(is2, null, opts);
                if (bmp == null) return null;
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                bmp.compress(Bitmap.CompressFormat.JPEG, 90, baos);
                bmp.recycle();
                return "data:image/jpeg;base64," + Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
            }
        } catch (Exception ignored) {
            return null;
        }
    }

    @PluginMethod
    public void pickFiles(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivityForResult(call, intent, "handlePickFilesResult");
    }

    @PluginMethod
    public void pickCastMedia(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] { "video/*", "image/*" });
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivityForResult(call, intent, "handlePickCastMediaResult");
    }

    @ActivityCallback
    private void handlePickCastMediaResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSArray items = new JSArray();
        Intent data = result.getData();
        String baseUrl = getLanUrl();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null) {
                for (int i = 0; i < clip.getItemCount(); i++) {
                    Uri uri = clip.getItemAt(i).getUri();
                    if (uri != null) items.put(registerCastUriInternal(uri, baseUrl));
                }
            } else if (data.getData() != null) {
                items.put(registerCastUriInternal(data.getData(), baseUrl));
            }
        }
        JSObject res = new JSObject();
        res.put("items", items);
        call.resolve(res);
    }

    private JSObject registerCastUriInternal(Uri uri, String baseUrl) {
        JSObject info = inspectUri(uri);
        String id = UUID.randomUUID().toString().replace("-", "").substring(0, 14);
        String title = info.optString("name", "Media");
        long size = info.optLong("size", 0L);
        String mime = info.optString("mimeType", "application/octet-stream");
        String lowerName = title.toLowerCase(Locale.US);
        String kind = (mime.startsWith("image/") || lowerName.matches(".*\\.(jpg|jpeg|png|webp|gif|heic)$"))
                ? "image"
                : "video";
        castMediaMap.put(id, new CastMediaEntry(id, uri.toString(), title, size, mime));
        JSObject out = new JSObject();
        out.put("id", id);
        out.put("title", title);
        out.put("size", size);
        out.put("mimeType", mime);
        out.put("kind", kind);
        out.put("uri", uri.toString());
        out.put("mediaUrl", baseUrl + "/beam-cinema/local-stream/" + id + "?token=" + lanToken);
        return out;
    }

    @PluginMethod
    public void registerCastUris(PluginCall call) {
        JSArray uris = call.getArray("uris");
        JSArray items = new JSArray();
        String baseUrl = getLanUrl();
        if (uris != null) {
            for (int i = 0; i < uris.length(); i++) {
                try {
                    String u = uris.getString(i);
                    if (u != null && !u.isEmpty()) {
                        items.put(registerCastUriInternal(Uri.parse(u), baseUrl));
                    }
                } catch (Exception ignored) {
                }
            }
        }
        JSObject res = new JSObject();
        res.put("items", items);
        call.resolve(res);
    }

    @PluginMethod
    public void openRemoteMediaStream(PluginCall call) {
        String url = call.getString("url", "");
        String title = call.getString("title", "Beam Cinema");
        String mime = call.getString("mimeType", "video/*");
        if (url == null || url.isEmpty()) {
            call.resolve(new JSObject().put("ok", false));
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(Uri.parse(url), mime != null && !mime.isEmpty() ? mime : "video/*");
            intent.putExtra("title", title);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            Intent chooser = Intent.createChooser(intent, "Open stream in player");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.resolve(new JSObject().put("ok", false).put("error", e.getMessage()));
        }
    }

    @ActivityCallback
    private void handlePickFilesResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSArray files = new JSArray();
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null) {
                for (int i = 0; i < clip.getItemCount(); i++) {
                    Uri uri = clip.getItemAt(i).getUri();
                    if (uri != null) files.put(inspectUri(uri));
                }
            } else if (data.getData() != null) {
                files.put(inspectUri(data.getData()));
            }
        }
        JSObject res = new JSObject();
        res.put("files", files);
        call.resolve(res);
    }

    private JSObject inspectUri(Uri uri) {
        JSObject obj = new JSObject();
        obj.put("uri", uri.toString());
        String mime = getContext().getContentResolver().getType(uri);
        obj.put("mimeType", mime != null ? mime : "application/octet-stream");
        String name = "file";
        long size = 0;
        try (Cursor c = getContext().getContentResolver().query(uri, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int nIdx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                int sIdx = c.getColumnIndex(OpenableColumns.SIZE);
                if (nIdx >= 0 && c.getString(nIdx) != null) name = c.getString(nIdx);
                if (sIdx >= 0 && !c.isNull(sIdx)) size = c.getLong(sIdx);
            }
        } catch (Exception ignored) {
        }
        obj.put("name", name);
        obj.put("size", size);
        return obj;
    }

    @PluginMethod
    public void streamUriToLan(PluginCall call) {
        String transferId = call.getString("transferId", UUID.randomUUID().toString());
        String uriStr = call.getString("uri", "");
        String fileName = sanitizeFileName(call.getString("fileName", "beam-file"));
        long fileSize = call.getData().optLong("fileSize", 0L);
        String targetLanUrl = call.getString("targetLanUrl", "");
        String targetToken = call.getString("targetToken", "");
        String senderName = call.getString("senderName", deviceName);
        String peerId = call.getString("peerId", "");
        String peerName = call.getString("peerName", "Peer");

        executor.execute(() -> {
            long startedAt = System.currentTimeMillis();
            long totalSize = fileSize;
            final boolean[] cancelled = { false };
            final HttpURLConnection[] activeConn = { null };
            activeAborts.put(transferId, () -> {
                cancelled[0] = true;
                outboxOffers.remove(transferId);
                try {
                    if (activeConn[0] != null) activeConn[0].disconnect();
                } catch (Exception ignored) {
                }
            });
            try {
                Uri uri = Uri.parse(uriStr);
                ContentResolver cr = getContext().getContentResolver();
                if (totalSize <= 0) {
                    try (Cursor c = cr.query(uri, null, null, null, null)) {
                        if (c != null && c.moveToFirst()) {
                            int sIdx = c.getColumnIndex(OpenableColumns.SIZE);
                            if (sIdx >= 0 && !c.isNull(sIdx)) totalSize = c.getLong(sIdx);
                        }
                    }
                }

                try (InputStream in = cr.openInputStream(uri)) {
                    if (in == null) {
                        throw new IllegalStateException("Cannot read selected file");
                    }

                    try {
                        String base = targetLanUrl.endsWith("/")
                                ? targetLanUrl.substring(0, targetLanUrl.length() - 1)
                                : targetLanUrl;
                        HttpURLConnection conn = (HttpURLConnection) new URL(base + "/beam-upload").openConnection();
                        activeConn[0] = conn;
                        conn.setRequestMethod("POST");
                        conn.setDoOutput(true);
                        conn.setConnectTimeout(3000);
                        conn.setReadTimeout(30000);
                        if (totalSize > 0) {
                            conn.setFixedLengthStreamingMode(totalSize);
                        } else {
                            conn.setChunkedStreamingMode(BUFFER_SIZE);
                        }
                        conn.setRequestProperty("X-Beam-Token", targetToken != null ? targetToken : "");
                        conn.setRequestProperty("X-Beam-File-Name", URLEncoder.encode(fileName, "UTF-8").replace("+", "%20"));
                        conn.setRequestProperty("X-Beam-File-Size", String.valueOf(totalSize));
                        conn.setRequestProperty("X-Beam-Sender-Id", deviceId != null ? deviceId : "");
                        conn.setRequestProperty("X-Beam-Sender-Name", URLEncoder.encode(senderName, "UTF-8").replace("+", "%20"));
                        conn.setRequestProperty("X-Beam-Room", roomCode != null ? roomCode : "");
                        conn.setRequestProperty("X-Beam-Paired", "1");

                        byte[] buf = new byte[BUFFER_SIZE];
                        long sent = 0;
                        long lastEmit = 0;

                        try (OutputStream out = conn.getOutputStream()) {
                            int n;
                            while (!cancelled[0] && (n = in.read(buf)) != -1) {
                                out.write(buf, 0, n);
                                sent += n;
                                long now = System.currentTimeMillis();
                                if (now - lastEmit > 160) {
                                    lastEmit = now;
                                    double elapsed = Math.max(0.1, (now - startedAt) / 1000.0);
                                    emitProgress(makeTransferJson(transferId, fileName, totalSize, peerId, peerName,
                                            "send", "transferring", sent, sent / elapsed, startedAt, null, null, null, uriStr));
                                }
                            }
                            if (cancelled[0]) throw new IllegalStateException("Cancelled by user");
                            out.flush();
                        }

                        int code = conn.getResponseCode();
                        conn.disconnect();
                        activeAborts.remove(transferId);
                        if (code >= 200 && code < 300) {
                            emitProgress(makeTransferJson(transferId, fileName, totalSize > 0 ? totalSize : sent,
                                    peerId, peerName, "send", "completed", sent, 0, startedAt, null, null, null, uriStr));
                            JSObject res = new JSObject();
                            res.put("ok", true);
                            call.resolve(res);
                            return;
                        }
                        if (code == 403 || code == 401) {
                            throw new IllegalStateException("Receiver declined transfer");
                        }
                        throw new IOException("Peer returned HTTP " + code);
                    } catch (IOException networkErr) {
                        if (cancelled[0]) {
                            throw new IllegalStateException("Cancelled by user");
                        }
                        // Direct push blocked (e.g., Windows Public Wi-Fi Firewall): queue in Android HTTP outbox for PC reverse-pull
                        outboxOffers.put(transferId, new OutboxItem(
                                transferId, uriStr, fileName, totalSize, peerId, peerId, peerName, startedAt));
                        emitProgress(makeTransferJson(transferId, fileName, totalSize, peerId, peerName,
                                "send", "pending-accept", 0, 0, startedAt,
                                "Direct push blocked — waiting for " + peerName + " to pull", null, null, uriStr));
                        JSObject res = new JSObject();
                        res.put("ok", true);
                        res.put("queuedForPull", true);
                        call.resolve(res);
                    }
                }
            } catch (Exception e) {
                activeAborts.remove(transferId);
                emitProgress(makeTransferJson(transferId, fileName, totalSize, peerId, peerName,
                        "send", "failed", 0, 0, startedAt, cancelled[0] ? "Cancelled by user" : e.getMessage(), null, null, uriStr));
                JSObject res = new JSObject();
                res.put("ok", false);
                res.put("error", cancelled[0] ? "Cancelled by user" : e.getMessage());
                call.resolve(res);
            }
        });
    }

    @PluginMethod
    public void downloadUrlToBeam(PluginCall call) {
        String transferId = call.getString("transferId", UUID.randomUUID().toString());
        String urlStr = call.getString("url", "");
        String token = call.getString("token", "");
        String fileName = sanitizeFileName(call.getString("fileName", "beam-file"));
        long fileSize = call.getData().optLong("fileSize", 0L);
        String peerId = call.getString("peerId", "");
        String peerName = call.getString("peerName", "Peer");

        executor.execute(() -> {
            long startedAt = System.currentTimeMillis();
            try {
                HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
                conn.setRequestMethod("GET");
                if (token != null && !token.isEmpty()) {
                    conn.setRequestProperty("X-Beam-Token", token);
                }
                long total = fileSize > 0 ? fileSize : conn.getContentLengthLong();
                try (InputStream in = conn.getInputStream()) {
                    String savedPath = writeStreamToDownloads(in, total, fileName, transferId, peerId, peerName, startedAt);
                    JSObject res = new JSObject();
                    res.put("ok", true);
                    res.put("savedPath", savedPath);
                    call.resolve(res);
                }
            } catch (Exception e) {
                emitProgress(makeTransferJson(transferId, fileName, fileSize, peerId, peerName,
                        "receive", "failed", 0, 0, startedAt, e.getMessage()));
                JSObject res = new JSObject();
                res.put("ok", false);
                res.put("error", e.getMessage());
                call.resolve(res);
            }
        });
    }

    @PluginMethod
    public void openSavedFile(PluginCall call) {
        String uriStr = call.getString("localUri", "");
        String savedPath = call.getString("savedPath", "");
        try {
            String targetName = (savedPath != null && !savedPath.isEmpty()) ? savedPath : uriStr;
            String ext = "";
            int dot = targetName != null ? targetName.lastIndexOf('.') : -1;
            if (dot >= 0 && dot < targetName.length() - 1) {
                ext = targetName.substring(dot + 1).toLowerCase(Locale.US);
            }
            String mime = android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
            if (mime == null || mime.isEmpty()) mime = "*/*";

            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (uriStr != null && !uriStr.isEmpty()) {
                Uri uri = Uri.parse(uriStr);
                String crType = getContext().getContentResolver().getType(uri);
                intent.setDataAndType(uri, crType != null ? crType : mime);
            } else if (savedPath != null && !savedPath.isEmpty()) {
                File f = new File(savedPath);
                if (!f.exists()) {
                    f = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Beam/" + f.getName());
                }
                intent.setDataAndType(Uri.fromFile(f), mime);
            } else {
                call.reject("Missing file location");
                return;
            }
            getContext().startActivity(Intent.createChooser(intent, "Open with").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            JSObject res = new JSObject();
            res.put("ok", true);
            call.resolve(res);
        } catch (Exception e) {
            JSObject res = new JSObject();
            res.put("ok", false);
            res.put("error", e.getMessage());
            call.resolve(res);
        }
    }

    @PluginMethod
    public void deleteSavedFile(PluginCall call) {
        String uriStr = call.getString("localUri", "");
        String savedPath = call.getString("savedPath", "");
        boolean deleted = false;
        try {
            if (uriStr != null && !uriStr.isEmpty()) {
                int count = getContext().getContentResolver().delete(Uri.parse(uriStr), null, null);
                deleted = count > 0;
            }
            if (!deleted && savedPath != null && !savedPath.isEmpty()) {
                File f = new File(savedPath);
                if (!f.exists()) {
                    f = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Beam/" + f.getName());
                }
                if (f.exists()) {
                    deleted = f.delete();
                } else {
                    deleted = true;
                }
            }
            JSObject res = new JSObject();
            res.put("ok", deleted);
            call.resolve(res);
        } catch (Exception e) {
            JSObject res = new JSObject();
            res.put("ok", false);
            res.put("error", e.getMessage());
            call.resolve(res);
        }
    }

    @PluginMethod
    public void cancelTransfer(PluginCall call) {
        String tid = call.getString("transferId", "");
        OutboxItem removed = outboxOffers.remove(tid);
        Runnable abort = activeAborts.remove(tid);
        boolean didAbort = abort != null || removed != null;
        if (abort != null) {
            try {
                abort.run();
            } catch (Exception ignored) {
            }
        }
        if (removed != null) {
            emitProgress(makeTransferJson(removed.transferId, removed.fileName, removed.fileSize,
                    removed.peerId, removed.peerName, "send", "failed", 0, 0, removed.createdAt,
                    "Cancelled by user", null, null, removed.uriStr));
        }
        JSObject res = new JSObject();
        res.put("ok", didAbort);
        call.resolve(res);
    }

    @PluginMethod
    public void getMediaThumbnail(PluginCall call) {
        String uriStr = call.getString("uri", "");
        if (uriStr == null || uriStr.isEmpty()) {
            JSObject res = new JSObject();
            res.put("dataUrl", (String) null);
            call.resolve(res);
            return;
        }
        executor.execute(() -> {
            String dataUrl = null;
            try {
                Uri uri = Uri.parse(uriStr);
                ContentResolver cr = getContext().getContentResolver();
                Bitmap bmp = null;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    try {
                        bmp = cr.loadThumbnail(uri, new Size(512, 512), null);
                    } catch (Exception ignored) {
                    }
                }
                if (bmp == null) {
                    BitmapFactory.Options opts = new BitmapFactory.Options();
                    opts.inSampleSize = 2;
                    try (InputStream is = cr.openInputStream(uri)) {
                        if (is != null) bmp = BitmapFactory.decodeStream(is, null, opts);
                    }
                }
                if (bmp != null) {
                    ByteArrayOutputStream baos = new ByteArrayOutputStream();
                    bmp.compress(Bitmap.CompressFormat.JPEG, 88, baos);
                    dataUrl = "data:image/jpeg;base64," + Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
                    bmp.recycle();
                }
            } catch (Exception ignored) {
            }
            JSObject res = new JSObject();
            res.put("dataUrl", dataUrl);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void sendDeckUdp(PluginCall call) {
        String targetHost = call.getString("host", "");
        String payload = call.getString("payload", "");
        if (targetHost == null || targetHost.isEmpty() || payload == null || payload.isEmpty()) {
            call.resolve();
            return;
        }
        deckUdpExecutor.execute(() -> {
            try {
                byte[] bytes = payload.getBytes(StandardCharsets.UTF_8);
                DatagramSocket s = udpSocket != null && !udpSocket.isClosed() ? udpSocket : new DatagramSocket();
                InetAddress addr = InetAddress.getByName(targetHost);
                s.send(new DatagramPacket(bytes, bytes.length, addr, UDP_PORT));
                if (s != udpSocket) s.close();
            } catch (Exception ignored) {
            }
        });
        call.resolve();
    }

    @PluginMethod
    public void saveBase64FileToDownloads(PluginCall call) {
        String fileName = sanitizeFileName(call.getString("fileName", "beam-screenshot.png"));
        String mimeType = call.getString("mimeType", "image/png");
        String b64 = call.getString("base64", "");
        if (b64.contains(",")) b64 = b64.substring(b64.indexOf(',') + 1);
        try {
            byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues cv = new ContentValues();
                cv.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName);
                cv.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
                cv.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Beam");
                cv.put(MediaStore.MediaColumns.IS_PENDING, 1);
                ContentResolver cr = getContext().getContentResolver();
                Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                if (uri == null) throw new IOException("MediaStore insert failed");
                try (OutputStream out = cr.openOutputStream(uri)) {
                    if (out == null) throw new IOException("Output stream failed");
                    out.write(bytes);
                    out.flush();
                }
                cv.clear();
                cv.put(MediaStore.MediaColumns.IS_PENDING, 0);
                cr.update(uri, cv, null, null);
                JSObject res = new JSObject();
                res.put("ok", true);
                res.put("savedPath", "Downloads/Beam/" + fileName);
                call.resolve(res);
            } else {
                File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Beam");
                if (!dir.exists()) dir.mkdirs();
                File f = new File(dir, fileName);
                try (FileOutputStream fos = new FileOutputStream(f)) {
                    fos.write(bytes);
                    fos.flush();
                }
                JSObject res = new JSObject();
                res.put("ok", true);
                res.put("savedPath", f.getAbsolutePath());
                call.resolve(res);
            }
        } catch (Exception e) {
            JSObject res = new JSObject();
            res.put("ok", false);
            res.put("error", e.getMessage());
            call.resolve(res);
        }
    }

    @PluginMethod
    public void saveExportToDownloads(PluginCall call) {
        String fileName = sanitizeFileName(call.getString("fileName", "beam-export.csv"));
        String mimeType = call.getString("mimeType", "text/csv");
        String content = call.getString("content", "");
        try {
            byte[] bytes = content.getBytes(StandardCharsets.UTF_8);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues cv = new ContentValues();
                cv.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName);
                cv.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
                cv.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Beam");
                cv.put(MediaStore.MediaColumns.IS_PENDING, 1);
                ContentResolver cr = getContext().getContentResolver();
                Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                if (uri == null) throw new IOException("MediaStore insert failed");
                try (OutputStream out = cr.openOutputStream(uri)) {
                    if (out == null) throw new IOException("Output stream failed");
                    out.write(bytes);
                    out.flush();
                }
                cv.clear();
                cv.put(MediaStore.MediaColumns.IS_PENDING, 0);
                cr.update(uri, cv, null, null);
                JSObject res = new JSObject();
                res.put("ok", true);
                res.put("savedPath", "Downloads/Beam/" + fileName);
                call.resolve(res);
            } else {
                File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Beam");
                if (!dir.exists()) dir.mkdirs();
                File f = new File(dir, fileName);
                try (FileOutputStream fos = new FileOutputStream(f)) {
                    fos.write(bytes);
                    fos.flush();
                }
                JSObject res = new JSObject();
                res.put("ok", true);
                res.put("savedPath", f.getAbsolutePath());
                call.resolve(res);
            }
        } catch (Exception e) {
            JSObject res = new JSObject();
            res.put("ok", false);
            res.put("error", e.getMessage());
            call.resolve(res);
        }
    }

    private JSObject makeTransferJson(String id, String fileName, long fileSize, String peerId, String peerName,
            String direction, String status, long bytes, double speedBps, long createdAt, String error) {
        return makeTransferJson(id, fileName, fileSize, peerId, peerName, direction, status, bytes, speedBps, createdAt, error, null, null, null);
    }

    private JSObject makeTransferJson(String id, String fileName, long fileSize, String peerId, String peerName,
            String direction, String status, long bytes, double speedBps, long createdAt, String error,
            String savedPath, String localUri) {
        return makeTransferJson(id, fileName, fileSize, peerId, peerName, direction, status, bytes, speedBps, createdAt, error, savedPath, localUri, null);
    }

    private JSObject makeTransferJson(String id, String fileName, long fileSize, String peerId, String peerName,
            String direction, String status, long bytes, double speedBps, long createdAt, String error,
            String savedPath, String localUri, String sourceUri) {
        JSObject obj = new JSObject();
        obj.put("id", id);
        obj.put("fileName", fileName);
        obj.put("fileSize", fileSize);
        obj.put("mimeType", "application/octet-stream");
        obj.put("peerId", peerId);
        obj.put("peerName", peerName);
        obj.put("direction", direction);
        obj.put("transport", "lan-http");
        obj.put("status", status);
        obj.put("bytesTransferred", bytes);
        obj.put("speedBps", speedBps);
        obj.put("createdAt", createdAt);
        if (error != null) obj.put("error", error);
        if (savedPath != null) obj.put("savedPath", savedPath);
        if (localUri != null) obj.put("localUri", localUri);
        if (sourceUri != null) obj.put("sourceUri", sourceUri);
        return obj;
    }

    private String sanitizeFileName(String raw) {
        if (raw == null || raw.trim().isEmpty()) return "beam-file";
        String decoded = raw;
        try {
            decoded = URLDecoder.decode(raw, "UTF-8");
        } catch (Exception ignored) {
        }
        String base = new File(decoded).getName();
        String clean = base.replaceAll("[<>:\"/\\\\|?*\\x00-\\x1f]", "_").trim();
        return clean.isEmpty() ? "beam-file" : clean;
    }

    private String writeStreamToDownloads(InputStream in, long expectedLen, String fileName, String transferId,
            String peerId, String peerName, long startedAt) throws Exception {
        byte[] buf = new byte[BUFFER_SIZE];
        long received = 0;
        long lastEmit = 0;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentValues cv = new ContentValues();
            cv.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName);
            cv.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Beam");
            cv.put(MediaStore.MediaColumns.IS_PENDING, 1);

            ContentResolver cr = getContext().getContentResolver();
            Uri itemUri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
            if (itemUri == null) throw new Exception("MediaStore insert failed");

            try (OutputStream out = cr.openOutputStream(itemUri)) {
                if (out == null) throw new Exception("Output stream failed");
                long remaining = expectedLen;
                while (expectedLen <= 0 || remaining > 0) {
                    int maxRead = expectedLen > 0 ? (int) Math.min(buf.length, remaining) : buf.length;
                    int n = in.read(buf, 0, maxRead);
                    if (n == -1) break;
                    out.write(buf, 0, n);
                    received += n;
                    if (expectedLen > 0) remaining -= n;

                    long now = System.currentTimeMillis();
                    if (now - lastEmit > 160) {
                        lastEmit = now;
                        double elapsed = Math.max(0.1, (now - startedAt) / 1000.0);
                        emitProgress(makeTransferJson(transferId, fileName, expectedLen > 0 ? expectedLen : received,
                                peerId, peerName, "receive", "transferring", received, received / elapsed, startedAt, null));
                    }
                }
                out.flush();
            }

            cv.clear();
            cv.put(MediaStore.MediaColumns.IS_PENDING, 0);
            cr.update(itemUri, cv, null, null);

            String savedRelPath = "Downloads/Beam/" + fileName;
            emitProgress(makeTransferJson(transferId, fileName, expectedLen > 0 ? expectedLen : received,
                    peerId, peerName, "receive", "completed", received, 0, startedAt, null,
                    savedRelPath, itemUri.toString()));
            return savedRelPath;
        } else {
            File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Beam");
            if (!dir.exists()) dir.mkdirs();
            File dest = new File(dir, fileName);
            try (FileOutputStream out = new FileOutputStream(dest)) {
                long remaining = expectedLen;
                while (expectedLen <= 0 || remaining > 0) {
                    int maxRead = expectedLen > 0 ? (int) Math.min(buf.length, remaining) : buf.length;
                    int n = in.read(buf, 0, maxRead);
                    if (n == -1) break;
                    out.write(buf, 0, n);
                    received += n;
                    if (expectedLen > 0) remaining -= n;
                }
                out.flush();
            }
            emitProgress(makeTransferJson(transferId, fileName, expectedLen > 0 ? expectedLen : received,
                    peerId, peerName, "receive", "completed", received, 0, startedAt, null,
                    dest.getAbsolutePath(), null));
            return dest.getAbsolutePath();
        }
    }

    private void startHttpServer() {
        for (int port = HTTP_BASE_PORT; port < HTTP_BASE_PORT + 20; port++) {
            try {
                httpServer = new ServerSocket(port);
                httpPort = port;
                break;
            } catch (Exception ignored) {
            }
        }
        if (httpServer == null) return;

        executor.execute(() -> {
            while (running && !httpServer.isClosed()) {
                try {
                    Socket client = httpServer.accept();
                    executor.execute(() -> handleHttpClient(client));
                } catch (Exception ignored) {
                }
            }
        });
    }

    private void handleHttpClient(Socket client) {
        try (Socket sock = client; BufferedInputStream in = new BufferedInputStream(sock.getInputStream(), BUFFER_SIZE)) {
            ByteArrayOutputStream headerBytes = new ByteArrayOutputStream();
            int state = 0;
            int b;
            while ((b = in.read()) != -1) {
                headerBytes.write(b);
                if (headerBytes.size() > 16384) return;
                if (state == 0 && b == '\r') state = 1;
                else if (state == 1 && b == '\n') state = 2;
                else if (state == 2 && b == '\r') state = 3;
                else if (state == 3 && b == '\n') break;
                else state = 0;
            }

            String rawHeader = headerBytes.toString("UTF-8");
            String[] lines = rawHeader.split("\r\n");
            if (lines.length == 0) return;

            String[] reqParts = lines[0].split(" ");
            if (reqParts.length < 2) return;
            String method = reqParts[0].toUpperCase(Locale.US);
            String fullPath = reqParts[1];
            String pathOnly = fullPath.contains("?") ? fullPath.substring(0, fullPath.indexOf('?')) : fullPath;

            Map<String, String> headers = new HashMap<>();
            for (int i = 1; i < lines.length; i++) {
                int colon = lines[i].indexOf(':');
                if (colon > 0) {
                    headers.put(lines[i].substring(0, colon).trim().toLowerCase(Locale.US),
                            lines[i].substring(colon + 1).trim());
                }
            }

            OutputStream out = sock.getOutputStream();

            if ("OPTIONS".equals(method)) {
                sendSimpleResponse(out, 204, "text/plain", "");
                return;
            }

            if ("GET".equals(method) && "/".equals(pathOnly)) {
                if (!fullPath.contains("token=" + lanToken)) {
                    sendSimpleResponse(out, 403, "text/plain", "Invalid Beam QR link");
                    return;
                }
                String html = "<!doctype html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'>"
                        + "<title>Beam Drop</title><style>*{box-sizing:border-box}body{margin:0;background:radial-gradient(circle at top right,rgba(16,185,129,.14),transparent 45%),#070709;color:#f4f4f5;font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:18px}"
                        + ".c{width:100%;max-width:420px;border:1px solid rgba(255,255,255,.1);background:rgba(17,17,20,.9);border-radius:26px;padding:22px}.b{display:inline-flex;align-items:center;gap:6px;background:rgba(16,185,129,.14);color:#34d399;font-size:11px;font-weight:700;padding:4px 10px;border-radius:99px;margin-bottom:8px}"
                        + ".dz{display:block;border:1.5px dashed rgba(255,255,255,.16);background:rgba(255,255,255,.03);border-radius:18px;padding:22px 14px;text-align:center;cursor:pointer;margin-top:14px}"
                        + ".btn{display:inline-block;background:#fff;color:#09090b;font-weight:700;font-size:13px;padding:10px 18px;border-radius:12px}input{display:none}"
                        + ".q{margin-top:12px;display:flex;flex-direction:column;gap:8px}.r{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.07);border-radius:12px;padding:10px;font-size:12px}"
                        + ".bar{height:5px;background:#27272a;border-radius:99px;overflow:hidden;margin-top:6px}.fill{height:100%;width:0%;background:#10b981}</style></head>"
                        + "<body><div class='c'><div class='b'>Beam Wi-Fi Drop</div><h2 style='margin:0 0 4px'>Send to " + deviceName.replace("<", "") + "</h2>"
                        + "<p style='color:#a1a1aa;font-size:12px;margin:0'>Direct Wi-Fi transfer to Downloads/Beam</p>"
                        + "<label id='dz' class='dz'><span class='btn'>Choose Files</span><input id='f' type='file' multiple/></label><div id='q' class='q'></div>"
                        + "<script>const f=document.getElementById('f'),dz=document.getElementById('dz'),q=document.getElementById('q');async function go(ls){for(const x of Array.from(ls||[])){const r=document.createElement('div');r.className='r';r.innerHTML=\"<div style='display:flex;justify-content:space-between'><span class='n'></span><span class='p' style='color:#34d399;font-weight:700'>0%</span></div><div class='bar'><div class='fill'></div></div>\";r.querySelector('.n').textContent=x.name;q.prepend(r);const p=r.querySelector('.p'),fl=r.querySelector('.fill');await new Promise(ok=>{const h=new XMLHttpRequest();h.open('POST','/beam-upload');h.setRequestHeader('X-Beam-Token','" + lanToken + "');h.setRequestHeader('X-Beam-File-Name',encodeURIComponent(x.name));h.setRequestHeader('X-Beam-File-Size',String(x.size));h.setRequestHeader('X-Beam-Sender-Name','Wi-Fi Guest');h.upload.onprogress=e=>{if(e.lengthComputable){const v=Math.round(e.loaded/e.total*100);fl.style.width=v+'%';p.textContent=v+'%'}};h.onload=()=>{p.textContent=h.status<300?'Sent':'Failed';fl.style.width='100%';ok()};h.onerror=()=>{p.textContent='Failed';ok()};h.send(x)})}}f.onchange=()=>go(f.files);dz.ondragover=e=>e.preventDefault();dz.ondrop=e=>{e.preventDefault();go(e.dataTransfer&&e.dataTransfer.files)};</script></div></body></html>";
                sendSimpleResponse(out, 200, "text/html; charset=utf-8", html);
                return;
            }

            if ("POST".equals(method) && "/beam-hello".equals(pathOnly)) {
                int len = 0;
                try {
                    len = Integer.parseInt(headers.getOrDefault("content-length", "0"));
                } catch (Exception ignored) {
                }
                if (len > 0 && len < 16384) {
                    byte[] bodyBytes = new byte[len];
                    int readTotal = 0;
                    while (readTotal < len) {
                        int n = in.read(bodyBytes, readTotal, len - readTotal);
                        if (n == -1) break;
                        readTotal += n;
                    }
                    try {
                        JSONObject obj = new JSONObject(new String(bodyBytes, 0, readTotal, StandardCharsets.UTF_8));
                        if ("BEAM_V1".equals(obj.optString("magic"))) {
                            String pid = obj.optString("deviceId");
                            if (!pid.isEmpty() && !pid.equals(deviceId)) {
                                JSObject peer = new JSObject();
                                peer.put("deviceId", pid);
                                peer.put("name", obj.optString("name", "Peer Device"));
                                peer.put("kind", obj.optString("kind", "desktop"));
                                peer.put("roomCode", obj.optString("roomCode"));
                                peer.put("lanUrl", obj.optString("lanUrl"));
                                peer.put("lanToken", obj.optString("lanToken"));
                                peer.put("lastSeenAt", System.currentTimeMillis());
                                lanPeers.put(pid, peer);
                                emitPeers();
                            }
                        }
                    } catch (Exception ignored) {
                    }
                }
                sendSimpleResponse(out, 200, "application/json", "{\"ok\":true}");
                return;
            }

            if ("GET".equals(method) && "/beam-outbox".equals(pathOnly)) {
                String token = headers.getOrDefault("x-beam-token", "");
                if (!lanToken.equals(token) && !fullPath.contains("token=" + lanToken)) {
                    sendSimpleResponse(out, 403, "text/plain", "Unauthorized");
                    return;
                }
                String reqDeviceId = headers.getOrDefault("x-beam-device-id", "");
                long now = System.currentTimeMillis();
                JSONArray arr = new JSONArray();
                for (Map.Entry<String, OutboxItem> entry : outboxOffers.entrySet()) {
                    OutboxItem item = entry.getValue();
                    if (now - item.createdAt > 15 * 60 * 1000L) {
                        outboxOffers.remove(entry.getKey());
                        continue;
                    }
                    if (!item.targetDeviceId.isEmpty() && !reqDeviceId.isEmpty()
                            && !item.targetDeviceId.equals(reqDeviceId)) {
                        continue;
                    }
                    JSONObject o = new JSONObject();
                    o.put("transferId", item.transferId);
                    o.put("fileName", item.fileName);
                    o.put("fileSize", item.fileSize);
                    o.put("senderId", deviceId);
                    o.put("senderName", deviceName);
                    o.put("createdAt", item.createdAt);
                    arr.put(o);
                }
                sendSimpleResponse(out, 200, "application/json", arr.toString());
                return;
            }

            if (("GET".equals(method) || "HEAD".equals(method)) && "/beam-cinema/proxy".equals(pathOnly)) {
                String token = headers.getOrDefault("x-beam-token", "");
                if (!lanToken.equals(token) && !fullPath.contains("token=" + lanToken)) {
                    sendSimpleResponse(out, 403, "text/plain", "Unauthorized");
                    return;
                }
                String targetRaw = null;
                int tIdx = fullPath.indexOf("target=");
                if (tIdx >= 0) {
                    int endIdx = fullPath.indexOf('&', tIdx + 7);
                    String enc = endIdx > tIdx ? fullPath.substring(tIdx + 7, endIdx) : fullPath.substring(tIdx + 7);
                    targetRaw = URLDecoder.decode(enc, "UTF-8");
                }
                if (targetRaw == null || !targetRaw.startsWith("http://")) {
                    sendSimpleResponse(out, 400, "text/plain", "Bad proxy target");
                    return;
                }
                URL targetUrl = new URL(targetRaw);
                InetAddress addr = InetAddress.getByName(targetUrl.getHost());
                if (!addr.isSiteLocalAddress() && !addr.isLoopbackAddress()) {
                    sendSimpleResponse(out, 403, "text/plain", "LAN target only");
                    return;
                }
                HttpURLConnection conn = (HttpURLConnection) targetUrl.openConnection();
                conn.setRequestMethod(method);
                conn.setConnectTimeout(5000);
                conn.setReadTimeout(30000);
                String rangeHdr = headers.get("range");
                if (rangeHdr != null && !rangeHdr.isEmpty()) {
                    conn.setRequestProperty("Range", rangeHdr);
                }
                int code = conn.getResponseCode();
                String statusMsg = code == 206 ? "Partial Content" : code == 200 ? "OK" : code == 416 ? "Range Not Satisfiable" : "Error";
                String cType = conn.getContentType();
                String cRange = conn.getHeaderField("Content-Range");
                String aRanges = conn.getHeaderField("Accept-Ranges");
                long cLen = conn.getContentLengthLong();

                StringBuilder hdr = new StringBuilder();
                hdr.append("HTTP/1.1 ").append(code).append(" ").append(statusMsg).append("\r\n");
                hdr.append("Access-Control-Allow-Origin: *\r\n");
                hdr.append("Access-Control-Expose-Headers: Content-Range, Accept-Ranges, Content-Length, Content-Type\r\n");
                if (cType != null) hdr.append("Content-Type: ").append(cType).append("\r\n");
                if (aRanges != null) hdr.append("Accept-Ranges: ").append(aRanges).append("\r\n");
                else hdr.append("Accept-Ranges: bytes\r\n");
                if (cRange != null) hdr.append("Content-Range: ").append(cRange).append("\r\n");
                if (cLen >= 0) hdr.append("Content-Length: ").append(cLen).append("\r\n");
                hdr.append("Connection: close\r\n\r\n");
                out.write(hdr.toString().getBytes(StandardCharsets.UTF_8));
                if ("HEAD".equals(method)) {
                    out.flush();
                    conn.disconnect();
                    return;
                }
                InputStream remoteIn = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
                if (remoteIn != null) {
                    try (InputStream src = remoteIn) {
                        byte[] buf = new byte[BUFFER_SIZE];
                        int n;
                        while ((n = src.read(buf)) != -1) {
                            out.write(buf, 0, n);
                        }
                    }
                }
                out.flush();
                conn.disconnect();
                return;
            }

            if (("GET".equals(method) || "HEAD".equals(method)) && pathOnly.startsWith("/beam-cinema/local-stream/")) {
                String token = headers.getOrDefault("x-beam-token", "");
                if (!lanToken.equals(token) && !fullPath.contains("token=" + lanToken)) {
                    sendSimpleResponse(out, 403, "text/plain", "Unauthorized");
                    return;
                }
                String cid = pathOnly.substring("/beam-cinema/local-stream/".length());
                CastMediaEntry entry = castMediaMap.get(cid);
                if (entry == null) {
                    sendSimpleResponse(out, 404, "text/plain", "Stream not found");
                    return;
                }
                Uri uri = Uri.parse(entry.uriStr);
                ContentResolver cr = getContext().getContentResolver();
                long totalSize = entry.size;
                if (totalSize <= 0) {
                    try (ParcelFileDescriptor pfd = cr.openFileDescriptor(uri, "r")) {
                        if (pfd != null) totalSize = pfd.getStatSize();
                    } catch (Exception ignored) {
                    }
                }
                String mime = entry.mimeType != null ? entry.mimeType : "application/octet-stream";
                String rangeHdr = headers.get("range");
                long start = 0;
                long end = totalSize > 0 ? totalSize - 1 : -1;
                boolean isPartial = false;
                if (rangeHdr != null && rangeHdr.toLowerCase(Locale.US).startsWith("bytes=") && totalSize > 0) {
                    String spec = rangeHdr.substring(6).trim();
                    int dash = spec.indexOf('-');
                    if (dash >= 0) {
                        String sPart = spec.substring(0, dash).trim();
                        String ePart = spec.substring(dash + 1).trim();
                        try {
                            if (sPart.isEmpty() && !ePart.isEmpty()) {
                                long suffix = Long.parseLong(ePart);
                                start = Math.max(0, totalSize - suffix);
                            } else {
                                if (!sPart.isEmpty()) start = Long.parseLong(sPart);
                                if (!ePart.isEmpty()) end = Math.min(totalSize - 1, Long.parseLong(ePart));
                            }
                            if (start <= end && start < totalSize) {
                                isPartial = true;
                            }
                        } catch (Exception ignored) {
                        }
                    }
                }

                StringBuilder hdr = new StringBuilder();
                hdr.append(isPartial ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n");
                hdr.append("Access-Control-Allow-Origin: *\r\n");
                hdr.append("Access-Control-Expose-Headers: Content-Range, Accept-Ranges, Content-Length, Content-Type\r\n");
                hdr.append("Accept-Ranges: bytes\r\n");
                hdr.append("Content-Type: ").append(mime).append("\r\n");
                if (totalSize > 0) {
                    long len = end - start + 1;
                    if (isPartial) {
                        hdr.append("Content-Range: bytes ").append(start).append("-").append(end).append("/").append(totalSize).append("\r\n");
                    }
                    hdr.append("Content-Length: ").append(len).append("\r\n");
                }
                hdr.append("Connection: close\r\n\r\n");
                out.write(hdr.toString().getBytes(StandardCharsets.UTF_8));
                if ("HEAD".equals(method)) {
                    out.flush();
                    return;
                }

                long bytesToSend = totalSize > 0 ? (end - start + 1) : Long.MAX_VALUE;
                try (ParcelFileDescriptor pfd = cr.openFileDescriptor(uri, "r")) {
                    if (pfd != null) {
                        try (FileInputStream fis = new FileInputStream(pfd.getFileDescriptor())) {
                            if (start > 0) fis.getChannel().position(start);
                            byte[] buf = new byte[BUFFER_SIZE];
                            long left = bytesToSend;
                            while (left > 0) {
                                int toRead = (int) Math.min(buf.length, left);
                                int n = fis.read(buf, 0, toRead);
                                if (n == -1) break;
                                out.write(buf, 0, n);
                                left -= n;
                            }
                            out.flush();
                            return;
                        }
                    }
                } catch (Exception ignored) {
                }

                try (InputStream fallbackIn = cr.openInputStream(uri)) {
                    if (fallbackIn != null) {
                        if (start > 0) {
                            long toSkip = start;
                            while (toSkip > 0) {
                                long skipped = fallbackIn.skip(toSkip);
                                if (skipped <= 0) break;
                                toSkip -= skipped;
                            }
                        }
                        byte[] buf = new byte[BUFFER_SIZE];
                        long left = bytesToSend;
                        while (left > 0) {
                            int toRead = (int) Math.min(buf.length, left);
                            int n = fallbackIn.read(buf, 0, toRead);
                            if (n == -1) break;
                            out.write(buf, 0, n);
                            left -= n;
                        }
                        out.flush();
                    }
                }
                return;
            }

            if ("GET".equals(method) && pathOnly.startsWith("/beam-file/")) {
                String token = headers.getOrDefault("x-beam-token", "");
                if (!lanToken.equals(token) && !fullPath.contains("token=" + lanToken)) {
                    sendSimpleResponse(out, 403, "text/plain", "Unauthorized");
                    return;
                }
                String tid = pathOnly.substring("/beam-file/".length());
                OutboxItem item = outboxOffers.get(tid);
                if (item == null) {
                    sendSimpleResponse(out, 404, "text/plain", "Offer not found");
                    return;
                }
                try (InputStream fileIn = getContext().getContentResolver().openInputStream(Uri.parse(item.uriStr))) {
                    if (fileIn == null) {
                        outboxOffers.remove(tid);
                        emitProgress(makeTransferJson(item.transferId, item.fileName, item.fileSize,
                                item.peerId, item.peerName, "send", "failed", 0, 0, item.createdAt,
                                "Cannot open file stream", null, null, item.uriStr));
                        sendSimpleResponse(out, 404, "text/plain", "Cannot open file");
                        return;
                    }
                    final boolean[] aborted = { false };
                    activeAborts.put(tid, () -> {
                        aborted[0] = true;
                        try {
                            sock.close();
                        } catch (Exception ignored) {
                        }
                    });
                    StringBuilder hdr = new StringBuilder();
                    hdr.append("HTTP/1.1 200 OK\r\n");
                    hdr.append("Access-Control-Allow-Origin: *\r\n");
                    hdr.append("Content-Type: application/octet-stream\r\n");
                    hdr.append("Content-Disposition: attachment; filename=\"")
                            .append(item.fileName.replace("\"", ""))
                            .append("\"\r\n");
                    if (item.fileSize > 0) {
                        hdr.append("Content-Length: ").append(item.fileSize).append("\r\n");
                    }
                    hdr.append("Connection: close\r\n\r\n");
                    out.write(hdr.toString().getBytes(StandardCharsets.UTF_8));

                    byte[] buf = new byte[BUFFER_SIZE];
                    long sent = 0;
                    long lastEmit = 0;
                    long streamStart = System.currentTimeMillis();
                    int n;
                    while (!aborted[0] && (n = fileIn.read(buf)) != -1) {
                        out.write(buf, 0, n);
                        sent += n;
                        long now = System.currentTimeMillis();
                        if (now - lastEmit > 160) {
                            lastEmit = now;
                            double elapsed = Math.max(0.1, (now - streamStart) / 1000.0);
                            emitProgress(makeTransferJson(item.transferId, item.fileName, item.fileSize > 0 ? item.fileSize : sent,
                                    item.peerId, item.peerName, "send", "transferring", sent, sent / elapsed, item.createdAt, null, null, null, item.uriStr));
                        }
                    }
                    activeAborts.remove(tid);
                    outboxOffers.remove(tid);
                    if (aborted[0]) {
                        emitProgress(makeTransferJson(item.transferId, item.fileName, item.fileSize,
                                item.peerId, item.peerName, "send", "failed", sent, 0, item.createdAt,
                                "Cancelled by user", null, null, item.uriStr));
                        return;
                    }
                    out.flush();
                    emitProgress(makeTransferJson(item.transferId, item.fileName, item.fileSize > 0 ? item.fileSize : sent,
                            item.peerId, item.peerName, "send", "completed", sent, 0, item.createdAt, null, null, null, item.uriStr));
                    return;
                } catch (Exception e) {
                    activeAborts.remove(tid);
                    outboxOffers.remove(tid);
                    emitProgress(makeTransferJson(item.transferId, item.fileName, item.fileSize,
                            item.peerId, item.peerName, "send", "failed", 0, 0, item.createdAt, e.getMessage(), null, null, item.uriStr));
                    return;
                }
            }

            if ("POST".equals(method) && "/beam-outbox-ack".equals(pathOnly)) {
                String token = headers.getOrDefault("x-beam-token", "");
                if (!lanToken.equals(token) && !fullPath.contains("token=" + lanToken)) {
                    sendSimpleResponse(out, 403, "text/plain", "Unauthorized");
                    return;
                }
                String tid = headers.getOrDefault("x-beam-transfer-id", "");
                if (tid.isEmpty() && fullPath.contains("id=")) {
                    int idx = fullPath.indexOf("id=") + 3;
                    int end = fullPath.indexOf('&', idx);
                    tid = URLDecoder.decode(end > idx ? fullPath.substring(idx, end) : fullPath.substring(idx), "UTF-8");
                }
                OutboxItem removed = outboxOffers.remove(tid);
                if (removed != null && fullPath.contains("declined=1")) {
                    emitProgress(makeTransferJson(removed.transferId, removed.fileName, removed.fileSize,
                            removed.peerId, removed.peerName, "send", "failed", 0, 0, removed.createdAt,
                            "Declined on receiving PC"));
                }
                sendSimpleResponse(out, 200, "application/json", "{\"ok\":true}");
                return;
            }

            if ("POST".equals(method) && "/beam-upload".equals(pathOnly)) {
                String token = headers.getOrDefault("x-beam-token", "");
                if (!lanToken.equals(token)) {
                    sendSimpleResponse(out, 403, "text/plain", "Unauthorized");
                    return;
                }
                String fileName = sanitizeFileName(headers.getOrDefault("x-beam-file-name", "beam-file"));
                long fileSize = 0;
                try {
                    fileSize = Long.parseLong(headers.getOrDefault("x-beam-file-size",
                            headers.getOrDefault("content-length", "0")));
                } catch (Exception ignored) {
                }
                String senderId = headers.getOrDefault("x-beam-sender-id", "lan-peer");
                if (senderId.trim().isEmpty()) senderId = "lan-peer";
                String senderName = sanitizeFileName(headers.getOrDefault("x-beam-sender-name", "Peer Device"));
                String tid = UUID.randomUUID().toString();
                writeStreamToDownloads(in, fileSize, fileName, tid, senderId, senderName, System.currentTimeMillis());
                sendSimpleResponse(out, 200, "application/json", "{\"ok\":true}");
                return;
            }

            sendSimpleResponse(out, 404, "text/plain", "Not found");
        } catch (Exception ignored) {
        }
    }

    private void sendSimpleResponse(OutputStream out, int status, String contentType, String body) throws Exception {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        String msg = status == 200 ? "OK" : status == 204 ? "No Content" : status == 403 ? "Forbidden" : "Not Found";
        String hdr = "HTTP/1.1 " + status + " " + msg + "\r\n"
                + "Access-Control-Allow-Origin: *\r\n"
                + "Access-Control-Allow-Headers: Range, X-Beam-Token, X-Beam-File-Name, X-Beam-File-Size, X-Beam-Sender-Name, X-Beam-Paired, Content-Type\r\n"
                + "Access-Control-Expose-Headers: Content-Range, Accept-Ranges, Content-Length, Content-Type\r\n"
                + "Access-Control-Allow-Methods: GET, HEAD, POST, OPTIONS\r\n"
                + "Content-Type: " + contentType + "\r\n"
                + "Content-Length: " + bytes.length + "\r\n"
                + "Connection: close\r\n\r\n";
        out.write(hdr.getBytes(StandardCharsets.UTF_8));
        if (bytes.length > 0) out.write(bytes);
        out.flush();
    }

    private void startUdpDiscovery() {
        try {
            WifiManager wm = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                multicastLock = wm.createMulticastLock("beam-discovery");
                multicastLock.setReferenceCounted(true);
                multicastLock.acquire();
            }
        } catch (Exception ignored) {
        }

        // Listener thread
        executor.execute(() -> {
            try {
                udpSocket = new DatagramSocket(UDP_PORT);
                udpSocket.setBroadcast(true);
                byte[] buf = new byte[4096];
                while (running && !udpSocket.isClosed()) {
                    DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                    udpSocket.receive(pkt);
                    String str = new String(pkt.getData(), 0, pkt.getLength(), StandardCharsets.UTF_8);
                    JSONObject obj = new JSONObject(str);
                    if (!"BEAM_V1".equals(obj.optString("magic"))) continue;
                    String pid = obj.optString("deviceId");
                    if (pid.isEmpty() || pid.equals(deviceId)) continue;
                    String pRoom = obj.optString("roomCode");

                    JSObject peer = new JSObject();
                    peer.put("deviceId", pid);
                    peer.put("name", obj.optString("name", "Peer Device"));
                    peer.put("kind", obj.optString("kind", "desktop"));
                    peer.put("roomCode", pRoom);
                    peer.put("lanUrl", obj.optString("lanUrl"));
                    peer.put("lanToken", obj.optString("lanToken"));
                    peer.put("lastSeenAt", System.currentTimeMillis());
                    boolean isNew = !lanPeers.containsKey(pid);
                    lanPeers.put(pid, peer);
                    emitPeers();

                    String peerLanUrl = obj.optString("lanUrl");
                    if (isNew && !peerLanUrl.isEmpty() && !deviceId.isEmpty()) {
                        executor.execute(() -> sendHttpHello(peerLanUrl));
                    }
                }
            } catch (Exception ignored) {
            }
        });

        // Beacon thread
        executor.execute(() -> {
            while (running) {
                try {
                    long now = System.currentTimeMillis();
                    boolean removed = false;
                    for (Map.Entry<String, JSObject> e : lanPeers.entrySet()) {
                        if (now - e.getValue().optLong("lastSeenAt", 0) > 9000) {
                            lanPeers.remove(e.getKey());
                            removed = true;
                        }
                    }
                    if (removed) emitPeers();

                    if (!deviceId.isEmpty() && udpSocket != null && !udpSocket.isClosed()) {
                        JSONObject payload = new JSONObject();
                        payload.put("magic", "BEAM_V1");
                        payload.put("deviceId", deviceId);
                        payload.put("name", deviceName);
                        payload.put("kind", deviceKind);
                        payload.put("roomCode", roomCode);
                        payload.put("lanUrl", getLanUrl());
                        payload.put("lanToken", lanToken);
                        byte[] bytes = payload.toString().getBytes(StandardCharsets.UTF_8);
                        for (NetworkInterface nif : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                            if (!nif.isUp() || nif.isLoopback() || isSkippedAndroidInterface(nif.getName())) continue;
                            for (InterfaceAddress ia : nif.getInterfaceAddresses()) {
                                InetAddress bcast = ia.getBroadcast();
                                if (bcast != null) {
                                    try {
                                        udpSocket.send(new DatagramPacket(bytes, bytes.length, bcast, UDP_PORT));
                                    } catch (Exception ignored) {
                                    }
                                }
                            }
                        }
                        try {
                            udpSocket.send(new DatagramPacket(
                                    bytes, bytes.length, InetAddress.getByName("255.255.255.255"), UDP_PORT));
                        } catch (Exception ignored) {
                        }
                    }
                    Thread.sleep(2500);
                } catch (Exception ignored) {
                }
            }
        });
    }

    private void sendHttpHello(String peerLanUrl) {
        try {
            String base = peerLanUrl.endsWith("/") ? peerLanUrl.substring(0, peerLanUrl.length() - 1) : peerLanUrl;
            JSONObject payload = new JSONObject();
            payload.put("magic", "BEAM_V1");
            payload.put("deviceId", deviceId);
            payload.put("name", deviceName);
            payload.put("kind", deviceKind);
            payload.put("roomCode", roomCode);
            payload.put("lanUrl", getLanUrl());
            payload.put("lanToken", lanToken);
            byte[] bytes = payload.toString().getBytes(StandardCharsets.UTF_8);

            HttpURLConnection conn = (HttpURLConnection) new URL(base + "/beam-hello").openConnection();
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setConnectTimeout(4000);
            conn.setFixedLengthStreamingMode(bytes.length);
            conn.setRequestProperty("Content-Type", "application/json");
            try (OutputStream out = conn.getOutputStream()) {
                out.write(bytes);
                out.flush();
            }
            conn.getResponseCode();
            conn.disconnect();
        } catch (Exception ignored) {
        }
    }

    private void stopLanThreads() {
        running = false;
        outboxOffers.clear();
        try {
            if (httpServer != null) httpServer.close();
        } catch (Exception ignored) {
        }
        try {
            if (udpSocket != null) udpSocket.close();
        } catch (Exception ignored) {
        }
        try {
            if (multicastLock != null && multicastLock.isHeld()) multicastLock.release();
        } catch (Exception ignored) {
        }
        executor.shutdownNow();
    }
}
