package com.fathymad55.ebaatli;

import android.content.Context;
import android.net.wifi.WifiManager;

import org.json.JSONObject;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.MulticastSocket;
import java.net.NetworkInterface;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Finds other ابعتلي devices on the same Wi-Fi / hotspot (multicast + broadcast). */
public class Discovery {

    public static final String GROUP = "239.255.42.99";
    public static final int UDP_PORT = 53311;

    public static class Device {
        public String id;
        public String name;
        public String platform;
        public String ip;
        public int port = 53310;
        public long lastSeen = System.currentTimeMillis();
    }

    private final Context ctx;
    private final String deviceId;
    private final String deviceName;
    private final Map<String, Device> devices = new LinkedHashMap<>();
    private MulticastSocket multi;
    private DatagramSocket sender;
    private WifiManager.MulticastLock lock;
    private volatile boolean running;
    private Thread rx;
    private Thread tx;
    private int tcpPort = 53310;

    public Discovery(Context ctx, String deviceId, String deviceName) {
        this.ctx = ctx.getApplicationContext();
        this.deviceId = deviceId;
        this.deviceName = deviceName;
    }

    public void setTcpPort(int p) { this.tcpPort = p; }

    public synchronized List<Device> list() {
        List<Device> out = new ArrayList<>(devices.values());
        Collections.sort(out, (a, b) -> a.name.compareTo(b.name));
        return out;
    }

    public synchronized Device addManual(String ip, int port) {
        Device d = new Device();
        d.id = "manual:" + ip + ":" + port;
        d.name = "جهاز " + ip;
        d.platform = "unknown";
        d.ip = ip;
        d.port = port;
        devices.put(d.id, d);
        return d;
    }

    public synchronized void renameManual(String ip, String name, String platform) {
        for (Device d : devices.values()) {
            if (ip.equals(d.ip)) { d.name = name; d.platform = platform; }
        }
    }

    public void start() {
        if (running) return;
        running = true;
        try {
            WifiManager wm = (WifiManager) ctx.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                lock = wm.createMulticastLock("ebaatli");
                lock.setReferenceCounted(true);
                lock.acquire();
            }
        } catch (Exception ignored) { }

        try {
            multi = new MulticastSocket(UDP_PORT);
            multi.setReuseAddress(true);
            multi.setTimeToLive(4);
            InetAddress group = InetAddress.getByName(GROUP);
            try {
                NetworkInterface wifi = NetworkInterface.getByName("wlan0");
                if (wifi != null) multi.joinGroup(new InetSocketAddress(group, UDP_PORT), wifi);
                else multi.joinGroup(group);
            } catch (Exception e) {
                try { multi.joinGroup(group); } catch (Exception ignored) { }
            }
        } catch (Exception e) {
            multi = null;
        }

        try { sender = new DatagramSocket(); sender.setBroadcast(true); } catch (Exception ignored) { }

        rx = new Thread(this::receiveLoop, "ebaatli-disc-rx");
        rx.setDaemon(true);
        rx.start();
        tx = new Thread(this::announceLoop, "ebaatli-disc-tx");
        tx.setDaemon(true);
        tx.start();
    }

    public void stop() {
        running = false;
        try { if (multi != null) multi.close(); } catch (Exception ignored) { }
        try { if (sender != null) sender.close(); } catch (Exception ignored) { }
        multi = null;
        sender = null;
        if (lock != null && lock.isHeld()) { try { lock.release(); } catch (Exception ignored) { } }
        synchronized (this) { devices.clear(); }
    }

    private void receiveLoop() {
        byte[] buf = new byte[2048];
        while (running && multi != null) {
            try {
                DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                multi.receive(pkt);
                String text = new String(pkt.getData(), 0, pkt.getLength(), "UTF-8");
                JSONObject o = new JSONObject(text);
                if (!"ebaatli".equals(o.optString("app"))) continue;
                String id = o.optString("id");
                if (id.isEmpty() || id.equals(deviceId)) continue;
                Device d = new Device();
                d.id = id;
                d.name = o.optString("name", "جهاز");
                d.platform = o.optString("platform", "unknown");
                d.ip = pkt.getAddress().getHostAddress();
                d.port = o.optInt("port", 53310);
                d.lastSeen = System.currentTimeMillis();
                boolean changed;
                synchronized (this) {
                    Device prev = devices.get(id);
                    changed = prev == null || !prev.name.equals(d.name) || !prev.ip.equals(d.ip);
                    devices.put(id, d);
                    pruneLocked();
                }
                if (changed && onChange != null) onChange.run();
            } catch (Exception e) {
                if (!running) break;
            }
        }
    }

    private void pruneLocked() {
        long now = System.currentTimeMillis();
        devices.values().removeIf(d -> now - d.lastSeen > 9000 && !d.id.startsWith("manual:"));
    }

    private void announceLoop() {
        while (running) {
            try {
                JSONObject o = new JSONObject();
                o.put("app", "ebaatli");
                o.put("proto", 1);
                o.put("id", deviceId);
                o.put("name", deviceName);
                o.put("platform", "android");
                o.put("port", tcpPort);
                byte[] data = o.toString().getBytes("UTF-8");
                InetAddress group = InetAddress.getByName(GROUP);
                DatagramPacket p1 = new DatagramPacket(data, data.length, group, UDP_PORT);
                if (multi != null) { try { multi.send(p1); } catch (Exception ignored) { } }
                if (sender != null) {
                    try {
                        DatagramPacket p2 = new DatagramPacket(data, data.length, InetAddress.getByName("255.255.255.255"), UDP_PORT);
                        sender.send(p2);
                    } catch (Exception ignored) { }
                }
            } catch (Exception ignored) { }
            try { Thread.sleep(2500); } catch (InterruptedException e) { break; }
        }
    }

    public Runnable onChange;
}
