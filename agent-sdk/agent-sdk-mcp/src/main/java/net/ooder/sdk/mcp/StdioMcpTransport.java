package net.ooder.sdk.mcp;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicLong;

/**
 * stdio 传输：把 MCP Server 作为子进程启动，按行交换 JSON-RPC 消息。
 */
public class StdioMcpTransport implements McpTransport {

    private static final Logger log = LoggerFactory.getLogger(StdioMcpTransport.class);

    private final McpServerConfig config;
    private final ObjectMapper mapper;
    private final Map<Long, CompletableFuture<JsonNode>> pending = new ConcurrentHashMap<>();
    private final AtomicLong sequence = new AtomicLong();

    private Process process;
    private BufferedWriter writer;
    private volatile boolean closed;

    public StdioMcpTransport(McpServerConfig config, ObjectMapper mapper) {
        this.config = config;
        this.mapper = mapper;
    }

    @Override
    public void start() throws Exception {
        if (config.getCommand() == null || config.getCommand().isEmpty()) {
            throw new IllegalArgumentException("stdio server requires command: " + config.getName());
        }
        ProcessBuilder builder = new ProcessBuilder(config.getCommand());
        if (config.getEnv() != null) {
            builder.environment().putAll(config.getEnv());
        }
        process = builder.start();
        writer = new BufferedWriter(new OutputStreamWriter(process.getOutputStream(), StandardCharsets.UTF_8));

        Thread reader = new Thread(this::readLoop, "mcp-stdio-" + config.getName());
        reader.setDaemon(true);
        reader.start();

        Thread errors = new Thread(this::errorLoop, "mcp-stdio-err-" + config.getName());
        errors.setDaemon(true);
        errors.start();

        log.info("mcp stdio server started: {} -> {}", config.getName(), String.join(" ", config.getCommand()));
    }

    private void readLoop() {
        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while (!closed && (line = reader.readLine()) != null) {
                if (line.isBlank()) {
                    continue;
                }
                handleLine(line);
            }
        } catch (Exception e) {
            if (!closed) {
                log.warn("mcp stdio read failed for {}: {}", config.getName(), e.getMessage());
            }
        } finally {
            failPending(new IllegalStateException("mcp server closed: " + config.getName()));
        }
    }

    private void handleLine(String line) {
        try {
            JsonNode node = mapper.readTree(line);
            if (node.has("id") && (node.has("result") || node.has("error"))) {
                CompletableFuture<JsonNode> future = pending.remove(node.get("id").asLong());
                if (future != null) {
                    future.complete(node);
                }
                return;
            }
            if (node.has("method") && node.has("id")) {
                // 服务端反向请求（sampling / roots）：MVP 暂不支持，明确回错误
                ObjectNode error = mapper.createObjectNode();
                error.put("jsonrpc", "2.0");
                error.set("id", node.get("id"));
                ObjectNode detail = error.putObject("error");
                detail.put("code", -32601);
                detail.put("message", "method not supported by chatnext: " + node.get("method").asText());
                send(error);
            }
        } catch (Exception e) {
            log.debug("mcp stdio ignored non-json line: {}", line);
        }
    }

    private void errorLoop() {
        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(process.getErrorStream(), StandardCharsets.UTF_8))) {
            String line;
            int count = 0;
            while ((line = reader.readLine()) != null) {
                if (count++ < 50) {
                    log.debug("mcp[{}] stderr: {}", config.getName(), line);
                }
            }
        } catch (Exception ignored) {
            // 进程结束时流会关闭
        }
    }

    @Override
    public JsonNode request(String method, JsonNode params, long timeoutMs) throws Exception {
        if (closed || process == null || !process.isAlive()) {
            throw new IllegalStateException("mcp stdio server is not running: " + config.getName());
        }
        long id = sequence.incrementAndGet();
        CompletableFuture<JsonNode> future = new CompletableFuture<>();
        pending.put(id, future);

        ObjectNode message = mapper.createObjectNode();
        message.put("jsonrpc", "2.0");
        message.put("id", id);
        message.put("method", method);
        if (params != null) {
            message.set("params", params);
        }
        send(message);

        try {
            return future.get(timeoutMs, TimeUnit.MILLISECONDS);
        } catch (TimeoutException e) {
            pending.remove(id);
            throw new TimeoutException("mcp request timeout: " + method + " on " + config.getName());
        } catch (ExecutionException e) {
            Throwable cause = e.getCause() == null ? e : e.getCause();
            throw new IllegalStateException(cause.getMessage(), cause);
        }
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
        send(message);
    }

    private void send(JsonNode message) throws Exception {
        synchronized (this) {
            if (writer == null) {
                throw new IllegalStateException("mcp stdio writer is not ready");
            }
            writer.write(mapper.writeValueAsString(message));
            writer.write("\n");
            writer.flush();
        }
    }

    @Override
    public String describe() {
        return "stdio:" + String.join(" ", config.getCommand());
    }

    @Override
    public void close() {
        closed = true;
        failPending(new IllegalStateException("mcp transport closed: " + config.getName()));
        if (process != null && process.isAlive()) {
            process.destroy();
            try {
                if (!process.waitFor(3, TimeUnit.SECONDS)) {
                    process.destroyForcibly();
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                process.destroyForcibly();
            }
        }
    }

    private void failPending(Exception error) {
        pending.forEach((id, future) -> future.completeExceptionally(error));
        pending.clear();
    }
}
