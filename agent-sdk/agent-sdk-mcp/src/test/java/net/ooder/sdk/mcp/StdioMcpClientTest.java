package net.ooder.sdk.mcp;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.nio.file.Path;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;

class StdioMcpClientTest {

    @Test
    void talksToFakeServerOverStdio() throws Exception {
        String java = Path.of(System.getProperty("java.home"), "bin", "java").toString();
        McpServerConfig config = new McpServerConfig();
        config.setName("fake");
        config.setTransport("stdio");
        config.setCommand(List.of(java, "-cp", System.getProperty("java.class.path"),
                FakeMcpServer.class.getName()));

        try (StdioMcpTransport transport = new StdioMcpTransport(config, new ObjectMapper())) {
            transport.start();
            McpClient client = new McpClient("fake", transport, new ObjectMapper(), 5000);
            client.initialize();
            var tools = client.listTools();
            assertEquals(2, tools.size());
            assertEquals("add", tools.get(0).name());
            assertEquals("5", client.callTool("add", Map.of("a", 2, "b", 3)));
        }
    }
}
