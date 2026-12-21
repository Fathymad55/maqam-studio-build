package com.fathymad55.ebaatli;

import android.content.Context;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.database.Cursor;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.List;

/** Sending side on Android. Same protocol as the Windows build. */
public class Sender {

    public interface Source {
        String name();
        String rel();
        long size();
        InputStream open() throws IOException;
    }

    public static class FileSource implements Source {
        private final File file;
        private final String rel;
        public FileSource(File f, String rel) { this.file = f; this.rel = rel; }
        public String name() { return file.getName(); }
        public String rel() { return rel; }
        public long size() { return file.length(); }
        public InputStream open() throws IOException { return new FileInputStream(file); }
    }

    public static class UriSource implements Source {
        private final Context ctx;
        private final Uri uri;
        private final String name;
        private final String rel;
        private final long size;

        public UriSource(Context ctx, Uri uri, String rel) {
            this.ctx = ctx;
            this.uri = uri;
            this.rel = rel;
            String n = "file";
            long sz = -1;
            try (Cursor c = ctx.getContentResolver().query(uri, null, null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    int ni = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    int si = c.getColumnIndex(OpenableColumns.SIZE);
                    if (ni >= 0) n = c.getString(ni);
                    if (si >= 0 && !c.isNull(si)) sz = c.getLong(si);
                }
            } catch (Exception ignored) { }
            this.name = n;
            this.size = sz;
        }

        public String name() { return name; }
        public String rel() { return rel; }
        public long size() { return size; }
        public InputStream open() throws IOException { return ctx.getContentResolver().openInputStream(uri); }
    }

    public interface Progress {
        void onProgress(long done, long total, long speed);
    }

    public static class Result {
        public boolean ok;
        public String error = "";
    }

    private static final int TIMEOUT = 15000;

    public static Result send(String ip, int port, String deviceId, String deviceName,
                              List<Source> files, String code, Progress progress, boolean[] cancel) {
        Result r = new Result();
        try {
            long total = 0;
            JSONArray arr = new JSONArray();
            for (Source f : files) {
                total += Math.max(0, f.size());
                arr.put(new JSONObject().put("name", f.name()).put("rel", f.rel()).put("size", Math.max(0, f.size())));
            }
            JSONObject body = new JSONObject();
            body.put("from", new JSONObject().put("id", deviceId).put("name", deviceName).put("platform", "android"));
            body.put("code", code == null ? "" : code);
            body.put("total", total);
            body.put("files", arr);

            JSONObject res = postJson("http://" + ip + ":" + port + "/api/request", body.toString());
            if (res == null) { r.error = "unreachable"; return r; }
            if (!res.has("session")) {
                String err = res.optString("error", "refused");
                r.error = "wrong_code".equals(err) ? "wrong_code" : "refused";
                return r;
            }
            String session = res.getString("session");

            long[] offsets = new long[files.size()];
            String status = "pending";
            long deadline = System.currentTimeMillis() + 185000;
            while (System.currentTimeMillis() < deadline) {
                if (cancel != null && cancel[0]) { get("http://" + ip + ":" + port + "/api/request/" + session + "/cancel", "POST"); r.error = "canceled"; return r; }
                JSONObject st = get("http://" + ip + ":" + port + "/api/request/" + session, "GET");
                if (st == null) { r.error = "lost"; return r; }
                status = st.optString("status", "pending");
                if ("declined".equals(status)) { r.error = "declined"; return r; }
                if ("canceled".equals(status)) { r.error = "canceled"; return r; }
                if ("accepted".equals(status)) {
                    JSONArray o = st.optJSONArray("offsets");
                    if (o != null) for (int i = 0; i < offsets.length && i < o.length(); i++) offsets[i] = o.optLong(i, 0);
                    break;
                }
                Thread.sleep(400);
            }
            if (!"accepted".equals(status)) { r.error = "timeout"; return r; }

            long baseDone = 0;
            long lastTick = System.currentTimeMillis();
            long lastBytes = 0;
            for (int i = 0; i < files.size(); i++) {
                Source f = files.get(i);
                long size = Math.max(0, f.size());
                long offset = offsets[i];
                int attempts = 0;
                while (offset < size) {
                    if (cancel != null && cancel[0]) { r.error = "canceled"; return r; }
                    try {
                        offset = putFile("http://" + ip + ":" + port + "/api/upload/" + session + "/" + i,
                                f, offset, size, baseDone, total, progress, lastTick, lastBytes);
                        lastTick = System.currentTimeMillis();
                        lastBytes = baseDone + offset;
                    } catch (OffsetMismatch e) {
                        offset = e.offset;
                    } catch (Exception e) {
                        attempts++;
                        if (attempts > 4) { r.error = "upload_failed"; return r; }
                        Thread.sleep(400L * attempts);
                        JSONObject st = get("http://" + ip + ":" + port + "/api/request/" + session, "GET");
                        if (st != null && st.optJSONArray("offsets") != null) {
                            offset = st.optJSONArray("offsets").optLong(i, offset);
                        }
                    }
                }
                baseDone += size;
                if (progress != null) progress.onProgress(baseDone, total, 0);
            }

            JSONObject fin = get("http://" + ip + ":" + port + "/api/request/" + session + "/done", "POST");
            if (fin == null) { r.error = "finish_failed"; return r; }
            r.ok = true;
            return r;
        } catch (Exception e) {
            r.error = e.getClass().getSimpleName();
            return r;
        }
    }

