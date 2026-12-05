package net.ooder.vfs.config;

import net.ooder.common.CommonConfig;
import net.ooder.common.property.Properties;
import net.ooder.config.JDSConfig;
import net.ooder.esb.config.annotation.ExpressionTempAnnotationProxy;
import net.ooder.esb.config.manager.EsbBean;
import net.ooder.esb.config.manager.EsbBeanFactory;
import net.ooder.server.JDSServer;
import net.ooder.vfs.business.VFSDiskServiceImpl;
import net.ooder.vfs.client.impl.VFSClientServiceImpl;
import net.ooder.vfs.manager.dbimpl.*;
import net.ooder.vfs.store.VFSStoreServiceImpl;
import net.ooder.vfs.store.manager.database.DBFileObjectManager;
import net.ooder.vfs.store.service.StoreServiceImpl;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * VFS ESB 初始化器（从 aiserver EarlyJDSConfigInitializer 解耦下沉到 vfs-core）。
 * 负责 CommonConfig/JDSConfig 初始化 + VFS 服务注册到 EsbBeanFactory，
 * 使 VFSDiskService/VFSClientService/VFSStoreService 等 @EsbBeanAnnotation 服务
 * 可被 EsbUtil.parExpression 获取。
 */
public class VfsEsbInitializer {

    private static final Logger log = LoggerFactory.getLogger(VfsEsbInitializer.class);

    private static volatile boolean initialized = false;

    private VfsEsbInitializer() {
    }

    public static synchronized void init() {
        if (initialized) {
            return;
        }
        try {
            Properties props = new Properties();
            String jdsHome = System.getProperty("jds.home",
                    System.getProperty("user.home") + "/.ooder/aiserver");
            String serverPort = System.getProperty("server.port", "5342");
            String configName = System.getProperty("jds.config-name", "vfs");
            props.setProperty("JDSHome", jdsHome);
            props.setProperty("jds.home", jdsHome);
            props.setProperty("jds.config-name", configName);
            props.setProperty("configName", configName);
            props.setProperty("server.url", "http://127.0.0.1:" + serverPort + "/aiserver");
            props.setProperty("server.port", serverPort);
            // 集群开关可通过 -Djds.cluster-enabled=true 启用。
            // ★ 2026-09-03: 拆分节点（vfs-store 等）作为真实集群成员时【不允许】mock 本地模式——
            //   必须经 cluster 登录获取真实身份（UserBean/configName/systemCode/serverUrl），
            //   且 org 相关解析打到 org-server(5332)（由 ClusterClient 子系统列表注入地址），不绕过 org。
            boolean clusterEnabled = isClusterEnabled();
            props.setProperty("cluster.enabled", String.valueOf(clusterEnabled));
            props.setProperty("session.enabled", "false");
            props.setProperty("cache.enabled", "false");
            if (clusterEnabled) {
                // 集群成员：user.server-url 指向集群管理面（aiserver 9004），非自身
                String clusterUrl = System.getProperty("user.server-url",
                        envOrDefault("CLUSTER_BOOTSTRAP_URL", "http://127.0.0.1:9004"));
                props.setProperty("user.server-url", clusterUrl);
                props.setProperty("user.offline", System.getProperty("jds.user-offline", "false"));
                props.setProperty("user.system-code", configName);
            } else {
                props.setProperty("user.server-url", "http://127.0.0.1:" + serverPort + "/aiserver");
                props.setProperty("user.system-code", configName);
                props.setProperty("user.offline", "true");
            }
            props.setProperty("configid", "local;ooder");
            props.setProperty("local.path", "*net.ooder;*view.");
            props.setProperty("ooder.path", "");
            props.setProperty("ooder.esb.manual-register", "true");

            // 共享 Redis cache：vfs-namenode ↔ vfs-store 的版本/md5 元数据同步通道。
            // VFS 节点间【不】走 UDP（UDP 由 aiserver 集群管理面统一维护），
            // FileObject（hash/md5 去重）经 RedisCacheManager 落到共享 Redis（RedisPoolUtil 读取下列键）。
            // VFSStore.cache.databaseRef=REDIS → RedisCacheManager.configKey=REDIS → RedisPoolUtil 读 REDIS.database.*
            String redisHost = System.getProperty("vfs.redis.host", envOrDefault("REDIS_HOST", "127.0.0.1"));
            String redisPort = System.getProperty("vfs.redis.port", envOrDefault("REDIS_PORT", "9379"));
            String redisPwd = System.getProperty("vfs.redis.password", envOrDefault("REDIS_PWD", ""));
            String redisMaster = System.getProperty("vfs.redis.masterName",
                    envOrDefault("OODER_REDIS_MASTER_NAME", ""));
            props.setProperty("VFSStore.cache.databaseRef", "REDIS");
            props.setProperty("REDIS.database.defaultProvider.serverURL", redisHost);
            props.setProperty("REDIS.database.defaultProvider.port", redisPort);
            if (redisPwd != null && !redisPwd.trim().isEmpty()) {
                props.setProperty("REDIS.database.defaultProvider.password", redisPwd.trim());
            }
            // ★ M5(2026-09-08): 哨兵模式支持 —— REDIS_HOST 配「哨兵节点;分号列表」+ 本 masterName
            //   （可选，缺省单实例；与 bpm/org/vfs spring.data.redis 配置键解耦，Jedis 走本键）
            if (redisMaster != null && !redisMaster.trim().isEmpty()) {
                props.setProperty("REDIS.database.defaultProvider.masterName", redisMaster.trim());
            }

            // ★ B′1(2026-09-13): 会话层 Redis 化接线 —— 门控开启(-Dooder.session.redis.enabled=true)
            //   时写入 JDS.cache.databaseRef=REDIS + session.enabled=true（REDIS 地址缺才补，
            //   沿用上方 vfs.redis.* 已写入值）；默认关闭保持现状。
            net.ooder.server.JdsSessionRedisConfig.apply(props);

            CommonConfig.initForTest(props);
            JDSConfig.initForTest(props);

            // ★ 2026-09-03: 集群成员（jds.cluster-enabled=true）不做 mock——真实登录身份走
            //   cluster 管理面(/api/sys/syslogin)获取；本地离线 mock 仅保留给非集群节点(vfs-namenode)。
            if (!clusterEnabled) {
                try {
                    JDSServer.setMockMode(true);
                } catch (Exception e) {
                    log.error("JDSServer.setMockMode failed (non-critical): {}", e.getMessage());
                }
            }

            EsbBeanFactory esbFactory = EsbBeanFactory.getInstance();
            if (!esbFactory.managerMap.containsKey("local")) {
                EsbBean localEsbBean = new EsbBean();
                localEsbBean.setId("local");
                localEsbBean.setPath("*net.ooder");
                ExpressionTempAnnotationProxy localManager = new ExpressionTempAnnotationProxy(localEsbBean);
                esbFactory.managerMap.put("local", localManager);
                log.info("[VfsEsbInitializer] Created local ESB manager");
            }

            registerVfsEsbBeans();

            // VFS 节点本地模式守护：Spring Boot 上下文启动后可能把 JDSServer mock 标志复位，
            // 导致 VFSClientServiceImpl.getVFSClient() 走 EsbUtil 远程解析 JDSClientService
            // （store 节点无该地址 → "loadRemoteSystem: Server URL not configured" + createFileObject 失败）。
            // 以纯守护线程（无 Spring 依赖）周期性地把 mock 模式保持为 true。
            // ★ 2026-09-03: 仅非集群节点启用（集群成员走真实登录，禁止 mock 守护干扰身份链路）。
            if (!clusterEnabled) {
                startMockModeGuard();
            }

            initialized = true;
            log.info("[VfsEsbInitializer] VFS ESB initialized for {} on port {} (clusterEnabled={})",
                    configName, serverPort, clusterEnabled);
        } catch (Exception e) {
            log.error("[VfsEsbInitializer] Failed to initialize VFS ESB: {}", e.getMessage());
        }
    }

