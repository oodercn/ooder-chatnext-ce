package net.ooder.vfs.store.spi;

import net.ooder.os.skill.spi.vfs.VfsStorageService;
import net.ooder.skills.capability.AtomicCapability;
import net.ooder.skills.capability.CapabilityAddress;
import net.ooder.vfs.adapter.FileAdapter;
import net.ooder.vfs.store.adapter.LocalFileAdapter;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.File;
import java.io.InputStream;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

public class LocalVfsStorageCapability implements VfsStorageService, AtomicCapability {

    private static final Logger log = LoggerFactory.getLogger(LocalVfsStorageCapability.class);

    private final String storageRootPath;
    private final FileAdapter fileAdapter;
    private final List<String> serverURLList;

    private static final Set<String> SUPPORTED_OPERATIONS = new HashSet<>(Arrays.asList(
        "getStorageRootPath", "createFolderPath", "getServerURLList",
        "exists", "mkdirs", "write", "read", "getLength", "delete",
        "getMD5Hash", "testConnection", "getFileAdapter"
    ));

    public LocalVfsStorageCapability(String storageRootPath) {
        this.storageRootPath = storageRootPath.replace('\\', '/');
        if (!this.storageRootPath.endsWith("/")) {
            // keep as-is, LocalFileAdapter handles path concatenation
        }
        File dir = new File(storageRootPath);
        if (!dir.exists()) {
            dir.mkdirs();
        }
        this.fileAdapter = new LocalFileAdapter(this.storageRootPath);
        this.serverURLList = Collections.singletonList(this.storageRootPath);
        log.info("[VfsStorageSPI] LocalVfsStorageCapability initialized: {}", this.storageRootPath);
    }

    @Override
    public String getSkillId() {
        return "skill-vfs-local";
    }

    @Override
    public String getStorageRootPath() {
        return storageRootPath;
    }

    @Override
    public String createFolderPath() {
        long time = System.currentTimeMillis();
        java.text.DateFormat format = new java.text.SimpleDateFormat("yyyy/MM/dd");
        String datePath = format.format(new java.util.Date(time));
        String folderPath = datePath + "/";
        fileAdapter.mkdirs(folderPath);
        return folderPath;
    }

    @Override
    public List<String> getServerURLList() {
        return serverURLList;
    }

    @Override
    public boolean exists(String path) {
        return fileAdapter.exists(path);
    }

    @Override
    public void mkdirs(String path) {
        fileAdapter.mkdirs(path);
    }

    @Override
    public long write(String path, InputStream input) {
        return fileAdapter.write(path, input);
    }

    @Override
    public InputStream read(String path) {
        return fileAdapter.getInputStream(path);
    }

    @Override
    public long getLength(String path) {
        return fileAdapter.getLength(path);
    }

    @Override
    public boolean delete(String path) {
        fileAdapter.delete(path);
        return true;
    }

    @Override
    public String getMD5Hash(String path) {
        return fileAdapter.getMD5Hash(path);
    }

    @Override
    public boolean testConnection(String path) {
        return fileAdapter.testConnection(path);
    }

    public FileAdapter getFileAdapter() {
        return fileAdapter;
    }

    public FileAdapter getFileAdapter(String rootPath) {
        if (rootPath == null || rootPath.isEmpty() || rootPath.equals(storageRootPath)) {
            return fileAdapter;
        }
        return new LocalFileAdapter(rootPath);
    }

    @Override
    public CapabilityAddress getAddress() {
        return CapabilityAddress.VFS_LOCAL;
    }

    @Override
    public Set<String> getSupportedOperations() {
        return SUPPORTED_OPERATIONS;
    }

    @Override
    public Result execute(String operation, Map<String, Object> params, ContextReference contextRef) {
        try {
            switch (operation) {
                case "getStorageRootPath":
                    return Result.success(getStorageRootPath());
                case "createFolderPath":
                    return Result.success(createFolderPath());
                case "getServerURLList":
                    return Result.success(getServerURLList());
                case "exists":
                    return Result.success(exists((String) params.get("path")));
                case "mkdirs":
                    mkdirs((String) params.get("path"));
                    return Result.success(true);
                case "write":
                    return Result.success(write((String) params.get("path"), (InputStream) params.get("input")));
                case "read":
                    return Result.success(read((String) params.get("path")));
                case "getLength":
                    return Result.success(getLength((String) params.get("path")));
                case "delete":
                    return Result.success(delete((String) params.get("path")));
                case "getMD5Hash":
                    return Result.success(getMD5Hash((String) params.get("path")));
                case "testConnection":
                    return Result.success(testConnection((String) params.get("path")));
                case "getFileAdapter":
                    return Result.success(getFileAdapter((String) params.get("rootPath")));
                default:
                    return Result.failure("UNSUPPORTED_OPERATION", "Operation not supported: " + operation);
            }
        } catch (Exception e) {
            return Result.failure("EXECUTION_ERROR", e.getMessage());
        }
    }
}
