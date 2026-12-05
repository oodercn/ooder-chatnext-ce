package net.ooder.vfs.sync;

import net.ooder.vfs.sync.snapshot.VfsSnapshotManager;
import net.ooder.vfs.sync.snapshot.VfsSnapshotTrigger;

import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.IOException;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

public class VfsSyncFactory {

    private static final Logger log = LoggerFactory.getLogger(VfsSyncFactory.class);

    private final ConcurrentHashMap<Path, SyncContext> syncContexts = new ConcurrentHashMap<>();
    private final PathMappingStrategy pathMapping;
    private final int defaultMaxTaskSize;
    private final String vfsRootPath;
    private final String localRootPath;

    /** 快照管理器（可选，设置后同步前自动创建快照） */
    private volatile VfsSnapshotManager snapshotManager;

    private volatile static VfsSyncFactory instance;

    public static synchronized VfsSyncFactory getInstance() {
        if (instance == null) {
            instance = new VfsSyncFactory("/root/cediskroot/", ".", 50);
        }
        return instance;
    }

    /**
     * 创建带自定义PathMappingStrategy的实例
     */
    public static synchronized VfsSyncFactory createInstance(String vfsRootPath, String localRootPath,
                                                              int defaultMaxTaskSize,
                                                              PathMappingStrategy pathMapping) {
        instance = new VfsSyncFactory(vfsRootPath, localRootPath, defaultMaxTaskSize, pathMapping);
        return instance;
    }

    public VfsSyncFactory(String vfsRootPath, String localRootPath, int defaultMaxTaskSize) {
        this(vfsRootPath, localRootPath, defaultMaxTaskSize, new DefaultPathMappingStrategy());
    }

    public VfsSyncFactory(String vfsRootPath, String localRootPath, int defaultMaxTaskSize,
                           PathMappingStrategy pathMapping) {
        this.vfsRootPath = vfsRootPath;
        this.localRootPath = localRootPath;
        this.defaultMaxTaskSize = defaultMaxTaskSize;
        this.pathMapping = pathMapping != null ? pathMapping : new DefaultPathMappingStrategy();
    }

    public void setSnapshotManager(VfsSnapshotManager snapshotManager) {
        this.snapshotManager = snapshotManager;
    }

    public VfsSnapshotManager getSnapshotManager() {
        return snapshotManager;
    }

    public static class SyncContext {
        final Path localPath;
        final String vfsPath;
        final AtomicInteger tasksSize = new AtomicInteger(0);
        final AtomicInteger updateSize = new AtomicInteger(0);
        final AtomicInteger errorSize = new AtomicInteger(0);
        final ConcurrentLinkedQueue<Callable<TaskResult>> pendingTasks = new ConcurrentLinkedQueue<>();
        volatile ScheduledExecutorService executor;

        SyncContext(Path localPath, String vfsPath) {
            this.localPath = localPath;
            this.vfsPath = vfsPath;
        }

        synchronized ScheduledExecutorService getOrCreateExecutor(int maxTaskSize) {
            if (executor == null || executor.isShutdown()) {
                int poolSize = Math.max(2, Math.min(maxTaskSize, Runtime.getRuntime().availableProcessors() * 2));
                executor = Executors.newScheduledThreadPool(poolSize, r -> {
                    Thread t = new Thread(r, "vfs-sync-" + localPath.getFileName());
                    t.setDaemon(true);
                    return t;
                });
            }
            return executor;
        }

        synchronized void shutdownExecutor() {
            if (executor != null && !executor.isShutdown()) {
                executor.shutdownNow();
                try {
                    if (!executor.awaitTermination(5, TimeUnit.SECONDS)) {
                        log.warn("Executor for {} did not terminate in 5s", localPath);
                    }
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }
        }
    }

    private SyncContext getOrCreateContext(Path localPath, String vfsPath) {
        return syncContexts.computeIfAbsent(localPath, p -> new SyncContext(p, vfsPath));
    }

    public void push(Path localPath, String vfsPath) throws IOException {
        push(localPath, vfsPath, defaultMaxTaskSize, null);
    }

