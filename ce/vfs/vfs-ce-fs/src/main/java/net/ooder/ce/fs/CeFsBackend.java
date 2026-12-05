package net.ooder.ce.fs;

import net.ooder.scene.spi.StorageProvider;

import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.ObjectInputStream;
import java.io.ObjectOutputStream;
import java.io.Serializable;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;

/**
 * CE 5.1 本地 FS 存储后端（reference only, not for production）。
 *
 * <p>只实现 {@link StorageProvider} 的最小语义：get/put/remove/getAll/exists/clear。
 * 依赖闭包仅 scene-spi + slf4j-api；**不依赖** scene-engine、vfs-core 或任何平台模块。</p>
 *
 * <p>值采用 JDK 对象序列化落盘（{@code <collection>/<key>.ser}），要求值为 {@link Serializable}。
 * 这是"能跑通闭环"的参考实现，不作性能、并发跨进程与格式兼容承诺；生产请替换自有驱动。</p>
 */
public final class CeFsBackend implements StorageProvider {

    private static final String SUFFIX = ".ser";
    private final Path root;

    public CeFsBackend() {
        this(Paths.get(System.getProperty("ooder.ce.fs.path", "./data/ce-fs")));
    }

    public CeFsBackend(Path root) {
        if (root == null) throw new IllegalArgumentException("root 不能为 null");
        this.root = root.toAbsolutePath().normalize();
    }

    @Override
    public String getProviderType() {
        return "ce-fs";
    }

    /** 系统属性 ooder.ce.fs.path 指定的根目录（绝对值）。 */
    public Path root() {
        return root;
    }

    private String safe(String seg) {
        if (seg == null || seg.isBlank()) throw new IllegalArgumentException("collection/key 不能为空");
        String s = seg.replaceAll("[^A-Za-z0-9_.-]", "_");
        while (s.contains("..")) s = s.replace("..", "_");
        return s;
    }

    private Path file(String collection, String key) {
        return root.resolve(safe(collection)).resolve(safe(key) + SUFFIX);
    }

    @Override
    public synchronized <T> Optional<T> get(String collection, String key, Class<T> type) {
        Path f = file(collection, key);
        if (!Files.exists(f)) return Optional.empty();
        try (ObjectInputStream in = new ObjectInputStream(new FileInputStream(f.toFile()))) {
            Object v = in.readObject();
            if (v == null) return Optional.empty();
            if (type != null && !type.isInstance(v)) {
                throw new IllegalArgumentException("存储值类型不匹配: 期望 " + type.getName() + "，实际 " + v.getClass().getName());
            }
            @SuppressWarnings("unchecked") T typed = (T) v;
            return Optional.of(typed);
        } catch (IOException e) {
            throw new UncheckedIOException("读取 CE-FS 失败: " + f, e);
        } catch (ClassNotFoundException e) {
            throw new IllegalStateException("CE-FS 反序列化类缺失: " + f, e);
        }
    }

    @Override
    public synchronized <T> void put(String collection, String key, T value) {
        if (!(value instanceof Serializable)) {
            throw new IllegalArgumentException("CE-FS 仅接受 Serializable 值（reference only）: " + value.getClass().getName());
        }
        Path f = file(collection, key);
        try {
            Files.createDirectories(f.getParent());
            try (ObjectOutputStream out = new ObjectOutputStream(new FileOutputStream(f.toFile()))) {
                out.writeObject(value);
            }
        } catch (IOException e) {
            throw new UncheckedIOException("写入 CE-FS 失败: " + f, e);
        }
    }

    @Override
    public synchronized void remove(String collection, String key) {
        try {
            Files.deleteIfExists(file(collection, key));
        } catch (IOException e) {
            throw new UncheckedIOException("删除 CE-FS 失败", e);
        }
    }

    @Override
    public synchronized <T> Map<String, T> getAll(String collection, Class<T> type) {
        Path dir = root.resolve(safe(collection));
        Map<String, T> out = new LinkedHashMap<>();
        if (!Files.isDirectory(dir)) return out;
        try (var stream = Files.list(dir)) {
            stream.filter(p -> p.getFileName().toString().endsWith(SUFFIX))
                  .sorted()
                  .forEach(p -> {
                      String key = p.getFileName().toString().substring(0, p.getFileName().toString().length() - SUFFIX.length());
                      get(collection, key, type).ifPresent(v -> out.put(key, v));
                  });
        } catch (IOException e) {
            throw new UncheckedIOException("列举 CE-FS 失败: " + dir, e);
        }
        return out;
    }

    @Override
    public synchronized boolean exists(String collection, String key) {
        return Files.exists(file(collection, key));
    }

    @Override
    public synchronized void clear(String collection) {
        Path dir = root.resolve(safe(collection));
        if (!Files.isDirectory(dir)) return;
        try (var stream = Files.list(dir)) {
            for (Path p : stream.toList()) {
                if (p.getFileName().toString().endsWith(SUFFIX)) Files.deleteIfExists(p);
            }
        } catch (IOException e) {
            throw new UncheckedIOException("清空 CE-FS 失败: " + dir, e);
        }
    }
}
