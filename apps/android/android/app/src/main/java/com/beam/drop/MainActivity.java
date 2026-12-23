package com.beam.drop;

import android.content.ClipData;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.util.ArrayList;

public class MainActivity extends BridgeActivity {
    private static JSObject pendingShare = null;

    public static synchronized JSObject consumePendingShare() {
        JSObject cur = pendingShare;
        pendingShare = null;
        return cur;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(BeamNativePlugin.class);
        super.onCreate(savedInstanceState);
        handleShareIntent(getIntent(), false);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleShareIntent(intent, true);
    }

    private JSObject describeUri(Uri uri) {
        JSObject obj = new JSObject();
        obj.put("uri", uri.toString());
        String mime = getContentResolver().getType(uri);
        obj.put("mimeType", mime != null ? mime : "application/octet-stream");

        String name = "shared-file";
        long size = 0;
        try (Cursor cursor = getContentResolver().query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                int sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE);
                if (nameIdx >= 0 && cursor.getString(nameIdx) != null) {
                    name = cursor.getString(nameIdx);
                }
                if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                    size = cursor.getLong(sizeIdx);
                }
            }
        } catch (Exception ignored) {
        }
        obj.put("name", name);
        obj.put("size", size);
        return obj;
    }

    private void handleShareIntent(Intent intent, boolean liveEmit) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            return;
        }

        JSObject bundle = new JSObject();
        String sharedText = intent.getStringExtra(Intent.EXTRA_TEXT);
        if (sharedText != null && !sharedText.trim().isEmpty()) {
            bundle.put("text", sharedText.trim());
        }

        JSArray files = new JSArray();
        if (Intent.ACTION_SEND.equals(action)) {
            Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (uri != null) {
                files.put(describeUri(uri));
            }
        } else {
            ArrayList<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) {
                for (Uri uri : list) {
                    if (uri != null) files.put(describeUri(uri));
                }
            } else if (intent.getClipData() != null) {
                ClipData cd = intent.getClipData();
                for (int i = 0; i < cd.getItemCount(); i++) {
                    Uri u = cd.getItemAt(i).getUri();
                    if (u != null) files.put(describeUri(u));
                }
            }
        }

        if (files.length() > 0) {
            bundle.put("files", files);
        }

        if (!bundle.has("text") && files.length() == 0) return;

        synchronized (MainActivity.class) {
            pendingShare = bundle;
        }
        if (liveEmit) {
            BeamNativePlugin.emitShare(bundle);
        }
    }
}
