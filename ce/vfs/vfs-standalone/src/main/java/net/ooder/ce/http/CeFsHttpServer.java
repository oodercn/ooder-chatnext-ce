package net.ooder.ce.http;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import net.ooder.ce.fs.CeFsBackend;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Paths;
import java.util.Map;
import java.util.concurrent.Executors;

/**
 * CE 5.1 轻量 VFS HTTP 服务（reference only, not for production）。
 *
 * <p>只暴露最小读写面，用于本地/单机验证"对话产物写入 VFS 并读回"：
 * <ul>
 *   <li>{@code GET /health} 健康检查</li>
 *   <li>{@code GET /artifacts} 列出键</li>
 *   <li>{@code PUT /artifacts/{key}} 写入文本</li>
 *   <li>{@code GET /artifacts/{key}} 读回文本</li>
 *   <li>{@code DELETE /artifacts/{key}} 删除</li>
 * </ul>
 * 不做鉴权、TLS、分片、HA 与跨进程一致性；集合名固定为 {@code artifacts}。</p>
 */
public final class CeFsHttpServer implements AutoCloseable {

    private static final int MAX_BODY = 1 << 20;
    private static final String COLLECTION = "artifacts";
    /** 允许浏览器端（本地验收页/未来 chatnext-min）跨源调用；默认 *，可用系统属性收紧。 */
    private static final String CORS_ORIGIN = System.getProperty("ooder.ce.http.cors-origin", "*");

    private final CeFsBackend fs;
    private final int requestedPort;
    private HttpServer server;

    public CeFsHttpServer(CeFsBackend fs, int port) {
        if (fs == null) throw new IllegalArgumentException("fs 不能为 null");
        this.fs = fs;
        this.requestedPort = port;
    }

    /** 启动并返回实际端口（传 0 时由系统分配，便于测试）。 */
    public int start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("0.0.0.0", requestedPort), 0);
        server.createContext("/health", this::handleHealth);
        server.createContext("/artifacts", this::handleArtifacts);
        server.setExecutor(Executors.newFixedThreadPool(4));
        server.start();
        return server.getAddress().getPort();
    }

    public int port() {
        return server == null ? -1 : server.getAddress().getPort();
    }

    @Override
    public void close() {
        if (server != null) server.stop(0);
    }

    private void handleHealth(HttpExchange ex) throws IOException {
        cors(ex);
        if (preflight(ex)) return;
        if (!"GET".equalsIgnoreCase(ex.getRequestMethod())) {
            send(ex, 405, "application/json", "{\"error\":\"method_not_allowed\"}");
            return;
        }
        send(ex, 200, "application/json",
                "{\"status\":\"UP\",\"provider\":\"" + json(fs.getProviderType())
                        + "\",\"root\":\"" + json(fs.root().toString()) + "\"}");
    }

    private void handleArtifacts(HttpExchange ex) throws IOException {
        cors(ex);
        if (preflight(ex)) return;
        try {
            String path = ex.getRequestURI().getPath();
            String key = path.length() > "/artifacts".length()
                    ? URLDecoder.decode(path.substring("/artifacts".length() + 1), StandardCharsets.UTF_8)
                    : "";
            String method = ex.getRequestMethod().toUpperCase();
            if (key.isBlank()) {
                if ("GET".equals(method)) {
                    Map<String, String> all = fs.getAll(COLLECTION, String.class);
                    StringBuilder sb = new StringBuilder("{\"keys\":[");
                    boolean first = true;
                    for (String k : all.keySet()) {
                        if (!first) sb.append(',');
                        sb.append('"').append(json(k)).append('"');
                        first = false;
                    }
                    sb.append("]}");
                    send(ex, 200, "application/json", sb.toString());
                } else {
                    send(ex, 405, "application/json", "{\"error\":\"method_not_allowed\"}");
                }
                return;
            }
            switch (method) {
                case "GET" -> {
                    var got = fs.get(COLLECTION, key, String.class);
                    if (got.isPresent()) {
                        send(ex, 200, "text/plain; charset=utf-8", got.get());
                    } else {
                        send(ex, 404, "application/json", "{\"error\":\"not_found\",\"key\":\"" + json(key) + "\"}");
                    }
                }
                case "PUT" -> {
                    byte[] body = ex.getRequestBody().readNBytes(MAX_BODY + 1);
                    if (body.length > MAX_BODY) {
                        send(ex, 413, "application/json", "{\"error\":\"payload_too_large\",\"max\":" + MAX_BODY + "}");
                        return;
                    }
                    fs.put(COLLECTION, key, new String(body, StandardCharsets.UTF_8));
                    send(ex, 201, "application/json", "{\"key\":\"" + json(key) + "\",\"stored\":true}");
                }
                case "DELETE" -> {
                    fs.remove(COLLECTION, key);
                    ex.sendResponseHeaders(204, -1);
                    ex.close();
                }
                default -> send(ex, 405, "application/json", "{\"error\":\"method_not_allowed\"}");
            }
        } catch (RuntimeException e) {
            send(ex, 500, "application/json", "{\"error\":\"internal_error\",\"message\":\"" + json(String.valueOf(e.getMessage())) + "\"}");
        }
    }

    private static void cors(HttpExchange ex) {
        ex.getResponseHeaders().set("Access-Control-Allow-Origin", CORS_ORIGIN);
        ex.getResponseHeaders().set("Access-Control-Allow-Methods", "GET,PUT,DELETE,OPTIONS");
        ex.getResponseHeaders().set("Access-Control-Allow-Headers", "Content-Type");
        ex.getResponseHeaders().set("Vary", "Origin");
    }

    private static boolean preflight(HttpExchange ex) throws IOException {
        if (!"OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) return false;
        ex.sendResponseHeaders(204, -1);
        ex.close();
        return true;
    }

    private static void send(HttpExchange ex, int status, String contentType, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().set("Content-Type", contentType);
        ex.sendResponseHeaders(status, bytes.length);
        try (OutputStream out = ex.getResponseBody()) {
            out.write(bytes);
        }
    }

    private static String json(String s) {
        if (s == null) return "";
        StringBuilder sb = new StringBuilder(s.length() + 8);
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                default -> {
                    if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
                    else sb.append(c);
                }
            }
        }
        return sb.toString();
    }

    public static void main(String[] args) throws Exception {
        int port = Integer.getInteger("ooder.ce.http.port", 5341);
        String root = System.getProperty("ooder.ce.fs.path", "./data/ce-fs");
        CeFsBackend fs = new CeFsBackend(Paths.get(root));
        CeFsHttpServer server = new CeFsHttpServer(fs, port);
        int actual = server.start();
        Runtime.getRuntime().addShutdownHook(new Thread(server::close));
        System.out.println("CE_FS_HTTP_READY port=" + actual + " root=" + fs.root());
    }
}