    /**
     * VFS 节点本地模式守护：周期保持 JDSServer mock 模式（Spring 启动后可能复位）。
     * 纯守护线程，不依赖 Spring 容器；与 VfsNodeMockModeGuard(@Component) 双保险。
     */
    private static void startMockModeGuard() {
        try {
            java.util.concurrent.ScheduledExecutorService guard =
                java.util.concurrent.Executors.newSingleThreadScheduledExecutor(r -> {
                    Thread t = new Thread(r, "vfs-node-mock-guard");
                    t.setDaemon(true);
                    return t;
                });
            guard.scheduleWithFixedDelay(() -> {
                try {
                    if (!JDSServer.isMockMode()) {
                        JDSServer.setMockMode(true);
                        log.warn("[VfsEsbInitializer] JDSServer.mockMode 被复位, 已重新置为 true (VFS 本地模式)");
                    }
                } catch (Throwable ignore) {
                    // 非关键，下轮重试
                }
            }, 10, 15, java.util.concurrent.TimeUnit.SECONDS);
            log.info("[VfsEsbInitializer] VFS 节点本地模式守护已启动 (mock 每 15s 校验)");
        } catch (Throwable t) {
            log.warn("[VfsEsbInitializer] 启动 mock 守护失败(非致命): {}", t.getMessage());
        }
    }

    private static void registerVfsEsbBeans() {
        try {
            EsbBeanFactory esbFactory = EsbBeanFactory.getInstance();
            esbFactory.registerService(VFSDiskServiceImpl.class);
            esbFactory.registerService(VFSClientServiceImpl.class);
            esbFactory.registerService(VFSStoreServiceImpl.class);
            esbFactory.registerService(StoreServiceImpl.class);
            esbFactory.registerService(DBFolderManager.class);
            esbFactory.registerService(DBFileInfoManager.class);
            esbFactory.registerService(DBFileVersionManager.class);
            esbFactory.registerService(DBFileViewManager.class);
            esbFactory.registerService(DBFileLinkManager.class);
            esbFactory.registerService(DBFileCopyManager.class);
            esbFactory.registerService(DBFolderProxyManager.class);
            esbFactory.registerService(DBFileInfoProxyManager.class);
            esbFactory.registerService(DBFileObjectManager.class);
            log.info("[VfsEsbInitializer] VFS ESB beans registered");
        } catch (Exception e) {
            log.error("[VfsEsbInitializer] Failed to register VFS ESB beans: {}", e.getMessage());
        }
    }

    /** 读环境变量，未设置或为空时回退默认值。 */
    private static String envOrDefault(String envName, String defaultValue) {
        try {
            String v = System.getenv(envName);
            if (v != null && !v.trim().isEmpty()) {
                return v.trim();
            }
        } catch (Exception ignore) {
            // 某些安全环境下 System.getenv 可能受限，忽略后走默认值
        }
        return defaultValue;
    }

    /**
     * 集群成员开关（-Djds.cluster-enabled=true / 环境变量 JDS_CLUSTER_ENABLED=true）。
     * 拆分节点(VFS store / namenode)统一读取，供 ESB 初始化与 mock 守护共用。
     */
    public static boolean isClusterEnabled() {
        try {
            String v = System.getProperty("jds.cluster-enabled",
                    envOrDefault("JDS_CLUSTER_ENABLED", "false"));
            return "true".equalsIgnoreCase(v.trim());
        } catch (Throwable t) {
            return false;
        }
    }
}
