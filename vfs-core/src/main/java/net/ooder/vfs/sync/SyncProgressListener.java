package net.ooder.vfs.sync;

public interface SyncProgressListener {
    void onFileScanned(int total, int current);
    void onFileUploaded(String path, long bytes, long elapsedMs);
    void onFileDownloaded(String path, long bytes, long elapsedMs);
    void onFileSkipped(String path, String reason);
    void onFileError(String path, Throwable error);
    void onComplete(SyncSummary summary);

    /** 快照创建完成回调 */
    default void onSnapshotCreated(String snapshotId, int fileCount, long elapsedMs) {}

    /** 快照恢复完成回调 */
    default void onSnapshotRestored(String snapshotId, int fileCount, long elapsedMs) {}

    /** 单文件备份完成回调 */
    default void onFileBackedUp(String path, String snapshotId) {}
}
