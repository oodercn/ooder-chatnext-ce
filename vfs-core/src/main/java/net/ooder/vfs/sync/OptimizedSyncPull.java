package net.ooder.vfs.sync;

import net.ooder.vfs.FileInfo;
import net.ooder.vfs.Folder;
import net.ooder.vfs.ct.CtVfsFactory;
import net.ooder.vfs.ct.CtVfsService;
import net.ooder.vfs.sync.snapshot.VfsSnapshotManager;
import net.ooder.vfs.sync.snapshot.VfsSnapshotTrigger;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public class OptimizedSyncPull {

    private static final Logger log = LoggerFactory.getLogger(OptimizedSyncPull.class);

    private final Path localDiskPath;
    private final String vfsPath;
    private final PathMappingStrategy pathMapping;
    private final int maxTaskSize;
    private final SyncProgressListener listener;
    private final SyncDecisionEngine decisionEngine;
    private final VfsSnapshotManager snapshotManager;
    private final String preSyncSnapshotId;

    /** 旧版构造器（兼容，无决策引擎和快照） */
    public OptimizedSyncPull(Path localDiskPath, String vfsPath,
                              PathMappingStrategy pathMapping,
                              int maxTaskSize,
                              SyncProgressListener listener) {
        this(localDiskPath, vfsPath, pathMapping, maxTaskSize, listener,
            new SyncDecisionEngine(SyncDecisionEngine.ConflictStrategy.LOCAL_WINS), null, null);
    }

    /** 新版构造器（带决策引擎和快照） */
    public OptimizedSyncPull(Path localDiskPath, String vfsPath,
                              PathMappingStrategy pathMapping,
                              int maxTaskSize,
                              SyncProgressListener listener,
                              SyncDecisionEngine decisionEngine,
                              VfsSnapshotManager snapshotManager,
                              String preSyncSnapshotId) {
        this.localDiskPath = localDiskPath;
        this.vfsPath = vfsPath;
        this.pathMapping = pathMapping;
        this.maxTaskSize = maxTaskSize;
        this.listener = listener;
        this.decisionEngine = decisionEngine != null ? decisionEngine :
            new SyncDecisionEngine(SyncDecisionEngine.ConflictStrategy.LOCAL_WINS);
        this.snapshotManager = snapshotManager;
        this.preSyncSnapshotId = preSyncSnapshotId;
    }

    public void execute() throws IOException {
        CtVfsService service = CtVfsFactory.getCtVfsService();
        long startTime = System.currentTimeMillis();

        syncFolders(service);
        syncFiles(service);

        long elapsed = System.currentTimeMillis() - startTime;
        log.info("Pull completed in {}ms", elapsed);
    }

    private void syncFolders(CtVfsService service) throws IOException {
        try {
            Folder rootFolder = service.getFolderByPath(vfsPath);
            if (rootFolder == null) {
                log.warn("Remote folder not found: {}", vfsPath);
                return;
            }

            List<Folder> folders = service.getFolderById(rootFolder.getID()).getChildrenRecursivelyList();
            for (Folder folder : folders) {
                String localDirPath = pathMapping.vfsToLocal(
                    folder.getPath(),
                    localDiskPath.toAbsolutePath().toString(),
                    vfsPath
                );
                Path dir = Paths.get(localDirPath);
                if (Files.notExists(dir)) {
                    Files.createDirectories(dir);
                    log.debug("Created local directory: {}", localDirPath);
                }
            }
        } catch (Exception e) {
            log.error("Failed to sync folders from: {}", vfsPath, e);
        }
    }

    private void syncFiles(CtVfsService service) throws IOException {
        long fileStartTime = System.currentTimeMillis();
        try {
            Folder rootFolder = service.getFolderByPath(vfsPath);
            if (rootFolder == null) return;

            List<FileInfo> remoteFiles = service.getFolderById(rootFolder.getID()).getFileListRecursively();
            int total = remoteFiles.size();
            int downloaded = 0;
            int skipped = 0;
            int errors = 0;
            int dedupSkipped = 0;
            int conflictSkipped = 0;

            Map<String, String> localBusinessKeyIndex = null;
            boolean isJavatempbean = vfsPath.contains("javatempbean");
            if (isJavatempbean) {
                localBusinessKeyIndex = buildLocalBusinessKeyIndex();
                log.info("[OptimizedSyncPull] javatempbean dedup: local index has {} unique keys", localBusinessKeyIndex.size());
            }

            for (int i = 0; i < remoteFiles.size(); i++) {
                FileInfo remoteFile = remoteFiles.get(i);
                if (listener != null) listener.onFileScanned(total, i + 1);

                String localFilePath = pathMapping.vfsToLocal(
                    remoteFile.getPath(),
                    localDiskPath.toAbsolutePath().toString(),
                    vfsPath
                );

                File localFile = new File(localFilePath);
                if (localFile.getParentFile() != null && !localFile.getParentFile().exists()) {
                    localFile.getParentFile().mkdirs();
                }

                if (remoteFile.getCurrentVersion() == null || remoteFile.getCurrentVersion().getLength() <= 0) {
                    if (listener != null) listener.onFileSkipped(remoteFile.getPath(), "No version");
                    skipped++;
                    continue;
                }

                // 【新增】使用 SyncDecisionEngine 决策
                SyncAction action = decisionEngine.decide(localFile, remoteFile);

                switch (action) {
                    case SKIP:
                        if (listener != null) listener.onFileSkipped(remoteFile.getPath(), "MD5 match");
                        skipped++;
                        continue;
                    case CONFLICT:
                        if (listener != null) listener.onFileSkipped(remoteFile.getPath(), "Conflict (strategy: SKIP)");
                        conflictSkipped++;
                        skipped++;
                        continue;
                    case UPLOAD:
                        // 远程比本地旧，不下载
                        if (listener != null) listener.onFileSkipped(remoteFile.getPath(), "Local is newer");
                        skipped++;
                        continue;
                    case DELETE_REMOTE:
                        // 本地不存在，不下载
                        if (listener != null) listener.onFileSkipped(remoteFile.getPath(), "Local file missing");
                        skipped++;
                        continue;
                    case DOWNLOAD:
                    case BACKUP_AND_DOWNLOAD:
                        // 继续下载逻辑
                        break;
                    default:
                        break;
                }

                // javatempbean 去重
                if (isJavatempbean && localBusinessKeyIndex != null && !localFile.exists()) {
                    String remoteBKey = extractBusinessKeyFromRemote(service, remoteFile);
                    if (remoteBKey != null && localBusinessKeyIndex.containsKey(remoteBKey)) {
                        dedupSkipped++;
                        if (dedupSkipped <= 10) {
                            log.info("[OptimizedSyncPull] javatempbean dedup: skipping {} (key={}), local exists as {}",
                                remoteFile.getPath(), remoteBKey, localBusinessKeyIndex.get(remoteBKey));
                        }
                        skipped++;
                        continue;
                    }
                }

                // 【新增】下载前单文件快照保护
                if (localFile.exists() && snapshotManager != null) {
                    try {
                        String fileSnapshotId = snapshotManager.backupSingleFile(
                            localFilePath, VfsSnapshotTrigger.BEFORE_FILE_OVERWRITE);
                        if (fileSnapshotId != null && listener != null) {
                            listener.onFileBackedUp(localFilePath, fileSnapshotId);
                        }
                    } catch (Exception e) {
                        log.warn("[OptimizedSyncPull] 文件快照失败(非致命): {}", localFilePath, e);
                    }
                }

                try {
                    long fileStart = System.currentTimeMillis();
                    InputStream stream = service.downLoad(remoteFile.getPath());
                    if (stream != null) {
                        copyStreamToFile(stream, localFile);
                        long fileElapsed = System.currentTimeMillis() - fileStart;
                        downloaded++;
                        if (isJavatempbean && localBusinessKeyIndex != null) {
                            String bkey = extractBusinessKeyFromFile(localFile);
                            if (bkey != null && !localBusinessKeyIndex.containsKey(bkey)) {
                                localBusinessKeyIndex.put(bkey, localFile.getName());
                            }
                        }
                        if (listener != null) {
                            listener.onFileDownloaded(remoteFile.getPath(),
                                remoteFile.getCurrentVersion().getLength(), fileElapsed);
                        }
                    } else {
                        errors++;
                        if (listener != null) {
                            listener.onFileError(remoteFile.getPath(),
                                new IOException("Download stream is null"));
                        }
                    }
                } catch (Exception e) {
                    errors++;
                    log.error("Failed to download: {}", remoteFile.getPath(), e);
                    if (listener != null) listener.onFileError(remoteFile.getPath(), e);
                }
            }

            long elapsed = System.currentTimeMillis() - fileStartTime;
            if (isJavatempbean) {
                log.info("[OptimizedSyncPull] javatempbean dedup: dedupSkipped={}", dedupSkipped);
            }
            if (conflictSkipped > 0) {
                log.info("[OptimizedSyncPull] conflict skipped: {}", conflictSkipped);
            }

            // 同步失败时记录可用快照
            if (errors > 0 && preSyncSnapshotId != null) {
                log.warn("[OptimizedSyncPull] Pull有{}个错误，快照可用于回滚: {}", errors, preSyncSnapshotId);
            }

            if (listener != null) {
                SyncSummary summary = new SyncSummary(total, 0, downloaded, skipped, errors, elapsed);
                summary.setSnapshotId(preSyncSnapshotId);
                listener.onComplete(summary);
            }
        } catch (Exception e) {
            log.error("Failed to sync files from: {}", vfsPath, e);
        }
    }

    private void copyStreamToFile(InputStream input, File file) throws IOException {
        if (file.getParentFile() != null && !file.getParentFile().exists()) {
            file.getParentFile().mkdirs();
        }
        // 使用原子写入：先写临时文件，再rename
        File tempFile = new File(file.getAbsolutePath() + ".tmp_" + System.currentTimeMillis());
        try {
            try (FileOutputStream output = new FileOutputStream(tempFile)) {
                byte[] buffer = new byte[8192];
                int bytesRead;
                while ((bytesRead = input.read(buffer)) != -1) {
                    output.write(buffer, 0, bytesRead);
                }
                output.flush();
            }
            if (file.exists()) {
                file.delete();
            }
            if (!tempFile.renameTo(file)) {
                // rename失败，降级为直接写入
                try (FileOutputStream output = new FileOutputStream(file)) {
                    Files.copy(tempFile.toPath(), output);
                }
                tempFile.delete();
            }
        } finally {
            input.close();
            if (tempFile.exists()) {
                tempFile.delete();
            }
        }
    }

    private Map<String, String> buildLocalBusinessKeyIndex() {
        Map<String, String> index = new HashMap<>();
        File localDir = localDiskPath.toFile();
        if (!localDir.exists() || !localDir.isDirectory()) return index;
        File[] files = localDir.listFiles();
        if (files == null) return index;
        for (File f : files) {
            if (f.isFile()) {
                String bkey = extractBusinessKeyFromFile(f);
                if (bkey != null && !index.containsKey(bkey)) {
                    index.put(bkey, f.getName());
                }
            }
        }
        return index;
    }

    private String extractBusinessKeyFromFile(File file) {
        try {
            String content = new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
            return extractBusinessKeyFromJson(content);
        } catch (Exception e) {
            return null;
        }
    }

    private String extractBusinessKeyFromRemote(CtVfsService service, FileInfo remoteFile) {
        try {
            StringBuffer buf = service.readFileAsString(remoteFile.getPath(), null);
            if (buf == null || buf.length() == 0) return null;
            return extractBusinessKeyFromJson(buf.toString());
        } catch (Exception e) {
            return null;
        }
    }

    private String extractBusinessKeyFromJson(String json) {
        try {
            com.alibaba.fastjson2.JSONObject obj = com.alibaba.fastjson2.JSON.parseObject(json);
            if (obj == null) return null;
            String dsmType = obj.getString("dsmType");
            String viewType = obj.getString("viewType");
            String repoType = obj.getString("repositoryType");
            String aggType = obj.getString("aggregationType");
            String rangeType = obj.getString("rangeType");
            String refType = obj.getString("refType");
            String name = obj.getString("name");
            String bkey = (dsmType != null ? dsmType : "") + "||"
                + (viewType != null ? viewType : "") + "||"
                + (repoType != null ? repoType : "") + "||"
                + (aggType != null ? aggType : "") + "||"
                + (rangeType != null ? rangeType : "") + "||"
                + (refType != null ? refType : "") + "||"
                + (name != null ? name : "");
            if (bkey.replace("||", "").isEmpty()) return null;
            return bkey;
        } catch (Exception e) {
            return null;
        }
    }
}
