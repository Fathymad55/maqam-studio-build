package com.fathymad55.ebaatli;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.Collections;

public class Util {

    /** Best local IPv4 on the Wi-Fi / hotspot interface. */
    public static String localIp() {
        String best = "";
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                String name = ni.getName() == null ? "" : ni.getName().toLowerCase();
                for (InetAddress addr : Collections.list(ni.getInetAddresses())) {
                    if (!(addr instanceof Inet4Address)) continue;
                    String ip = addr.getHostAddress();
                    if (ip == null || ip.startsWith("127.")) continue;
                    boolean wifiish = name.startsWith("wlan") || name.startsWith("ap") || name.startsWith("swlan")
                            || name.startsWith("eth") || name.startsWith("rndis");
                    if (wifiish || best.isEmpty()) {
                        best = ip;
                        if (wifiish) return ip;
                    }
                }
            }
        } catch (Exception ignored) { }
        return best;
    }

    public static String safeSegment(String s) {
        if (s == null) return "file";
        String out = s.replaceAll("[\\u0000-\\u001f\\u007f]", "")
                .replace('\\', '_').replace('/', '_').trim();
        if (out.isEmpty() || out.equals(".") || out.equals("..")) out = "file";
        if (out.length() > 120) out = out.substring(0, 120);
        return out;
    }

    public static String shortId() {
        return Long.toString(System.currentTimeMillis(), 36) + Integer.toString((int) (Math.random() * 1296), 36);
    }

    public static String humanSize(long b) {
        if (b < 1024) return b + " B";
        if (b < 1024L * 1024) return String.format(java.util.Locale.US, "%.1f KB", b / 1024.0);
        if (b < 1024L * 1024 * 1024) return String.format(java.util.Locale.US, "%.1f MB", b / 1048576.0);
        return String.format(java.util.Locale.US, "%.2f GB", b / 1073741824.0);
    }
}
