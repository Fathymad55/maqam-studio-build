package com.fathymad55.ebaatli;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

public class MainActivity extends Activity implements Receiver.Listener {

    private static final int REQ_FILES = 1001;
    private static final int REQ_FOLDER = 1002;

    private WebView web;
    private Receiver receiver;
    private Discovery discovery;
    private SharedPreferences prefs;
    private final Map<String, Transfer> transfers = new LinkedHashMap<>();
    private final Handler ui = new Handler(Looper.getMainLooper());
    private String pendingDeviceId = null;
    private boolean pushQueued = false;

    private String deviceId;
    private String deviceName;
    private String pin = "";
    private boolean receiveEnabled = true;

    static class Transfer {
        String id, direction, peer, title, status = "active", error = "";
        long total, done, speed, startedAt = System.currentTimeMillis(), tick;
    }

    /* ---------------- lifecycle ---------------- */
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences("ebaatli", MODE_PRIVATE);
        deviceId = prefs.getString("deviceId", "");
        if (deviceId == null || deviceId.isEmpty()) {
            deviceId = "and-" + Util.shortId();
            prefs.edit().putString("deviceId", deviceId).apply();
        }
        deviceName = prefs.getString("name", defaultName());
        pin = prefs.getString("pin", "");
        receiveEnabled = prefs.getBoolean("receive", true);

        web = new WebView(this);
        web.setBackgroundColor(0xFFEEF1F9);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setTextZoom(100);
        web.setWebViewClient(new WebViewClient());
        web.addJavascriptInterface(new Bridge(), "EbaatliAndroid");
        setContentView(web);
        web.loadUrl("file:///android_asset/ui/index.html");

