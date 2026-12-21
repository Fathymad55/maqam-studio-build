package com.fathymad55.ebaatli;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Receiving side on Android: sessions, resumable uploads, saving into Downloads. */
public class Receiver {

    /** Where partial files live and where finished files are saved. Android supplies MediaStore; tests supply a temp folder. */
    public interface Storage {
        File tempDirFor(String sessionId);
        String save(File temp, String rel);
    }

    public interface Listener {
        void onRequest(Session s);
        void onSessionChanged(Session s);
        void onDone(Session s);
    }

    public static class FileEntry {
        public String name;
        public String rel;
        public long size;
        public long written;
        public File temp;
        public String uri;
    }

    public static class Session {
        public String id;
        public String fromName = "جهاز";
        public String fromPlatform = "unknown";
        public String fromId = "";
        public String status = "pending";   // pending | accepted | declined | canceled | done
        public long total;
        public String code = "";
        public long createdAt = System.currentTimeMillis();
        public final List<FileEntry> files = new ArrayList<>();

        public JSONObject toJson() throws Exception {
            JSONObject o = new JSONObject();
            o.put("session", id);
            o.put("status", status);
            o.put("total", total);
            o.put("code", code);
            o.put("from", new JSONObject().put("name", fromName).put("platform", fromPlatform).put("id", fromId));
            JSONArray arr = new JSONArray();
            for (FileEntry f : files) {
                arr.put(new JSONObject().put("name", f.rel).put("size", f.size).put("written", f.written));
            }
            o.put("files", arr);
            return o;
        }
    }

    private final Storage storage;
    private final Map<String, Session> sessions = new LinkedHashMap<>();
    private final Listener listener;
    private HttpServer server;
    private String pin = "";
    private final String deviceId;
    private final String deviceName;
    private int port = 53310;
    private int preferredPort = 53310;

    public Receiver(Storage storage, String deviceId, String deviceName, Listener listener) {
        this.storage = storage;
        this.deviceId = deviceId;
        this.deviceName = deviceName;
        this.listener = listener;
    }

    public void setPreferredPort(int p) { this.preferredPort = p; }
    public void setPin(String pin) { this.pin = pin == null ? "" : pin; }
    public String getPin() { return pin; }
    public int getPort() { return port; }
    public boolean isRunning() { return server != null; }

    public synchronized List<Session> snapshot() {
        return new ArrayList<>(sessions.values());
    }

    public int start() throws Exception {
        if (server != null) return port;
        HttpServer s = new HttpServer(preferredPort, this::handle);
        port = s.start();
        server = s;
        return port;
    }

    public void stop() {
        if (server != null) { server.stop(); server = null; }
    }

    public synchronized Session get(String id) { return sessions.get(id); }

    public void answer(String id, boolean accept) {
        Session s;
        synchronized (this) { s = sessions.get(id); }
        if (s == null) return;
        synchronized (s) {
            if (!"pending".equals(s.status)) return;
            s.status = accept ? "accepted" : "declined";
        }
        if (listener != null) listener.onSessionChanged(s);
    }

    public void cancel(String id) {
        Session s;
        synchronized (this) { s = sessions.get(id); }
        if (s == null) return;
        synchronized (s) { s.status = "canceled"; }
        if (listener != null) listener.onSessionChanged(s);
    }

    /* ---------------- http ---------------- */
    private void handle(HttpServer.Request req, HttpServer.Response res) throws java.io.IOException {
        try {
            route(req, res);
        } catch (Exception e) {
            e.printStackTrace();
            res.json(500, "{\"error\":\"server_error\"}");
        }
    }

    private void route(HttpServer.Request req, HttpServer.Response res) throws Exception {
        String path = req.path;
        String[] p = path.split("/");

        if ("GET".equals(req.method) && "/api/info".equals(path)) {
            JSONObject o = new JSONObject();
            o.put("app", "ebaatli").put("proto", 1).put("id", deviceId).put("name", deviceName)
                    .put("platform", "android").put("port", port).put("pinRequired", !pin.isEmpty());
            res.json(200, o.toString());
            return;
        }

        if ("POST".equals(req.method) && "/api/request".equals(path)) {
            createSession(req.bodyString(), res);
            return;
        }

        // /api/request/<id>            GET status
        // /api/request/<id>/done       POST finish
        // /api/request/<id>/cancel     POST cancel
        if (p.length >= 4 && "api".equals(p[1]) && "request".equals(p[2])) {
            Session s;
            synchronized (this) { s = sessions.get(p[3]); }
            if (s == null) { res.json(404, "{\"error\":\"no_session\"}"); return; }
            if ("GET".equals(req.method) && p.length == 4) {
                JSONObject o = new JSONObject();
                o.put("status", s.status);
                JSONArray offs = new JSONArray();
                JSONArray sizes = new JSONArray();
                for (FileEntry f : s.files) { offs.put(f.written); sizes.put(f.size); }
                o.put("offsets", offs);
                o.put("sizes", sizes);
                res.json(200, o.toString());
                return;
            }
            if ("POST".equals(req.method) && p.length >= 5 && "done".equals(p[4])) {
                boolean complete = true;
                for (FileEntry f : s.files) if (f.written < f.size) complete = false;
                if (!complete) { res.json(409, "{\"error\":\"incomplete\"}"); return; }
                s.status = "done";
                JSONArray saved = new JSONArray();
                for (FileEntry f : s.files) {
                    String uri = storage.save(f.temp, f.rel);
                    f.uri = uri;
                    if (f.temp != null) f.temp.delete();
                    saved.put(new JSONObject().put("name", f.rel).put("size", f.size).put("uri", uri == null ? "" : uri));
                }
                if (listener != null) listener.onDone(s);
                res.json(200, new JSONObject().put("ok", true).put("files", saved).toString());
                return;
            }
            if ("POST".equals(req.method) && p.length >= 5 && "cancel".equals(p[4])) {
                cancel(p[3]);
                res.json(200, "{\"ok\":true}");
                return;
            }
        }

        if ("PUT".equals(req.method) && p.length >= 5 && "api".equals(p[1]) && "upload".equals(p[2])) {
            upload(req, res, p[3], Integer.parseInt(p[4]));
            return;
        }

        res.json(404, "{\"error\":\"not_found\"}");
    }

