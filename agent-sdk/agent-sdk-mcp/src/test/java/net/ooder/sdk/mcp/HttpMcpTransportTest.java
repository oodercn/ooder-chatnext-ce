package net.ooder.sdk.mcp;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import com.sun.net.httpserver.HttpServer;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class HttpMcpTransportTest {

    private HttpServer server;
    private final ObjectMapper mapper = new ObjectMapper();
    private final AtomicInteger calls = new AtomicInteger();

    @BeforeEach
    void setUp() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/mcp", exchange -> {
            String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            var node = mapper.readTree(body);
            String method = node.path("method").asText("");
            if (!"initialize".equals(method)) {
                String session = exchange.getRequestHeaders().getFirst("Mcp-Session-Id");
                if (!"sess-1".equals(session)) {
                    exchange.sendResponseHeaders(400, 0);
                    exchange.close();
                    return;
                }
            }
            if ("notifications/initialized".equals(method)) {
                exchange.sendResponseHeaders(202, -1);
                exchange.close();
                return;
            }
            calls.incrementAndGet();
            String id = node.path("id").asText();
            String result;
            if ("initialize".equals(method)) {
                result = "{\"protocolVersion\":\"2025-03-26\",\"capabilities\":{},\"serverInfo\":{\"name\":\"fake\"}}";
                exchange.getResponseHeaders().add("Mcp-Session-Id", "sess-1");
            } else if ("tools/list".equals(method)) {
                result = "{\"tools\":[{\"name\":\"add\",\"description\":\"add\",\"inputSchema\":{\"type\":\"object\"}}]}";
                exchange.getResponseHeaders().add("Content-Type", "text/event-stream");
                byte[] payload = ("event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":" + id + ",\"result\":" + result + "}\n\n")
                        .getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(200, 0);
                try (OutputStream out = exchange.getResponseBody()) {
                    out.write(payload);
                }
                exchange.close();
                return;
            } else if ("tools/call".equals(method)) {
                result = "{\"content\":[{\"type\":\"text\",\"text\":\"5\"}],\"isError\":false}";
            } else {
                result = "{}";
            }
            byte[] bytes = ("{\"jsonrpc\":\"2.0\",\"id\":" + id + ",\"result\":" + result + "}")
                    .getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(bytes);
            }
        });
        server.start();
    }

    @AfterEach
    void tearDown() {
        server.stop(0);
    }

    @Test
    void initializesListsAndCallsOverHttp() throws Exception {
        McpServerConfig config = new McpServerConfig();
        config.setName("fake-http");
        config.setTransport("http");
        config.setUrl("http://127.0.0.1:" + server.getAddress().getPort() + "/mcp");

        try (HttpMcpTransport transport = new HttpMcpTransport(config, mapper)) {
            transport.start();
            McpClient client = new McpClient("fake-http", transport, mapper, 5000);
            client.initialize();
            var tools = client.listTools();
            assertEquals(1, tools.size());
            assertEquals("add", tools.get(0).name());
            assertEquals("5", client.callTool("add", Map.of("a", 2, "b", 3)));
        }
        assertTrue(calls.get() >= 3, "expected initialize/list/call");
    }
}
