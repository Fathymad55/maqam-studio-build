package com.fathymad55.ebaatli;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Random;

/**
 * Plain-JVM test of the Android receiving stack (HttpServer + Receiver + protocol).
 * Runs without an emulator: the same classes the APK ships, exercised over real HTTP.
 * Build: javac -d out $(find . -name '*.java') ; run: java -cp out com.fathymad55.ebaatli.ProtocolTest
 */
public class ProtocolTest {

    static int pass = 0;
    static int fail = 0;

    static void check(String name, boolean ok, String detail) {
        if (ok) pass++; else fail++;
        System.out.println((ok ? "PASS " : "FAIL ") + name + (detail == null || detail.isEmpty() ? "" : " — " + detail));
    }

    static class TempStorage implements Receiver.Storage {
        final File root;
        TempStorage(File root) { this.root = root; }
        public File tempDirFor(String sessionId) { return new File(root, "tmp/" + sessionId); }
        public String save(File temp, String rel) {
            try {
                File out = new File(root, "saved/" + rel);
                File parent = out.getParentFile();
                if (parent != null) parent.mkdirs();
                if (out.exists()) out = new File(parent, System.currentTimeMillis() + "-" + out.getName());
                try (InputStream in = new FileInputStream(temp); OutputStream os = new FileOutputStream(out)) {
                    byte[] b = new byte[65536];
                    int n;
                    while ((n = in.read(b)) > 0) os.write(b, 0, n);
                }
                temp.delete();
                return out.getAbsolutePath();
            } catch (Exception e) {
                return "";
            }
        }
    }

    public static void main(String[] args) throws Exception {
        if (args.length >= 2 && "serve".equals(args[0])) {
            serve(Integer.parseInt(args[1]), args.length > 2 ? args[2] : null);
            return;
        }
        File root = new File(System.getProperty("java.io.tmpdir"), "ebaatli-jvm-" + System.currentTimeMillis());
        root.mkdirs();
        int port = 53611;

        final Receiver[] ref = new Receiver[1];
        Receiver rec = new Receiver(new TempStorage(root), "test-android", "فون الاختبار", new Receiver.Listener() {
            public void onRequest(Receiver.Session s) {
                if (s.fromName.contains("auto")) ref[0].answer(s.id, true);
                else if (s.fromName.contains("رفض")) ref[0].answer(s.id, false);
            }
            public void onSessionChanged(Receiver.Session s) { }
            public void onDone(Receiver.Session s) { }
        });
        ref[0] = rec;
        rec.setPreferredPort(port);
        rec.start();
        check("android http server starts", rec.getPort() == port, "port " + rec.getPort());

        // ---- info ----
        JSONObject info = get("http://127.0.0.1:" + port + "/api/info", "GET");
        check("info endpoint", info != null && "ebaatli".equals(info.optString("app")),
                info == null ? "no answer" : info.optString("name") + " / " + info.optString("platform"));

        // ---- real upload in two chunks with an offset ----
        File payload = new File(root, "payload.bin");
        Random rnd = new Random(7);
        byte[] data = new byte[3 * 1024 * 1024 + 12345];
        rnd.nextBytes(data);
        try (OutputStream os = new FileOutputStream(payload)) { os.write(data); }
        String want = sha256(data);

        JSONObject body = new JSONObject();
        body.put("from", new JSONObject().put("id", "win").put("name", "لابتوب").put("platform", "windows"));
        body.put("files", new org.json.JSONArray().put(new JSONObject()
                .put("name", "payload.bin").put("rel", "مجلد/payload.bin").put("size", data.length)));
        JSONObject created = post("http://127.0.0.1:" + port + "/api/request", body.toString());
        String session = created == null ? "" : created.optString("session", "");
        check("upload request accepted", !session.isEmpty(), "session " + session);

        // pending upload must be refused until the user answers
        int early = put("http://127.0.0.1:" + port + "/api/upload/" + session + "/0", payload, 0, 1024);
        check("upload blocked while pending", early == 425, "status " + early);

        rec.answer(session, true);
        Thread.sleep(150);

        int first = 1024 * 1024;
        int st1 = put("http://127.0.0.1:" + port + "/api/upload/" + session + "/0", payload, 0, first);
        JSONObject status = get("http://127.0.0.1:" + port + "/api/request/" + session, "GET");
        long offset = status == null ? -1 : status.optJSONArray("offsets").optLong(0, -1);
        check("first chunk stored", st1 == 200 && offset == first, "status " + st1 + ", offset " + offset);

        int st2 = put("http://127.0.0.1:" + port + "/api/upload/" + session + "/0", payload, first, data.length - first);
        check("resume from offset", st2 == 200, "second chunk from " + first);

        JSONObject done = post("http://127.0.0.1:" + port + "/api/request/" + session + "/done", "{}");
        check("finish accepted", done != null && done.optBoolean("ok"), done == null ? "no answer" : done.toString());

        File saved = new File(root, "saved/مجلد/payload.bin");
        check("file saved with Arabic folder", saved.exists(), saved.getAbsolutePath());
        check("bytes identical", saved.exists() && want.equals(sha256(readAll(saved))), "sha256 " + (saved.exists() ? want.substring(0, 16) : "missing"));

        // ---- refusal ----
        JSONObject refusedBody = new JSONObject();
        refusedBody.put("from", new JSONObject().put("id", "win").put("name", "رفض").put("platform", "windows"));
        refusedBody.put("files", new org.json.JSONArray().put(new JSONObject()
                .put("name", "no.txt").put("rel", "no.txt").put("size", 5)));
        JSONObject refused = post("http://127.0.0.1:" + port + "/api/request", refusedBody.toString());
        Thread.sleep(250);
        JSONObject st = refused == null ? null : get("http://127.0.0.1:" + port + "/api/request/" + refused.optString("session"), "GET");
        check("refusal recorded", st != null && "declined".equals(st.optString("status")),
                st == null ? "no answer" : st.optString("status"));

        // ---- PIN gate ----
        rec.setPin("9876");
        JSONObject pinBody = new JSONObject();
        pinBody.put("code", "0000");
        pinBody.put("from", new JSONObject().put("id", "win").put("name", "x").put("platform", "windows"));
        pinBody.put("files", new org.json.JSONArray().put(new JSONObject()
                .put("name", "pin.txt").put("rel", "pin.txt").put("size", 5)));
        JSONObject wrong = post("http://127.0.0.1:" + port + "/api/request", pinBody.toString());
        check("wrong code refused", wrong != null && "wrong_code".equals(wrong.optString("error")),
                wrong == null ? "no answer" : wrong.toString());
        pinBody.put("code", "9876");
        JSONObject right = post("http://127.0.0.1:" + port + "/api/request", pinBody.toString());
        check("right code accepted", right != null && right.has("session"), "session issued");

        rec.stop();
        System.out.println("\n" + (fail == 0 ? "ALL PASS" : "FAILURES") + " — " + pass + "/" + (pass + fail));
        System.exit(fail == 0 ? 0 : 1);
    }

