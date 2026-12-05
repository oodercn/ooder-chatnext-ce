package net.ooder.ce.fs;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.Optional;

/** 无 JUnit 依赖的冒烟测试：put/get/exists/getAll/remove/clear 闭环。 */
public final class CeFsBackendSmokeTest {

    public static void main(String[] args) throws Exception {
        Path tmp = Files.createTempDirectory("ce-fs-smoke-");
        try {
            CeFsBackend fs = new CeFsBackend(tmp);
            check("ce-fs".equals(fs.getProviderType()), "providerType");

            fs.put("artifacts", "a1", "hello-ce");
            check(fs.exists("artifacts", "a1"), "exists after put");
            Optional<String> got = fs.get("artifacts", "a1", String.class);
            check(got.isPresent() && "hello-ce".equals(got.get()), "get roundtrip");

            fs.put("artifacts", "a2", "second");
            Map<String, String> all = fs.getAll("artifacts", String.class);
            check(all.size() == 2 && "hello-ce".equals(all.get("a1")), "getAll");

            fs.remove("artifacts", "a1");
            check(!fs.exists("artifacts", "a1"), "remove");

            fs.clear("artifacts");
            check(fs.getAll("artifacts", String.class).isEmpty(), "clear");

            System.out.println("CEFS_SMOKE=PASS root=" + fs.root());
        } finally {
            Files.deleteIfExists(tmp.resolve("artifacts").resolve("a1.ser"));
            Files.deleteIfExists(tmp.resolve("artifacts").resolve("a2.ser"));
            Files.deleteIfExists(tmp.resolve("artifacts"));
            Files.deleteIfExists(tmp);
        }
    }

    private static void check(boolean ok, String label) {
        if (!ok) throw new AssertionError("FAILED: " + label);
        System.out.println("  PASS " + label);
    }
}