        if (receiveEnabled) startNetworking();
        ui.postDelayed(this::tickProgress, 500);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (receiveEnabled && receiver == null) startNetworking();
        pushState();
    }

    @Override
    protected void onDestroy() {
        if (receiver != null) receiver.stop();
        if (discovery != null) discovery.stop();
        super.onDestroy();
    }

    private String defaultName() {
        String model = Build.MODEL == null ? "فون" : Build.MODEL;
        return model.length() > 22 ? model.substring(0, 22) : model;
    }

    /* ---------------- networking ---------------- */
    private void startNetworking() {
        if (receiver != null) return;
        try {
            receiver = new Receiver(new AndroidStorage(this), deviceId, deviceName, this);
            receiver.setPin(pin);
            receiver.start();
        } catch (Exception e) {
            receiver = null;
            toastUi("مش قادر أبدأ الاستقبال: " + e.getMessage());
            return;
        }
        if (discovery == null) {
            discovery = new Discovery(this, deviceId, deviceName);
            discovery.setTcpPort(receiver.getPort());
            discovery.onChange = this::pushState;
            discovery.start();
        }
    }

    private void stopNetworking() {
        if (receiver != null) { receiver.stop(); receiver = null; }
        if (discovery != null) { discovery.stop(); discovery = null; }
    }

    /* ---------------- state ---------------- */
    private void pushState() {
        if (pushQueued) return;
        pushQueued = true;
        ui.postDelayed(() -> {
            pushQueued = false;
            final String json = buildState().toString();
            runOnUiThread(() -> web.evaluateJavascript("window.__ebaatliEvent(" + JSONObject.quote(json) + ")", null));
        }, 150);
    }

    private JSONObject buildState() {
        JSONObject o = new JSONObject();
        try {
            o.put("version", BuildConfig.VERSION_NAME);
            JSONObject dev = new JSONObject();
            dev.put("id", deviceId);
            dev.put("name", deviceName);
            dev.put("platform", "android");
            dev.put("ip", Util.localIp());
            dev.put("port", receiver != null ? receiver.getPort() : 53310);
            o.put("device", dev);
            o.put("receiveEnabled", receiveEnabled);
            o.put("pinEnabled", pin != null && !pin.isEmpty());
            o.put("receiveDir", "Download/Ebaatli");

            JSONArray dv = new JSONArray();
            if (discovery != null) {
                for (Discovery.Device d : discovery.list()) {
                    dv.put(new JSONObject().put("id", d.id).put("name", d.name)
                            .put("platform", d.platform).put("ip", d.ip).put("port", d.port));
                }
            }
            o.put("devices", dv);

            JSONArray inc = new JSONArray();
            if (receiver != null) {
                for (Receiver.Session s : receiver.snapshot()) {
                    if (!"pending".equals(s.status)) continue;
                    JSONObject r = s.toJson();
                    inc.put(r);
                }
            }
            o.put("incoming", inc);

            JSONArray tr = new JSONArray();
            for (Transfer t : transfers.values()) {
                tr.put(new JSONObject().put("id", t.id).put("direction", t.direction).put("peer", t.peer)
                        .put("title", t.title).put("total", t.total).put("done", t.done)
                        .put("status", t.status).put("error", t.error).put("speed", t.speed));
            }
            o.put("transfers", tr);
            o.put("received", receivedJson());
        } catch (Exception ignored) { }
        return o;
    }

    private JSONArray receivedJson() {
        try {
            return new JSONArray(prefs.getString("received", "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    private void addReceived(String name, long size, String uri) {
        try {
            JSONArray arr = receivedJson();
            JSONArray out = new JSONArray();
            String when = new SimpleDateFormat("dd/MM HH:mm", new Locale("ar")).format(new Date());
            out.put(new JSONObject().put("name", name).put("size", size).put("uri", uri).put("when", when));
            for (int i = 0; i < arr.length() && i < 300; i++) out.put(arr.get(i));
            prefs.edit().putString("received", out.toString()).apply();
        } catch (Exception ignored) { }
    }

    /* ---------------- receiver callbacks ---------------- */
    @Override
    public void onRequest(final Receiver.Session s) {
        Transfer t = new Transfer();
        t.id = s.id;
        t.direction = "in";
        t.peer = s.fromName;
        t.title = "استقبال " + s.files.size() + " ملف";
        t.total = s.total;
        t.status = "waiting";
        transfers.put(s.id, t);
        ui.post(() -> { if (!isFinishing()) { toastUi(s.fromName + " عايز يبعتلك ملفات"); } });
        pushState();
    }

    @Override
    public void onSessionChanged(Receiver.Session s) {
        Transfer t = transfers.get(s.id);
        if (t != null) {
            if ("accepted".equals(s.status)) t.status = "active";
            if ("declined".equals(s.status)) { t.status = "error"; t.error = "مرفوض"; }
            if ("canceled".equals(s.status)) { t.status = "error"; t.error = "ملغي"; }
            if ("done".equals(s.status)) { t.status = "done"; t.done = t.total; }
        }
        pushState();
    }

    @Override
    public void onDone(Receiver.Session s) {
        Transfer t = transfers.get(s.id);
        if (t != null) { t.status = "done"; t.done = t.total; }
        for (Receiver.FileEntry f : s.files) addReceived(f.rel, f.size, f.uri == null ? "" : f.uri);
        toastUi("وصل " + s.files.size() + " ملف في Download/Ebaatli");
        pushState();
    }

    private void tickProgress() {
        if (receiver != null) {
            boolean dirty = false;
            for (Receiver.Session s : receiver.snapshot()) {
                if (!"accepted".equals(s.status)) continue;
                Transfer t = transfers.get(s.id);
                if (t == null) continue;
                long done = 0;
                for (Receiver.FileEntry f : s.files) done += f.written;
                if (done != t.done) {
                    long now = System.currentTimeMillis();
                    if (t.tick > 0 && now - t.tick > 250) t.speed = (done - t.done) * 1000 / (now - t.tick);
                    t.tick = now;
                    t.done = done;
                    dirty = true;
                }
            }
            if (dirty) pushState();
        }
        ui.postDelayed(this::tickProgress, 450);
    }

    private void toastUi(final String text) {
        runOnUiThread(() -> Toast.makeText(MainActivity.this, text, Toast.LENGTH_SHORT).show());
    }

    /* ---------------- sending ---------------- */
    private void startSending(String deviceIdTarget, List<Sender.Source> sources, String label) {
        Discovery.Device dev = null;
        if (discovery != null) {
            for (Discovery.Device d : discovery.list()) if (d.id.equals(deviceIdTarget)) dev = d;
        }
        if (dev == null || sources.isEmpty()) return;

        final Transfer t = new Transfer();
        t.id = "out-" + System.currentTimeMillis();
        t.direction = "out";
        t.peer = dev.name;
        t.title = sources.size() > 1 ? ("إرسال " + sources.size() + " ملف") : ("إرسال " + sources.get(0).name());
        for (Sender.Source s : sources) t.total += Math.max(0, s.size());
        transfers.put(t.id, t);
        pushState();

        final Discovery.Device target = dev;
        final boolean[] cancel = new boolean[]{false};
        new Thread(() -> {
            Sender.Result r = Sender.send(target.ip, target.port, deviceId, deviceName, sources, pin,
                    (done, total, speed) -> { t.done = done; t.total = total; t.speed = speed; pushState(); }, cancel);
            if (r.ok) {
                t.status = "done";
                t.done = t.total;
                toastUi("اتبعت لـ " + target.name);
            } else {
                t.status = "error";
                t.error = "declined".equals(r.error) ? "الجهاز التاني رفض"
                        : "wrong_code".equals(r.error) ? "كود غلط"
                        : "unreachable".equals(r.error) ? "الجهاز مش موجود"
                        : "timeout".equals(r.error) ? "مفيش رد"
                        : ("خطأ: " + r.error);
                toastUi("ما اتبعتش: " + t.error);
            }
            pushState();
        }, "ebaatli-send").start();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (resultCode != RESULT_OK || data == null) return;
        String target = pendingDeviceId;
        if (target == null) return;

        if (requestCode == REQ_FILES) {
            List<Sender.Source> sources = new ArrayList<>();
            if (data.getClipData() != null) {
                for (int i = 0; i < data.getClipData().getItemCount(); i++) {
                    Uri u = data.getClipData().getItemAt(i).getUri();
                    Sender.UriSource src = new Sender.UriSource(this, u, null);
                    sources.add(new Sender.UriSource(this, u, src.name()));
                }
            } else if (data.getData() != null) {
                Uri u = data.getData();
                Sender.UriSource src = new Sender.UriSource(this, u, null);
                sources.add(new Sender.UriSource(this, u, src.name()));
            }
            startSending(target, sources, "files");
        } else if (requestCode == REQ_FOLDER) {
            Uri tree = data.getData();
            if (tree == null) return;
            final String device = target;
            new Thread(() -> {
                List<Sender.Source> sources = walkTree(tree);
                runOnUiThread(() -> {
                    if (sources.isEmpty()) toastUi("المجلد فاضي");
                    else startSending(device, sources, "folder");
                });
            }).start();
        }
    }

    private List<Sender.Source> walkTree(Uri treeUri) {
        List<Sender.Source> out = new ArrayList<>();
        try {
            String rootId = DocumentsContract.getTreeDocumentId(treeUri);
            String base = displayName(treeUri, rootId);
            if (base == null || base.isEmpty()) base = "مجلد";
            walkNode(treeUri, rootId, base, out, 0);
        } catch (Exception ignored) { }
        return out;
    }

    private void walkNode(Uri treeUri, String docId, String rel, List<Sender.Source> out, int depth) {
        if (depth > 12 || out.size() > 4000) return;
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, docId);
        Cursor c = null;
        try {
            c = getContentResolver().query(children, new String[]{
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                    DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                    DocumentsContract.Document.COLUMN_MIME_TYPE
            }, null, null, null);
            while (c != null && c.moveToNext()) {
                String childId = c.getString(0);
                String name = c.getString(1);
                String mime = c.getString(2);
                String childRel = rel + "/" + name;
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    walkNode(treeUri, childId, childRel, out, depth + 1);
                } else {
                    Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, childId);
                    out.add(new Sender.UriSource(this, docUri, childRel));
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (c != null) c.close();
        }
    }

    private String displayName(Uri treeUri, String docId) {
        Cursor c = null;
        try {
            Uri doc = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
            c = getContentResolver().query(doc, new String[]{DocumentsContract.Document.COLUMN_DISPLAY_NAME}, null, null, null);
            if (c != null && c.moveToFirst()) return c.getString(0);
        } catch (Exception ignored) {
        } finally {
            if (c != null) c.close();
        }
        return "مجلد";
    }

    /* ---------------- JS bridge ---------------- */
    private class Bridge {

        @JavascriptInterface
        public String getState() { return buildState().toString(); }

        @JavascriptInterface
        public String setReceive(String on) {
            boolean enable = "true".equals(on) || "1".equals(on);
            receiveEnabled = enable;
            prefs.edit().putBoolean("receive", enable).apply();
            runOnUiThread(() -> { if (enable) startNetworking(); else stopNetworking(); });
            pushState();
            return buildState().toString();
        }

        @JavascriptInterface
        public String setName(String name) {
            String n = name == null ? "" : name.trim();
            if (!n.isEmpty() && n.length() <= 40) {
                deviceName = n;
                prefs.edit().putString("name", n).apply();
            }
            pushState();
            return buildState().toString();
        }

        @JavascriptInterface
        public String setPin(String on) {
            boolean enable = "true".equals(on) || "1".equals(on);
            pin = enable ? String.valueOf(1000 + (int) (Math.random() * 9000)) : "";
            prefs.edit().putString("pin", pin).apply();
            if (receiver != null) receiver.setPin(pin);
            pushState();
            return buildState().toString();
        }

        @JavascriptInterface
        public String pickAndSend(String deviceIdTarget) {
            pendingDeviceId = deviceIdTarget;
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try {
                    startActivityForResult(i, REQ_FILES);
                } catch (Exception e) {
                    toastUi("مفيش تطبيق لاختيار الملفات");
                }
            });
            return "{}";
        }

        @JavascriptInterface
        public String pickFolderAndSend(String deviceIdTarget) {
            pendingDeviceId = deviceIdTarget;
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                try {
                    startActivityForResult(i, REQ_FOLDER);
                } catch (Exception e) {
                    toastUi("مفيش تطبيق لاختيار المجلدات");
                }
            });
            return "{}";
        }

        @JavascriptInterface
        public String answer(String session, String accept) {
            if (receiver != null) receiver.answer(session, "true".equals(accept) || "1".equals(accept));
            pushState();
            return "{}";
        }

        @JavascriptInterface
        public String cancel(String id) {
            if (receiver != null) receiver.cancel(id);
            pushState();
            return "{}";
        }

        @JavascriptInterface
        public String openItem(String index) {
            try {
                int idx = Integer.parseInt(index);
                JSONArray arr = receivedJson();
                if (idx < 0 || idx >= arr.length()) return "{}";
                String uri = arr.getJSONObject(idx).optString("uri", "");
                String name = arr.getJSONObject(idx).optString("name", "");
                if (uri.isEmpty()) { toastUi("الملف مش موجود"); return "{}"; }
                Uri u = Uri.parse(uri);
                Intent i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(u, MediaStoreSaver.guessMime(name));
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } catch (Exception e) {
                toastUi("مفيش تطبيق يفتح الملف ده");
            }
            return "{}";
        }

        @JavascriptInterface
        public String openFolder() {
            runOnUiThread(() -> {
                try {
                    Intent i = new Intent(Intent.ACTION_VIEW);
                    i.setDataAndType(MediaStore.Downloads.EXTERNAL_CONTENT_URI, "vnd.android.document/directory");
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(i);
                } catch (Exception e) {
                    toastUi("الملفات في مجلد Download/Ebaatli");
                }
            });
            return "{}";
        }

        @JavascriptInterface
        public String addDevice(String ip) {
            final String clean = ip == null ? "" : ip.trim().replaceAll("^https?://", "").replaceAll(":\\d+$", "");
            if (!clean.matches("^\\d{1,3}(\\.\\d{1,3}){3}$")) return "{}";
            new Thread(() -> {
                Sender.Result probe = null;
                try {
                    java.net.HttpURLConnection c = (java.net.HttpURLConnection)
                            new java.net.URL("http://" + clean + ":53310/api/info").openConnection();
                    c.setConnectTimeout(5000);
                    c.setReadTimeout(5000);
                    int code = c.getResponseCode();
                    if (code == 200) {
                        java.io.InputStream in = c.getInputStream();
                        java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
                        byte[] b = new byte[4096];
                        int n;
                        while ((n = in.read(b)) > 0) bo.write(b, 0, n);
                        JSONObject o = new JSONObject(new String(bo.toByteArray(), "UTF-8"));
                        if (discovery != null) {
                            discovery.addManual(clean, o.optInt("port", 53310));
                            discovery.renameManual(clean, o.optString("name", "جهاز " + clean), o.optString("platform", "unknown"));
                        }
                        pushState();
                    } else {
                        toastUi("مفيش جهاز على " + clean);
                    }
                    c.disconnect();
                } catch (Exception e) {
                    toastUi("مفيش جهاز على " + clean);
                }
            }).start();
            return "{}";
        }
    }
}
