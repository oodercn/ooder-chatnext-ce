package net.ooder.sdk.mcp;

import com.fasterxml.jackson.databind.JsonNode;

/**
 * MCP JSON-RPC 传输层。实现负责建立连接与收发一条 RPC 消息。
 */
public interface McpTransport extends AutoCloseable {

    /** 建立连接（stdio 启动子进程，http 校验端点）。 */
    void start() throws Exception;

    /** 发送带 id 的请求并等待结果。返回完整的 JSON-RPC 响应节点。 */
    JsonNode request(String method, JsonNode params, long timeoutMs) throws Exception;

    /** 发送通知（无 id，不等待响应）。 */
    void notify(String method, JsonNode params) throws Exception;

    /** 用于日志与状态展示。 */
    String describe();

    @Override
    void close();
}
