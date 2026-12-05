package net.ooder.vfs.store.spi;

import net.ooder.os.skill.spi.vfs.VfsStorageService;
import net.ooder.skills.capability.AtomicCapability;
import net.ooder.skills.capability.CapabilityAddress;
import net.ooder.skills.capability.DefaultDriverRegistry;
import net.ooder.skills.capability.DriverRegistry;
import net.ooder.skills.capability.DriverRegistryHolder;
import net.ooder.vfs.adapter.FileAdapter;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.File;
import java.util.Map;

public class VfsStorageHolder {

    private static final Logger log = LoggerFactory.getLogger(VfsStorageHolder.class);

    private static volatile VfsStorageService instance;

    public static void setInstance(VfsStorageService service) {
        instance = service;
    }

    public static VfsStorageService getInstance() {
        if (instance == null) {
            instance = resolveFromDriverRegistry();
        }
        if (instance == null) {
            // ★ 兜底: 若 Spring 配置类(VfsStorageCapabilityConfig)未被执行(如入口类扫描不到 config 包),
            // 则懒初始化一个本地 VFS 存储, 避免 VFS SPI 未初始化导致运行时异常
            synchronized (VfsStorageHolder.class) {
                if (instance == null) {
                    instance = createDefaultInstance();
                }
            }
        }
        return instance;
    }

    public static FileAdapter getFileAdapter() {
        return getFileAdapter(null);
    }

    public static FileAdapter getFileAdapter(String rootPath) {
        VfsStorageService service = getInstance();
        if (service instanceof LocalVfsStorageCapability) {
            return ((LocalVfsStorageCapability) service).getFileAdapter(rootPath);
        }
        if (service != null) {
            AtomicCapability cap = resolveCapability();
            if (cap != null) {
                AtomicCapability.Result result = cap.execute("getFileAdapter",
                    rootPath != null ? Map.of("rootPath", rootPath) : java.util.Collections.emptyMap(), null);
                if (result != null && result.isSuccess() && result.getData() instanceof FileAdapter) {
                    return (FileAdapter) result.getData();
                }
            }
        }
        return null;
    }

    public static String getStorageRootPath() {
        VfsStorageService service = getInstance();
        return service != null ? service.getStorageRootPath() : null;
    }

    private static VfsStorageService resolveFromDriverRegistry() {
        DriverRegistry registry = DriverRegistryHolder.getRegistry();
        if (registry == null) return null;
        AtomicCapability cap = registry.getDriver(CapabilityAddress.VFS_LOCAL);
        if (cap instanceof VfsStorageService) {
            return (VfsStorageService) cap;
        }
        return null;
    }

    /**
     * 兜底创建本地 VFS 存储能力。根路径与 VfsStorageCapabilityConfig 保持一致,
     * 并尽量注册到 DriverRegistry, 保证 AtomicCapability 调用路径也可用。
     */
    private static VfsStorageService createDefaultInstance() {
        String vfsPath = new File("data", "vfs").getAbsolutePath().replace('\\', '/');
        LocalVfsStorageCapability capability = new LocalVfsStorageCapability(vfsPath);
        try {
            DriverRegistry registry = DriverRegistryHolder.getRegistry();
            if (registry == null) {
                registry = new DefaultDriverRegistry();
                DriverRegistryHolder.setRegistry(registry);
            }
            if (registry.getDriver(CapabilityAddress.VFS_LOCAL) == null) {
                registry.register(CapabilityAddress.VFS_LOCAL, capability);
            }
        } catch (Exception e) {
            log.warn("[VfsStorageSPI] Failed to register fallback VFS_LOCAL driver: {}", e.getMessage());
        }
        log.warn("[VfsStorageSPI] VFS storage SPI not initialized by Spring config, created fallback LocalVfsStorageCapability at {}", vfsPath);
        return capability;
    }

    private static AtomicCapability resolveCapability() {
        DriverRegistry registry = DriverRegistryHolder.getRegistry();
        if (registry == null) return null;
        return registry.getDriver(CapabilityAddress.VFS_LOCAL);
    }
}
