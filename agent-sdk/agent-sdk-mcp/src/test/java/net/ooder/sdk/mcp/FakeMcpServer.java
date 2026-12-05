package net.ooder.sdk.mcp;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.PrintWriter;
import java.nio.charset.StandardCharsets;

/**
 * 测试用 stdio MCP Server：支持 initialize、tools/list、tools/call。
 */
public final class FakeMcpServer {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    private FakeMcpServer() {
    }

    public static void main(String[] args) throws Exception {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        PrintWriter out = new PrintWriter(new OutputStreamWriter(System.out, StandardCharsets.UTF_8), true);
        String line;
        while ((line = in.readLine()) != null) {
            if (line.isBlank()) {
                continue;
            }
            JsonNode request = MAPPER.readTree(line);
            if (!request.has("id")) {
                continue;
            }
            String method = request.path("method").asText("");
            ObjectNode response = MAPPER.createObjectNode();
            response.put("jsonrpc", "2.0");
            response.set("id", request.get("id"));
            response.set("result", result(method, request.path("params")));
            out.println(MAPPER.writeValueAsString(response));
        }
    }

    private static JsonNode result(String method, JsonNode params) {
        switch (method) {
            case "initialize": {
                ObjectNode node = MAPPER.createObjectNode();
                node.put("protocolVersion", "2025-03-26");
                node.set("capabilities", MAPPER.createObjectNode());
                ObjectNode info = node.putObject("serverInfo");
                info.put("name", "fake");
                info.put("version", "1.0.0");
                return node;
            }
            case "tools/list": {
                ObjectNode node = MAPPER.createObjectNode();
                ArrayNode tools = node.putArray("tools");
                ObjectNode add = tools.addObject();
                add.put("name", "add");
                add.put("description", "add two integers");
                ObjectNode schema = add.putObject("inputSchema");
                schema.put("type", "object");
                ObjectNode properties = schema.putObject("properties");
                properties.putObject("a").put("type", "integer");
                properties.putObject("b").put("type", "integer");
                ObjectNode echo = tools.addObject();
                echo.put("name", "echo");
                echo.put("description", "echo text");
                echo.putObject("inputSchema").put("type", "object");
                return node;
            }
            case "tools/call": {
                String name = params.path("name").asText("");
                JsonNode arguments = params.path("arguments");
                String text;
                if ("add".equals(name)) {
                    text = String.valueOf(arguments.path("a").asInt() + arguments.path("b").asInt());
                } else {
                    text = arguments.path("text").asText("");
                }
                ObjectNode node = MAPPER.createObjectNode();
                ArrayNode content = node.putArray("content");
                ObjectNode item = content.addObject();
                item.put("type", "text");
                item.put("text", text);
                node.put("isError", false);
                return node;
            }
            default: {
                ObjectNode node = MAPPER.createObjectNode();
                node.put("message", "unsupported: " + method);
                return node;
            }
        }
    }
}
