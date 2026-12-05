package net.ooder.sdk.mcp;

import java.util.Map;

/** MCP tools/list 返回的工具描述。 */
public record McpToolDescriptor(String name, String description, Map<String, Object> inputSchema) {
}
