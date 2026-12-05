package net.ooder.sdk.mcp;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 最小 MCP 客户端：initialize、tools/list（分页）、tools/call。
 */
public class McpClient {

    private static final String DEFAULT_PROTOCOL = "2025-03-26";

    private final String serverName;
    private final McpTransport transport;
    private final ObjectMapper mapper;
    private final long timeoutMs;

    public McpClient(String serverName, McpTransport transport, ObjectMapper mapper, long timeoutMs) {
        this.serverName = serverName;
        this.transport = transport;
        this.mapper = mapper;
        this.timeoutMs = timeoutMs;
    }

    public void initialize() throws Exception {
        ObjectNode params = mapper.createObjectNode();
        params.put("protocolVersion", DEFAULT_PROTOCOL);
        params.set("capabilities", mapper.createObjectNode());
        ObjectNode clientInfo = params.putObject("clientInfo");
        clientInfo.put("name", "chatnext");
        clientInfo.put("version", "5.1.0");
        JsonNode response = transport.request("initialize", params, timeoutMs);
        unwrap(response, "initialize");
        transport.notify("notifications/initialized", null);
    }

    public List<McpToolDescriptor> listTools() throws Exception {
        List<McpToolDescriptor> tools = new ArrayList<>();
        String cursor = null;
        do {
            ObjectNode params = mapper.createObjectNode();
            if (cursor != null && !cursor.isBlank()) {
                params.put("cursor", cursor);
            }
            JsonNode response = transport.request("tools/list", params, timeoutMs);
            JsonNode result = unwrap(response, "tools/list");
            for (JsonNode item : result.path("tools")) {
                String name = item.path("name").asText("");
                if (name.isBlank()) {
                    continue;
                }
                Map<String, Object> schema = mapper.convertValue(
                        item.path("inputSchema"),
                        new TypeReference<Map<String, Object>>() {
                        });
                tools.add(new McpToolDescriptor(name, item.path("description").asText(""), schema));
            }
            cursor = result.path("nextCursor").asText("");
        } while (!cursor.isBlank());
        return tools;
    }

    public String callTool(String name, Map<String, Object> arguments) throws Exception {
        ObjectNode params = mapper.createObjectNode();
        params.put("name", name);
        params.set("arguments", mapper.valueToTree(arguments == null ? Map.of() : arguments));
        JsonNode response = transport.request("tools/call", params, timeoutMs);
        JsonNode result = unwrap(response, "tools/call");

        StringBuilder text = new StringBuilder();
        for (JsonNode item : result.path("content")) {
            if ("text".equals(item.path("type").asText())) {
                if (text.length() > 0) {
                    text.append('\n');
                }
                text.append(item.path("text").asText());
            } else if (!item.isMissingNode()) {
                if (text.length() > 0) {
                    text.append('\n');
                }
                text.append(mapper.writeValueAsString(item));
            }
        }
        if (result.path("isError").asBoolean(false)) {
            throw new IllegalStateException(text.length() == 0 ? "mcp tool returned an error" : text.toString());
        }
        return text.toString();
    }

    private JsonNode unwrap(JsonNode response, String method) {
        if (response == null) {
            throw new IllegalStateException("empty mcp response for " + method + " on " + serverName);
        }
        if (response.has("error")) {
            JsonNode error = response.get("error");
            throw new IllegalStateException("mcp " + method + " failed on " + serverName + ": "
                    + error.path("code").asText("") + " " + error.path("message").asText(""));
        }
        JsonNode result = response.get("result");
        if (result == null) {
            throw new IllegalStateException("mcp " + method + " returned no result on " + serverName);
        }
        return result;
    }

    /** 便于测试与状态展示。 */
    public String serverName() {
        return serverName;
    }

    public String describe() {
        return transport.describe();
    }

    public Map<String, Object> meta() {
        Map<String, Object> value = new LinkedHashMap<>();
        value.put("server", serverName);
        value.put("transport", transport.describe());
        return value;
    }
}
