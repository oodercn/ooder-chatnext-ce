package net.ooder.vfs.sync;

import net.ooder.vfs.FileInfo;
import net.ooder.vfs.ct.CtVfsFactory;
import net.ooder.vfs.ct.CtVfsService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.File;
import java.util.concurrent.Callable;

public class OptimizedUploadTask implements Callable<TaskResult> {

    private static final Logger log = LoggerFactory.getLogger(OptimizedUploadTask.class);

    private final String vfsPath;
    private final File localFile;
    private final SyncProgressListener listener;

    public OptimizedUploadTask(String vfsPath, File localFile, SyncProgressListener listener) {
        this.vfsPath = vfsPath;
        this.localFile = localFile;
        this.listener = listener;
    }

    @Override
    public TaskResult call() {
        TaskResult result = new TaskResult();
        result.setData(vfsPath);
        long startTime = System.currentTimeMillis();

        try {
            CtVfsService service = CtVfsFactory.getCtVfsService();

            FileInfo fileInfo = null;
            try {
                fileInfo = service.getFileByPath(vfsPath);
            } catch (Exception ignored) {
            }

            if (fileInfo != null) {
                String remoteMD5 = fileInfo.getCurrentVersonFileHash();
                if (remoteMD5 != null && !remoteMD5.isEmpty()) {
                    String localMD5 = net.ooder.common.md5.MD5.getHashString(localFile);
                    if (localMD5 != null && localMD5.equals(remoteMD5)) {
                        log.debug("Skip upload (MD5 match): {}", vfsPath);
                        if (listener != null) {
                            listener.onFileSkipped(vfsPath, "MD5 match in upload task");
                        }
                        result.setResult(0);
                        return result;
                    }
                }
            } else {
                fileInfo = service.createFile(vfsPath);
            }

            if (fileInfo != null) {
                service.upload(vfsPath, localFile, null);
                long elapsed = System.currentTimeMillis() - startTime;
                log.info("Uploaded: {} ({}bytes, {}ms)", vfsPath, localFile.length(), elapsed);

                if (listener != null) {
                    listener.onFileUploaded(vfsPath, localFile.length(), elapsed);
                }
                result.setResult(1);
            } else {
                log.error("Failed to create file record: {}", vfsPath);
                result.setResult(-1);
                if (listener != null) {
                    listener.onFileError(vfsPath, new RuntimeException("Failed to create file record"));
                }
            }
        } catch (Exception e) {
            log.error("Upload failed: {}", vfsPath, e);
            result.setResult(-1);
            if (listener != null) {
                listener.onFileError(vfsPath, e);
            }
        }

        return result;
    }
}