    /** Runs the Android receiver standalone so another implementation (the Windows build) can talk to it. */
    static void serve(int port, String saveRoot) throws Exception {
        File root = new File(saveRoot != null ? saveRoot : System.getProperty("java.io.tmpdir"), "ebaatli-serve-" + System.currentTimeMillis());
        root.mkdirs();
        final Receiver[] ref = new Receiver[1];
        Receiver rec = new Receiver(new TempStorage(root), "android-serve", "فون الاختبار", new Receiver.Listener() {
            public void onRequest(Receiver.Session s) { System.out.println("REQUEST " + s.id + " files=" + s.files.size() + " total=" + s.total); ref[0].answer(s.id, true); }
            public void onSessionChanged(Receiver.Session s) { System.out.println("SESSION " + s.id + " " + s.status); }
            public void onDone(Receiver.Session s) { System.out.println("DONE " + s.id + " dir=" + root.getAbsolutePath()); }
        });
        ref[0] = rec;
        rec.setPreferredPort(port);
        int actual = rec.start();
        System.out.println("READY " + actual + " " + root.getAbsolutePath());
        System.out.flush();
        Thread.sleep(120000);
        rec.stop();
    }

    /* ---------- tiny http client ---------- */
    static JSONObject get(String url, String method) {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setRequestMethod(method);
            if ("POST".equals(method)) { c.setDoOutput(true); c.setFixedLengthStreamingMode(0); }
            c.setConnectTimeout(5000);
            c.setReadTimeout(8000);
            int code = c.getResponseCode();
            String text = read(new String[0], code >= 400 ? c.getErrorStream() : c.getInputStream());
            c.disconnect();
            return text.isEmpty() ? null : new JSONObject(text);
        } catch (Exception e) { return null; }
    }

    static JSONObject post(String url, String body) {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setConnectTimeout(5000);
            c.setReadTimeout(8000);
            byte[] b = body.getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(b.length);
            c.setRequestProperty("Content-Type", "application/json");
            try (OutputStream os = c.getOutputStream()) { os.write(b); }
            int code = c.getResponseCode();
            String text = read(new String[0], code >= 400 ? c.getErrorStream() : c.getInputStream());
            c.disconnect();
            return text.isEmpty() ? null : new JSONObject(text);
        } catch (Exception e) { return null; }
    }

    static int put(String url, File file, long offset, long length) {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setRequestMethod("PUT");
            c.setDoOutput(true);
            c.setConnectTimeout(5000);
            c.setReadTimeout(30000);
            c.setFixedLengthStreamingMode(length);
            c.setRequestProperty("Content-Type", "application/octet-stream");
            c.setRequestProperty("X-Offset", Long.toString(offset));
            try (InputStream in = new FileInputStream(file); OutputStream os = c.getOutputStream()) {
                long skip = offset;
                while (skip > 0) { long s = in.skip(skip); if (s <= 0) break; skip -= s; }
                byte[] b = new byte[65536];
                long left = length;
                int n;
                while (left > 0 && (n = in.read(b, 0, (int) Math.min(b.length, left))) > 0) {
                    os.write(b, 0, n);
                    left -= n;
                }
            }
            int code = c.getResponseCode();
            if (code >= 400) read(new String[0], c.getErrorStream()); else read(new String[0], c.getInputStream());
            c.disconnect();
            return code;
        } catch (Exception e) { return -1; }
    }

    static String read(String[] ignored, InputStream in) {
        if (in == null) return "";
        try (InputStream i = in) {
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            byte[] b = new byte[8192];
            int n;
            while ((n = i.read(b)) > 0) out.write(b, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } catch (Exception e) { return ""; }
    }

    static byte[] readAll(File f) {
        try (InputStream in = new FileInputStream(f)) {
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            byte[] b = new byte[8192];
            int n;
            while ((n = in.read(b)) > 0) out.write(b, 0, n);
            return out.toByteArray();
        } catch (Exception e) { return new byte[0]; }
    }

    static String sha256(byte[] data) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] d = md.digest(data);
            StringBuilder sb = new StringBuilder();
            for (byte b : d) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) { return ""; }
    }
}
