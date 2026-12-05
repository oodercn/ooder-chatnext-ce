package net.ooder.ce.fs;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** JUnit 5 用例：与 CeFsBackendSmokeTest 断言同一组语义，由 surefire 真实执行。 */
class CeFsBackendTest {

    @TempDir
    Path tempDir;

    @Test
    void providerTypeIsCeFs() {
        assertEquals("ce-fs", new CeFsBackend(tempDir).getProviderType());
    }

    @Test
    void putGetRoundTrip() {
        CeFsBackend fs = new CeFsBackend(tempDir);
        fs.put("artifacts", "a1", "hello-ce");

        Optional<String> got = fs.get("artifacts", "a1", String.class);
        assertTrue(got.isPresent());
        assertEquals("hello-ce", got.get());
    }

    @Test
    void existsReflectsPutAndRemove() {
        CeFsBackend fs = new CeFsBackend(tempDir);
        assertFalse(fs.exists("artifacts", "a1"));

        fs.put("artifacts", "a1", "hello-ce");
        assertTrue(fs.exists("artifacts", "a1"));

        fs.remove("artifacts", "a1");
        assertFalse(fs.exists("artifacts", "a1"));
    }

    @Test
    void getAllReturnsAllKeysInCollection() {
        CeFsBackend fs = new CeFsBackend(tempDir);
        fs.put("artifacts", "a1", "hello-ce");
        fs.put("artifacts", "a2", "second");

        Map<String, String> all = fs.getAll("artifacts", String.class);
        assertEquals(2, all.size());
        assertEquals("hello-ce", all.get("a1"));
        assertEquals("second", all.get("a2"));
    }

    @Test
    void removeDeletesOnlyTargetKey() {
        CeFsBackend fs = new CeFsBackend(tempDir);
        fs.put("artifacts", "a1", "hello-ce");
        fs.put("artifacts", "a2", "second");

        fs.remove("artifacts", "a1");

        assertFalse(fs.exists("artifacts", "a1"));
        assertTrue(fs.exists("artifacts", "a2"));
    }

    @Test
    void clearEmptiesCollection() {
        CeFsBackend fs = new CeFsBackend(tempDir);
        fs.put("artifacts", "a1", "hello-ce");
        fs.put("artifacts", "a2", "second");

        fs.clear("artifacts");

        assertTrue(fs.getAll("artifacts", String.class).isEmpty());
    }
}
