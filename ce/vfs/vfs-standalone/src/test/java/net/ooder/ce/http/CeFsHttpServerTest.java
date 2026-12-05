package net.ooder.ce.http;

import net.ooder.ce.fs.CeFsBackend;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 真实起 HTTP 服务并走环回请求，验证最小读写面。 */
class CeFsHttpServerTest {

    @TempDir
    Path tempDir;

    private CeFsHttpServer server;
    private HttpClient client;
    private String base;

    @BeforeEach
    void startServer() throws IOException {
        server = new CeFsHttpServer(new CeFsBackend(tempDir), 0);
        int port = server.start();
        base = "http://127.0.0.1:" + port;
        client = HttpClient.newHttpClient();
    }

    @AfterEach
    void stopServer() {
        server.close();
    }

    @Test
    void healthReportsUp() throws Exception {
        HttpResponse<String> res = request("GET", "/health", null);
        assertEquals(200, res.statusCode());
        assertTrue(res.body().contains("\"status\":\"UP\""));
        assertTrue(res.body().contains("\"provider\":\"ce-fs\""));
    }

    @Test
    void corsPreflightReturns204AndHeaders() throws Exception {
        HttpRequest req = HttpRequest.newBuilder(URI.create(base + "/artifacts/x"))
                .method("OPTIONS", HttpRequest.BodyPublishers.noBody())
                .header("Origin", "http://localhost:8088")
                .header("Access-Control-Request-Method", "PUT")
                .build();
        HttpResponse<String> res = client.send(req, HttpResponse.BodyHandlers.ofString());
        assertEquals(204, res.statusCode());
        assertEquals("*", res.headers().firstValue("Access-Control-Allow-Origin").orElse(""));
        assertTrue(res.headers().firstValue("Access-Control-Allow-Methods").orElse("").contains("PUT"));
    }

    @Test
    void corsHeaderPresentOnHealth() throws Exception {
        HttpRequest req = HttpRequest.newBuilder(URI.create(base + "/health"))
                .header("Origin", "http://localhost:8088")
                .GET()
                .build();
        HttpResponse<String> res = client.send(req, HttpResponse.BodyHandlers.ofString());
        assertEquals(200, res.statusCode());
        assertEquals("*", res.headers().firstValue("Access-Control-Allow-Origin").orElse(""));
    }

    @Test
    void putThenGetRoundTrip() throws Exception {
        HttpResponse<String> put = request("PUT", "/artifacts/a1", "hello-ce");
        assertEquals(201, put.statusCode());

        HttpResponse<String> get = request("GET", "/artifacts/a1", null);
        assertEquals(200, get.statusCode());
        assertEquals("hello-ce", get.body());
    }

    @Test
    void missingKeyReturns404() throws Exception {
        HttpResponse<String> get = request("GET", "/artifacts/nope", null);
        assertEquals(404, get.statusCode());
        assertTrue(get.body().contains("not_found"));
    }

    @Test
    void deleteRemovesArtifact() throws Exception {
        request("PUT", "/artifacts/a1", "hello-ce");

        HttpResponse<String> del = request("DELETE", "/artifacts/a1", null);
        assertEquals(204, del.statusCode());

        HttpResponse<String> get = request("GET", "/artifacts/a1", null);
        assertEquals(404, get.statusCode());
    }

    @Test
    void listReturnsKeys() throws Exception {
        request("PUT", "/artifacts/a1", "one");
        request("PUT", "/artifacts/a2", "two");

        HttpResponse<String> list = request("GET", "/artifacts", null);
        assertEquals(200, list.statusCode());
        assertTrue(list.body().contains("\"a1\""));
        assertTrue(list.body().contains("\"a2\""));
    }

    @Test
    void unsupportedMethodReturns405() throws Exception {
        HttpResponse<String> res = request("POST", "/artifacts/a1", "x");
        assertEquals(405, res.statusCode());
    }

    private HttpResponse<String> request(String method, String path, String body) throws Exception {
        HttpRequest.BodyPublisher publisher = body == null
                ? HttpRequest.BodyPublishers.noBody()
                : HttpRequest.BodyPublishers.ofString(body);
        HttpRequest req = HttpRequest.newBuilder(URI.create(base + path))
                .method(method, publisher)
                .build();
        return client.send(req, HttpResponse.BodyHandlers.ofString());
    }
}
