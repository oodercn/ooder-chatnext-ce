package net.ooder.sdk.mcp;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Streamable HTTP 传输：POST JSON-RPC，响应可能是 JSON 或 SSE 流。
 *
 * <p>会话头 {@code Mcp-Session-Id} 与协议头 {@code MCP-Protocol-Version}
 * 会在 initialize 之后自动携带。</p>
 */
public class HttpMcpTransport implements McpTransport {

    private static final Logger log = LoggerFactory.getLogger(HttpMcpTransport.class);
    private static final String PROTOCOL_VERSION = "2025-03-26";

    private final McpServerConfig config;
    private final ObjectMapper mapper;
    private final AtomicLong sequence = new AtomicLong();
    private final ExecutorService readerPool = Executors.newVirtualThreadPerTaskExecutor();

    private final HttpClient client = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .followRedirects(HttpClient.Redirect.NORMAL)
            .build();

    private URI uri;
    private volatile String sessionId;
    private volatile String protocolVersion = PROTOCOL_VERSION;
    private volatile boolean closed;

    public HttpMcpTransport(McpServerConfig config, ObjectMapper mapper) {
        this.config = config;
        this.mapper = mapper;
    }

    @Override
    public void start() {
        if (config.getUrl() == null || config.getUrl().isBlank()) {
            throw new IllegalArgumentException("http server requires url: " + config.getName());
        }
        uri = URI.create(config.getUrl());
        if (!"http".equalsIgnoreCase(uri.getScheme()) && !"https".equalsIgnoreCase(uri.getScheme())) {
            throw new IllegalArgumentException("only http/https mcp endpoints are supported: " + config.getUrl());
        }
        log.info("mcp http server ready: {} -> {}", config.getName(), config.getUrl());
    }

    @Override
    public JsonNode request(String method, JsonNode params, long timeoutMs) throws Exception {
        if (closed) {
            throw new IllegalStateException("mcp http transport closed: " + config.getName());
        }
        long id = sequence.incrementAndGet();
        ObjectNode message = mapper.createObjectNode();
        message.put("jsonrpc", "2.0");
        message.put("id", id);
        message.put("method", method);
        if (params != null) {
            message.set("params", params);
        }

        HttpResponse<InputStream> response = post(message, timeoutMs);
        if (response.statusCode() >= 400) {
            throw new IllegalStateException("mcp http " + response.statusCode() + ": " + snippet(response.body()));
        }
        response.headers().firstValue("Mcp-Session-Id").ifPresent(value -> sessionId = value);

        String contentType = response.headers().firstValue("Content-Type").orElse("");
        JsonNode node;
        if (contentType.toLowerCase().contains("text/event-stream")) {
            node = readSse(response.body(), id, timeoutMs);
        } else {
            node = mapper.readTree(response.body());
        }

        if (node != null && "initialize".equals(method)) {
            String negotiated = node.path("result").path("protocolVersion").asText("");
            if (!negotiated.isBlank()) {
                protocolVersion = negotiated;
            }
        }
        return node;
    }

    @Override
    public void notify(String method, JsonNode params) throws Exception {
        if (closed) {
            return;
        }
        ObjectNode message = mapper.createObjectNode();
        message.put("jsonrpc", "2.0");
        message.put("method", method);
        if (params != null) {
            message.set("params", params);
        }
        HttpResponse<InputStream> response = post(message, config.getTimeoutMs());
        if (response.statusCode() >= 400) {
            throw new IllegalStateException("mcp http notify failed " + response.statusCode() + ": " + snippet(response.body()));
        }
        response.body().close();
    }

    private HttpResponse<InputStream> post(JsonNode message, long timeoutMs) throws Exception {
        HttpRequest.Builder builder = HttpRequest.newBuilder(uri)
                .timeout(Duration.ofMillis(Math.max(1000, timeoutMs)))
                .header("Content-Type", "application/json")
                .header("Accept", "application/json, text/event-stream")
                .POST(HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(message), StandardCharsets.UTF_8));
        if (sessionId != null && !sessionId.isBlank()) {
            builder.header("Mcp-Session-Id", sessionId);
            builder.header("MCP-Protocol-Version", protocolVersion);
        }
        if (config.getHeaders() != null) {
            for (Map.Entry<String, String> header : config.getHeaders().entrySet()) {
                builder.header(header.getKey(), header.getValue());
            }
        }
        return client.send(builder.build(), HttpResponse.BodyHandlers.ofInputStream());
    }

    private JsonNode readSse(InputStream stream, long expectedId, long timeoutMs) throws Exception {
        Future<JsonNode> future = readerPool.submit(() -> {
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                StringBuilder data = new StringBuilder();
                String line;
                while ((line = reader.readLine()) != null) {
                    if (line.isEmpty()) {
                        JsonNode hit = dispatch(data.toString(), expectedId);
                        data.setLength(0);
                        if (hit != null) {
                            return hit;
                        }
                    } else if (line.startsWith("data:")) {
                        if (data.length() > 0) {
                            data.append('\n');
                        }
                        data.append(line.substring(5).trim());
                    }
                }
                JsonNode hit = dispatch(data.toString(), expectedId);
                if (hit != null) {
                    return hit;
                }
            }
            throw new IllegalStateException("mcp sse stream ended without response for id " + expectedId);
        });
        try {
            return future.get(timeoutMs, TimeUnit.MILLISECONDS);
        } catch (java.util.concurrent.TimeoutException e) {
            future.cancel(true);
            stream.close();
            throw new IllegalStateException("mcp sse timeout on " + config.getName());
        }
    }

    private JsonNode dispatch(String payload, long expectedId) throws Exception {
        if (payload == null || payload.isBlank()) {
            return null;
        }
        JsonNode node = mapper.readTree(payload);
        if (node.isArray()) {
            for (JsonNode item : node) {
                if (item.path("id").asLong(-1) == expectedId) {
                    return item;
                }
            }
            return null;
        }
        return node.path("id").asLong(-1) == expectedId ? node : null;
    }

    private String snippet(InputStream stream) {
        try {
            byte[] bytes = stream.readNBytes(512);
            return new String(bytes, StandardCharsets.UTF_8);
        } catch (Exception e) {
            return "";
        }
    }

    @Override
    public String describe() {
        return "http:" + config.getUrl();
    }

    @Override
    public void close() {
        closed = true;
        readerPool.shutdownNow();
    }
}
