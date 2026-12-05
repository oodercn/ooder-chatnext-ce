package net.ooder.vfs.config;

import net.ooder.server.JDSServer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * VFS 节点本地模式守护（vfs-store / vfs-namenode 独立进程）。
 *
 * <p>VfsEsbInitializer 在 main 阶段调用 {@code JDSServer.setMockMode(true)} 以让 VFS 本地实现
 * （VFSClientImpl 等）走离线/本地连接；但 Spring Boot 上下文启动后可能把 mock 标志复位，
 * 导致 getVFSClient() 走 EsbUtil 远程解析 {@code JDSClientService}（store 节点无该地址 →
 * "loadRemoteSystem: Server URL not configured … null" + createFileObject 失败）。
 * 本守护在应用启动后持续把 JDSServer 置于 mock 模式，保证 VFS 节点内容写入走本地实现。</p>
 *
 * <p>依赖与职责边界：仅 VFS 节点进程（扫描 net.ooder.vfs.config）加载；不涉及 aiserver。</p>
 *
 * @author Ooder Team
 * @since 2026-09-03
 */
@Component
public class VfsNodeMockModeGuard {

    private static final Logger log = LoggerFactory.getLogger(VfsNodeMockModeGuard.class);

    private final ScheduledExecutorService guardExecutor =
        Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "vfs-node-mock-guard");
            t.setDaemon(true);
            return t;
        });

    private volatile boolean active = true;

    @PostConstruct
    public void init() {
        // ★ 2026-09-03: 集群成员（-Djds.cluster-enabled=true，如 vfs-store）走真实 cluster 登录，
        //   禁止任何组件把 JDSServer 复位到 mock 本地模式（否则绕过 cluster 身份与 org 解析）。
        if (VfsEsbInitializer.isClusterEnabled()) {
            log.info("[VfsNodeMockModeGuard] cluster 模式已启用，本守护禁用（真实登录，不 mock）");
            return;
        }
        enforceMockMode();
        guardExecutor.scheduleWithFixedDelay(this::enforceMockMode, 15, 20, TimeUnit.SECONDS);
        log.info("[VfsNodeMockModeGuard] mock-mode guard scheduled (every 20s)");
    }

    @PreDestroy
    public void destroy() {
        active = false;
        guardExecutor.shutdownNow();
    }

    private void enforceMockMode() {
        if (!active) {
            return;
        }
        try {
            if (!JDSServer.isMockMode()) {
                JDSServer.setMockMode(true);
                log.warn("[VfsNodeMockModeGuard] JDSServer.mockMode 被复位, 已重新置为 true (VFS 本地模式)");
            }
        } catch (Throwable t) {
            log.warn("[VfsNodeMockModeGuard] enforce mock mode failed: {}", t.getMessage());
        }
    }
}