    public void push(Path localPath, String vfsPath, int maxTaskSize, SyncProgressListener listener) throws IOException {
        SyncContext ctx = getOrCreateContext(localPath, vfsPath);
        ctx.tasksSize.set(0);
        ctx.updateSize.set(0);
        ctx.errorSize.set(0);
        ctx.pendingTasks.clear();

        long startTime = System.currentTimeMillis();

        // 【快照钩子】Push前创建增量快照
        String snapshotId = null;
        VfsSnapshotManager sm = this.snapshotManager;
        if (sm != null) {
            long snapStart = System.currentTimeMillis();
            snapshotId = sm.createSnapshot(
                localPath.toString(),
                VfsSnapshotTrigger.BEFORE_SYNC_PUSH,
                "Push前自动快照: " + localPath + " -> " + vfsPath);
            long snapElapsed = System.currentTimeMillis() - snapStart;
            if (snapshotId != null) {
                log.info("[VfsSync] Push前快照创建: id={}, elapsed={}ms", snapshotId, snapElapsed);
                if (listener != null) {
                    listener.onSnapshotCreated(snapshotId, -1, snapElapsed);
                }
            } else {
                log.warn("[VfsSync] Push前快照创建失败，继续同步");
            }
        }

        SyncDecisionEngine engine = new SyncDecisionEngine(SyncDecisionEngine.ConflictStrategy.LOCAL_WINS);

        OptimizedLocalFileVisitor visitor = new OptimizedLocalFileVisitor(
            vfsPath, localPath, pathMapping, engine, ctx, maxTaskSize, listener, sm);

        java.nio.file.Files.walkFileTree(localPath, visitor);

        int totalTasks = ctx.pendingTasks.size();
        ctx.tasksSize.set(totalTasks);

        if (totalTasks == 0) {
            log.info("No files to sync");
            if (listener != null) {
                SyncSummary summary = new SyncSummary(0, 0, 0, 0, 0, System.currentTimeMillis() - startTime);
                summary.setSnapshotId(snapshotId);
                listener.onComplete(summary);
            }
            return;
        }

        ScheduledExecutorService executor = ctx.getOrCreateExecutor(maxTaskSize);
        try {
            List<Callable<TaskResult>> taskList = new ArrayList<>(ctx.pendingTasks);
            List<Future<TaskResult>> futures = executor.invokeAll(taskList);

            int uploaded = 0;
            int errors = 0;
            for (Future<TaskResult> future : futures) {
                try {
                    TaskResult result = future.get(60, TimeUnit.SECONDS);
                    if (result.getResult() == 1) uploaded++;
                    else if (result.getResult() == -1) errors++;
                } catch (TimeoutException e) {
                    errors++;
                    log.error("Task timed out", e);
                } catch (Exception e) {
                    errors++;
                    log.error("Task failed", e);
                }
            }

            long elapsed = System.currentTimeMillis() - startTime;
            log.info("Push completed: total={}, uploaded={}, errors={}, elapsed={}ms, snapshotId={}",
                totalTasks, uploaded, errors, elapsed, snapshotId);

            // 同步失败时记录可用快照（不自动回滚，由用户决定）
            if (errors > 0 && snapshotId != null) {
                log.warn("[VfsSync] Push有{}个错误，快照可用于回滚: {}", errors, snapshotId);
            }

            if (listener != null) {
                SyncSummary summary = new SyncSummary(totalTasks, uploaded, 0, 0, errors, elapsed);
                summary.setSnapshotId(snapshotId);
                listener.onComplete(summary);
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            log.error("Push interrupted", e);
        }
    }

    public void pull(Path localPath, String vfsPath) throws IOException {
        pull(localPath, vfsPath, defaultMaxTaskSize, null);
    }

    public void pull(Path localPath, String vfsPath, int maxTaskSize, SyncProgressListener listener) throws IOException {
        SyncContext ctx = getOrCreateContext(localPath, vfsPath);
        ctx.tasksSize.set(0);
        ctx.updateSize.set(0);
        ctx.errorSize.set(0);
        ctx.pendingTasks.clear();

        long startTime = System.currentTimeMillis();

        // 【快照钩子】Pull前强制创建快照（保护本地文件不被错误覆盖）
        String snapshotId = null;
        VfsSnapshotManager sm = this.snapshotManager;
        if (sm != null) {
            long snapStart = System.currentTimeMillis();
            snapshotId = sm.createSnapshot(
                localPath.toString(),
                VfsSnapshotTrigger.BEFORE_SYNC_PULL,
                "Pull前自动快照(强制): " + vfsPath + " -> " + localPath);
            long snapElapsed = System.currentTimeMillis() - snapStart;
            if (snapshotId != null) {
                log.info("[VfsSync] Pull前快照创建: id={}, elapsed={}ms", snapshotId, snapElapsed);
                if (listener != null) {
                    listener.onSnapshotCreated(snapshotId, -1, snapElapsed);
                }
            } else {
                // Pull快照失败，中止同步（宁可不同步，不可丢数据）
                log.error("[VfsSync] Pull前快照创建失败，中止同步以保护本地数据");
                if (listener != null) {
                    listener.onComplete(new SyncSummary(0, 0, 0, 0, 1, System.currentTimeMillis() - startTime));
                }
                return;
            }
        }

        SyncDecisionEngine decisionEngine = new SyncDecisionEngine(SyncDecisionEngine.ConflictStrategy.LOCAL_WINS);

        OptimizedSyncPull pullEngine = new OptimizedSyncPull(
            localPath, vfsPath, pathMapping, maxTaskSize, listener, decisionEngine, sm, snapshotId);
        pullEngine.execute();

        long elapsed = System.currentTimeMillis() - startTime;
        log.info("Pull completed: elapsed={}ms, snapshotId={}", elapsed, snapshotId);
    }

    @PreDestroy
    public void shutdown() {
        log.info("Shutting down VfsSyncFactory, closing {} executors", syncContexts.size());
        syncContexts.values().forEach(SyncContext::shutdownExecutor);
        syncContexts.clear();
    }

    public String getVfsRootPath() { return vfsRootPath; }
    public String getLocalRootPath() { return localRootPath; }
    public PathMappingStrategy getPathMapping() { return pathMapping; }
}
