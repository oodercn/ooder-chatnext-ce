package net.ooder.smoke;

import net.ooder.bpm.enums.ActivityStatus;
import net.ooder.common.CommonYesNoEnum;
import net.ooder.sdk.context.ContextAddress;
import net.ooder.sdk.context.VfsSegment;
import net.ooder.sdk.llm.service.LlmService;
import net.ooder.skills.api.SkillRegistry;
import net.ooder.scene.spi.StorageProvider;

import java.util.HashMap;
import java.util.Map;
import java.util.Optional;

/**
 * CE 5.1 独立消费冒烟：
 * 只依赖 Maven Central 上的 net.ooder:*:5.1.0-ce，验证编译期与运行期可用性。
 */
public final class CeConsumerSmoke {

    public static void main(String[] args) {
        System.out.println("=== CE 5.1 consumer smoke ===");

        // 1) 注解/通用枚举（ooder-annotation）
        System.out.println("[annotation] CommonYesNoEnum.YES=" + CommonYesNoEnum.YES.getType());

        // 2) BPM 契约（scene-bpm-contract）
        System.out.println("[bpm] ActivityStatus.RUNNING=" + ActivityStatus.RUNNING.getCode()
                + " active=" + ActivityStatus.RUNNING.isActive()
                + " matches(running)=" + ActivityStatus.RUNNING.matches("running"));

        // 3) 上下文契约（context-spi）
        ContextAddress address = ContextAddress.of(VfsSegment.CONV, "smoke-conv");
        System.out.println("[context] uri=" + address.toUri() + " path=" + address.toPath("ce-root"));

        // 4) Scene SPI 实现（scene-spi）
        StorageProvider store = new InMemoryStorageProvider();
        store.put("demo", "k1", "v1");
        System.out.println("[scene] get=" + store.get("demo", "k1", String.class).orElse("?")
                + " exists=" + store.exists("demo", "k1")
                + " type=" + store.getProviderType());

        // 5) SDK 类型存在性（agent-sdk-core / llm-sdk / skills-framework）
        System.out.println("[sdk] OoderSDK=" + net.ooder.sdk.api.OoderSDK.class.getName());
        System.out.println("[sdk] SkillRegistry=" + SkillRegistry.class.getName());
        System.out.println("[sdk] LlmService=" + LlmService.class.getName());

        System.out.println("SMOKE_OK");
    }

    static final class InMemoryStorageProvider implements StorageProvider {
        private final Map<String, Map<String, Object>> data = new HashMap<>();

        @Override
        public <T> Optional<T> get(String collection, String key, Class<T> type) {
            Map<String, Object> m = data.get(collection);
            Object v = m == null ? null : m.get(key);
            return v == null ? Optional.empty() : Optional.of(type.cast(v));
        }

        @Override
        public <T> void put(String collection, String key, T value) {
            data.computeIfAbsent(collection, k -> new HashMap<>()).put(key, value);
        }

        @Override
        public void remove(String collection, String key) {
            Map<String, Object> m = data.get(collection);
            if (m != null) {
                m.remove(key);
            }
        }

        @Override
        public <T> Map<String, T> getAll(String collection, Class<T> type) {
            Map<String, T> out = new HashMap<>();
            Map<String, Object> m = data.get(collection);
            if (m != null) {
                m.forEach((k, v) -> out.put(k, type.cast(v)));
            }
            return out;
        }

        @Override
        public boolean exists(String collection, String key) {
            Map<String, Object> m = data.get(collection);
            return m != null && m.containsKey(key);
        }

        @Override
        public void clear(String collection) {
            data.remove(collection);
        }

        @Override
        public String getProviderType() {
            return "smoke-memory";
        }
    }
}
