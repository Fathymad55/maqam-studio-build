package com.fathymad55.ebaatli;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.ByteArrayOutputStream;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Minimal HTTP/1.1 server: one thread per connection, Content-Length bodies,
 * connection: close. Enough for ابعتلي's small JSON API and raw file uploads.
 */
public class HttpServer {

    public interface Handler {
        void handle(Request req, Response res) throws IOException;
    }

    public static class Request {
        public String method = "";
        public String path = "";
        public final Map<String, String> headers = new HashMap<>();
        public InputStream body;
        public long contentLength = 0;

        public String header(String name) {
            String v = headers.get(name.toLowerCase(Locale.US));
            return v == null ? "" : v;
        }

        public String bodyString() throws IOException {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            long left = contentLength;
            while (left > 0 && (n = body.read(buf, 0, (int) Math.min(buf.length, left))) > 0) {
                out.write(buf, 0, n);
                left -= n;
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    public static class Response {
        private final OutputStream out;
        private boolean sent = false;

        Response(OutputStream out) { this.out = out; }

        public void json(int status, String json) {
            if (sent) return;
            sent = true;
            try {
                byte[] b = json.getBytes(StandardCharsets.UTF_8);
                String head = "HTTP/1.1 " + status + " " + reason(status) + "\r\n"
                        + "Content-Type: application/json; charset=utf-8\r\n"
                        + "Content-Length: " + b.length + "\r\n"
                        + "Access-Control-Allow-Origin: *\r\n"
                        + "Connection: close\r\n\r\n";
                out.write(head.getBytes(StandardCharsets.UTF_8));
                out.write(b);
                out.flush();
            } catch (IOException ignored) { }
        }

        public void json(String json) { json(200, json); }

        private static String reason(int s) {
            switch (s) {
                case 200: return "OK";
                case 400: return "Bad Request";
                case 403: return "Forbidden";
                case 404: return "Not Found";
                case 409: return "Conflict";
                case 425: return "Too Early";
                case 500: return "Internal Server Error";
                default: return "OK";
            }
        }
    }

    private final int port;
    private final Handler handler;
    private ServerSocket server;
    private Thread thread;
    private volatile boolean running;

    public HttpServer(int port, Handler handler) {
        this.port = port;
        this.handler = handler;
    }

    public int start() throws IOException {
        server = new ServerSocket(port);
        server.setReuseAddress(true);
        running = true;
        thread = new Thread(() -> {
            while (running) {
                try {
                    final Socket s = server.accept();
                    s.setSoTimeout(300000);
                    Thread t = new Thread(() -> serve(s));
                    t.setDaemon(true);
                    t.start();
                } catch (IOException e) {
                    if (running) break;
                }
            }
        }, "ebaatli-http");
        thread.setDaemon(true);
        thread.start();
        return server.getLocalPort();
    }

    public int getPort() { return server == null ? port : server.getLocalPort(); }

    public void stop() {
        running = false;
        try { if (server != null) server.close(); } catch (IOException ignored) { }
        server = null;
    }

    private void serve(Socket socket) {
        try {
            InputStream in = socket.getInputStream();
            OutputStream out = socket.getOutputStream();
            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) { socket.close(); return; }

            Request req = new Request();
            String[] parts = requestLine.split(" ");
            if (parts.length >= 2) { req.method = parts[0]; req.path = parts[1]; }

            String line;
            while ((line = readLine(in)) != null && !line.isEmpty()) {
                int idx = line.indexOf(':');
                if (idx > 0) {
                    req.headers.put(line.substring(0, idx).trim().toLowerCase(Locale.US), line.substring(idx + 1).trim());
                }
            }
            try { req.contentLength = Long.parseLong(req.header("content-length")); } catch (Exception e) { req.contentLength = 0; }

            if (req.header("expect").toLowerCase(Locale.US).contains("100-continue")) {
                out.write("HTTP/1.1 100 Continue\r\n\r\n".getBytes(StandardCharsets.UTF_8));
                out.flush();
            }

            req.body = new BoundedInputStream(in, req.contentLength);
            handler.handle(req, new Response(out));
            try { socket.shutdownOutput(); } catch (IOException ignored) { }
        } catch (Exception e) {
            // client went away; nothing to answer
        } finally {
            try { socket.close(); } catch (IOException ignored) { }
        }
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) != -1) {
            if (c == '\n') break;
            if (c != '\r') buf.write(c);
            if (buf.size() > 16384) break;
        }
        if (c == -1 && buf.size() == 0) return null;
        return new String(buf.toByteArray(), StandardCharsets.UTF_8);
    }

    /** Reads at most `limit` bytes of the request body. */
    public static class BoundedInputStream extends InputStream {
        private final InputStream in;
        private long left;

        public BoundedInputStream(InputStream in, long limit) { this.in = in; this.left = limit; }

        @Override public int read() throws IOException {
            if (left <= 0) return -1;
            int b = in.read();
            if (b >= 0) left--;
            return b;
        }

        @Override public int read(byte[] b, int off, int len) throws IOException {
            if (left <= 0) return -1;
            int n = in.read(b, off, (int) Math.min(len, left));
            if (n > 0) left -= n;
            return n;
        }

        public long remaining() { return left; }
    }
}