    private static class OffsetMismatch extends Exception {
        final long offset;
        OffsetMismatch(long o) { offset = o; }
    }

    private static long putFile(String url, Source f, long offset, long size, long baseDone, long total,
                                Progress progress, long lastTick, long lastBytes) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setRequestMethod("PUT");
            c.setDoOutput(true);
            c.setConnectTimeout(TIMEOUT);
            c.setReadTimeout(60000);
            c.setFixedLengthStreamingMode(size - offset);
            c.setRequestProperty("Content-Type", "application/octet-stream");
            c.setRequestProperty("X-Offset", Long.toString(offset));

            long sent = 0;
            long tick = lastTick;
            long tickBytes = lastBytes;
            try (InputStream in = f.open(); OutputStream out = c.getOutputStream()) {
                if (in == null) throw new IOException("no_stream");
                long skip = offset;
                while (skip > 0) {
                    long s = in.skip(skip);
                    if (s <= 0) break;
                    skip -= s;
                }
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    sent += n;
                    long now = System.currentTimeMillis();
                    if (progress != null && now - tick > 300) {
                        long speed = (baseDone + offset + sent - tickBytes) * 1000 / Math.max(1, now - tick);
                        progress.onProgress(baseDone + offset + sent, total, speed);
                        tick = now;
                        tickBytes = baseDone + offset + sent;
                    }
                }
            }

            int code = c.getResponseCode();
            String text = readAll(code >= 400 ? c.getErrorStream() : c.getInputStream());
            JSONObject o = text == null || text.isEmpty() ? new JSONObject() : new JSONObject(text);
            if (code == 200) return o.optLong("offset", offset + sent);
            if (code == 409) throw new OffsetMismatch(o.optLong("offset", 0));
            throw new IOException("upload_" + code);
        } finally {
            c.disconnect();
        }
    }

    private static JSONObject postJson(String url, String body) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setConnectTimeout(TIMEOUT);
            c.setReadTimeout(TIMEOUT);
            byte[] b = body.getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(b.length);
            c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            try (OutputStream out = c.getOutputStream()) { out.write(b); }
            int code = c.getResponseCode();
            String text = readAll(code >= 400 ? c.getErrorStream() : c.getInputStream());
            return text == null || text.isEmpty() ? new JSONObject() : new JSONObject(text);
        } catch (Exception e) {
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private static JSONObject get(String url, String method) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setRequestMethod(method);
            if ("POST".equals(method)) { c.setDoOutput(true); c.setFixedLengthStreamingMode(0); }
            c.setConnectTimeout(TIMEOUT);
            c.setReadTimeout(TIMEOUT);
            int code = c.getResponseCode();
            String text = readAll(code >= 400 ? c.getErrorStream() : c.getInputStream());
            return text == null || text.isEmpty() ? new JSONObject() : new JSONObject(text);
        } catch (Exception e) {
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private static String readAll(InputStream in) {
        if (in == null) return "";
        try (InputStream i = in) {
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = i.read(buf)) > 0) out.write(buf, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return "";
        }
    }
}