    private void createSession(String body, HttpServer.Response res) throws Exception {
        JSONObject in = new JSONObject(body == null || body.isEmpty() ? "{}" : body);
        JSONArray files = in.optJSONArray("files");
        if (files == null || files.length() == 0) { res.json(400, "{\"error\":\"no_files\"}"); return; }
        if (files.length() > 5000) { res.json(400, "{\"error\":\"too_many_files\"}"); return; }

        String gotCode = in.optString("code", "");
        if (!pin.isEmpty() && !pin.equals(gotCode)) { res.json(403, "{\"error\":\"wrong_code\"}"); return; }

        Session s = new Session();
        s.id = Util.shortId();
        s.code = pin;
        JSONObject from = in.optJSONObject("from");
        if (from != null) {
            s.fromName = from.optString("name", "جهاز");
            s.fromPlatform = from.optString("platform", "unknown");
            s.fromId = from.optString("id", "");
        }
        File dir = storage.tempDirFor(s.id);
        if (dir != null) dir.mkdirs();
        for (int i = 0; i < files.length(); i++) {
            JSONObject f = files.getJSONObject(i);
            FileEntry e = new FileEntry();
            e.name = f.optString("name", "file");
            String rel = f.optString("rel", e.name);
            String[] parts = rel.split("[/\\\\]+");
            StringBuilder clean = new StringBuilder();
            for (String part : parts) {
                if (part.trim().isEmpty()) continue;
                if (clean.length() > 0) clean.append('/');
                clean.append(Util.safeSegment(part));
            }
            e.rel = clean.length() == 0 ? Util.safeSegment(e.name) : clean.toString();
            e.size = Math.max(0, f.optLong("size", 0));
            e.temp = new File(dir, i + ".part");
            try { if (!e.temp.exists()) e.temp.createNewFile(); } catch (Exception ignored) { }
            s.files.add(e);
            s.total += e.size;
        }

        synchronized (this) { sessions.put(s.id, s); }
        res.json(200, new JSONObject().put("session", s.id).put("status", "pending").toString());
        if (listener != null) listener.onRequest(s);

        // expire unanswered requests after 3 minutes
        new Thread(() -> {
            try { Thread.sleep(180000); } catch (InterruptedException ignored) { }
            synchronized (s) { if ("pending".equals(s.status)) s.status = "declined"; }
            if (listener != null) listener.onSessionChanged(s);
        }).start();
    }

    private void upload(HttpServer.Request req, HttpServer.Response res, String sessionId, int index) throws Exception {
        Session s;
        synchronized (this) { s = sessions.get(sessionId); }
        if (s == null) { res.json(404, "{\"error\":\"no_session\"}"); return; }
        if ("declined".equals(s.status) || "canceled".equals(s.status)) { res.json(403, "{\"error\":\"" + s.status + "\"}"); return; }
        if ("pending".equals(s.status)) { res.json(425, "{\"error\":\"pending\"}"); return; }
        if (index < 0 || index >= s.files.size()) { res.json(400, "{\"error\":\"bad_index\"}"); return; }
        FileEntry f = s.files.get(index);

        long offset = 0;
        try { offset = Long.parseLong(req.header("x-offset")); } catch (Exception ignored) { }
        if (offset < 0) offset = 0;
        if (offset > f.written) {
            res.json(409, new JSONObject().put("error", "offset_mismatch").put("offset", f.written).toString());
            return;
        }

        RandomAccessFile raf = new RandomAccessFile(f.temp, "rw");
        try {
            raf.seek(offset);
            if (offset == 0) raf.setLength(0);
            f.written = offset;
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = req.body.read(buf)) > 0) {
                if ("declined".equals(s.status) || "canceled".equals(s.status)) break;
                raf.write(buf, 0, n);
                f.written += n;
                if (f.written > f.size) f.written = f.size;
            }
        } finally {
            raf.close();
        }
        res.json(200, new JSONObject().put("ok", true).put("offset", f.written).put("size", f.size).toString());
    }
}
