package net.ooder.sdk.mcp;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 单个 MCP Server 的配置。
 *
 * <p>对应 application.yml 中的 {@code chatnext.mcp.servers[]}。</p>
 */
public class McpServerConfig {

    /** 服务名，用于工具名前缀与状态展示。 */
    private String name;

    /** 是否启用该服务。 */
    private boolean enabled = true;

    /** 传输方式：stdio 或 http。 */
    private String transport = "stdio";

    /** stdio 启动命令，例如 ["npx","-y","@modelcontextprotocol/server-everything"]。 */
    private List<String> command = new ArrayList<>();

    /** stdio 子进程环境变量。 */
    private Map<String, String> env = new LinkedHashMap<>();

    /** http 端点地址。 */
    private String url;

    /** http 请求头，例如鉴权。 */
    private Map<String, String> headers = new LinkedHashMap<>();

    /** 单次请求超时（毫秒）。 */
    private long timeoutMs = 30_000L;

    /** 可选的工具白名单；为空表示该服务暴露的全部工具。 */
    private List<String> tools = new ArrayList<>();

    public String getName() {
        return name;
    }

    public void setName(String name) {
        this.name = name;
    }

    public boolean isEnabled() {
        return enabled;
    }

    public void setEnabled(boolean enabled) {
        this.enabled = enabled;
    }

    public String getTransport() {
        return transport;
    }

    public void setTransport(String transport) {
        this.transport = transport;
    }

    public List<String> getCommand() {
        return command;
    }

    public void setCommand(List<String> command) {
        this.command = command;
    }

    public Map<String, String> getEnv() {
        return env;
    }

    public void setEnv(Map<String, String> env) {
        this.env = env;
    }

    public String getUrl() {
        return url;
    }

    public void setUrl(String url) {
        this.url = url;
    }

    public Map<String, String> getHeaders() {
        return headers;
    }

    public void setHeaders(Map<String, String> headers) {
        this.headers = headers;
    }

    public long getTimeoutMs() {
        return timeoutMs;
    }

    public void setTimeoutMs(long timeoutMs) {
        this.timeoutMs = timeoutMs;
    }

    public List<String> getTools() {
        return tools;
    }

    public void setTools(List<String> tools) {
        this.tools = tools;
    }
}
