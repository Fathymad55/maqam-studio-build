package com.fathymad55.ebaatli;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.webkit.MimeTypeMap;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

/** Saves received files into the phone's Downloads/Ebaatli folder. */
public class MediaStoreSaver {

    public static String save(Context ctx, File temp, String rel) {
        if (temp == null || !temp.exists()) return "";
        String cleanRel = rel == null ? "file" : rel.replace('\\', '/');
        int slash = cleanRel.lastIndexOf('/');
        String sub = slash > 0 ? cleanRel.substring(0, slash) : "";
        String name = slash >= 0 ? cleanRel.substring(slash + 1) : cleanRel;
        String mime = guessMime(name);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                ContentResolver cr = ctx.getContentResolver();
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                String dir = "Download/Ebaatli" + (sub.isEmpty() ? "" : "/" + sub);
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, dir);
                v.put(MediaStore.MediaColumns.IS_PENDING, 1);
                Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (uri == null) return legacySave(temp, cleanRel);
                try (OutputStream out = cr.openOutputStream(uri)) {
                    copy(temp, out);
                }
                ContentValues done = new ContentValues();
                done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                cr.update(uri, done, null, null);
                return uri.toString();
            } catch (Exception e) {
                return legacySave(temp, cleanRel);
            }
        }
        return legacySave(temp, cleanRel);
    }

    @SuppressWarnings("deprecation")
    private static String legacySave(File temp, String rel) {
        try {
            File root = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Ebaatli");
            File target = new File(root, rel);
            File parent = target.getParentFile();
            if (parent != null) parent.mkdirs();
            File out = unique(target);
            try (OutputStream os = new FileOutputStream(out)) { copy(temp, os); }
            return Uri.fromFile(out).toString();
        } catch (Exception e) {
            return "";
        }
    }

    private static File unique(File f) {
        if (!f.exists()) return f;
        String name = f.getName();
        String base = name;
        String ext = "";
        int dot = name.lastIndexOf('.');
        if (dot > 0) { base = name.substring(0, dot); ext = name.substring(dot); }
        for (int i = 1; i < 10000; i++) {
            File cand = new File(f.getParentFile(), base + " (" + i + ")" + ext);
            if (!cand.exists()) return cand;
        }
        return new File(f.getParentFile(), base + "-" + System.currentTimeMillis() + ext);
    }

    private static void copy(File src, OutputStream out) throws Exception {
        try (InputStream in = new FileInputStream(src)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        }
    }

    public static String guessMime(String name) {
        String ext = MimeTypeMap.getFileExtensionFromUrl(name.replace(" ", "%20"));
        if (ext != null && !ext.isEmpty()) {
            String m = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext.toLowerCase());
            if (m != null) return m;
        }
        return "application/octet-stream";
    }
}
